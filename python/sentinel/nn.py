"""A small convolutional neural network that classifies motion events.

The logistic-regression model (model.py) sees eleven numbers that we chose by
hand. This network sees the motion itself: about six seconds of the Doppler
signal around the event, as five channels sampled 47 times a second, and
learns its own patterns from it. It also gets the scene-change measurement,
because that comes from the chirp, which the Doppler channels can't see.

    input  (5 channels x 304 steps)        energy, approaching and receding
                                            speed, approaching and receding power
    conv 7, 16 filters -> ReLU -> max-pool 2
    conv 5, 32 filters -> ReLU -> max-pool 2
    conv 5, 32 filters -> ReLU
    average and maximum over time (64)  +  scene change (1)
    dense 32 -> ReLU -> dense 6 -> softmax  (fall, sit, stand, lie, walk, other)

About 10,600 weights: large enough to learn the shape of a fall, small
enough to train on a few hundred takes without memorizing them, and fast
enough to run on an old phone.

What the network sees is only what the app has at the moment it decides:
everything from half a second before the event to the end of its post-event
window. Later samples are filled with "quiet", in training exactly as in
the app, so the network never learns from information the phone won't have.

PyTorch is used only to train. `forward_numpy` is the same network written
out in plain float64 arithmetic; it is what the TypeScript port
(web/src/dsp/nn.ts) is checked against, and the test checks it against
PyTorch.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .config import Config
from .doppler import MotionSeries
from .events import EventSpan
from .model import CLASSES

NN_FORMAT = 1
CHANNELS = ["energy_db", "v_approach", "v_recede", "log_e_approach", "log_e_recede"]
QUIET = np.array([-60.0, 0.0, 0.0, 0.0, 0.0])  # what an empty, still room reads as


@dataclass(frozen=True)
class Window:
    pre: int        # hops before the event's first hop
    length: int     # hops, before downsampling (a multiple of `down`)
    down: int       # average this many hops into one step


def window_spec(cfg: Config, hop_rate: float) -> Window:
    n = cfg["nn"]
    down = int(n["downsample"])
    length = int(round(n["window_s"] * hop_rate)) // down * down
    return Window(int(round(n["pre_s"] * hop_rate)), length, down)


def raw_channels(ms: MotionSeries) -> np.ndarray:
    """The five channels for every hop, shape (5, hops), before any window."""
    return np.vstack([ms.energy_db, ms.v_pos, ms.v_neg, ms.e_approach, ms.e_recede]).astype(float)


def event_window(raw: np.ndarray, start: int, available: int, cfg: Config, w: Window) -> np.ndarray:
    """The network's input for one event, shape (5, length / down).

    `raw` is raw_channels(); `start` the event's first hop; `available` one
    past the last hop the app has when it decides (end + post + 1). Hops
    before 0 or at/after `available` read as a quiet room.
    """
    lo = start - w.pre
    x = np.repeat(QUIET[:, None], w.length, axis=1)
    a, b = max(lo, 0), min(lo + w.length, available, raw.shape[1])
    if b > a:
        x[:, a - lo:b - lo] = raw[:, a:b]
    clip = cfg["nn"]["energy_clip_db"]
    x[0] = np.clip(x[0], clip[0], clip[1])
    x[3] = np.log1p(np.maximum(x[3], 0.0))
    x[4] = np.log1p(np.maximum(x[4], 0.0))
    return x.reshape(5, -1, w.down).mean(axis=2)


def available_hops(span: EventSpan, cfg: Config, hop_rate: float, total: int) -> int:
    post = int(round(cfg["events"]["post_s"] * hop_rate))
    return min(span.end + post + 1, total)


# ---- the network, in plain numpy (the reference the app is checked against) --


def _conv_same(x: np.ndarray, w: np.ndarray, b: np.ndarray) -> np.ndarray:
    """1-D convolution, zero padding to keep the length. x (cin, t), w (cout, cin, k)."""
    cout, cin, k = w.shape
    p = k // 2
    xp = np.pad(x, ((0, 0), (p, p)))
    t = x.shape[1]
    out = np.empty((cout, t))
    for o in range(cout):
        acc = np.full(t, b[o], dtype=float)
        for i in range(cin):
            for j in range(k):
                acc += w[o, i, j] * xp[i, j:j + t]
        out[o] = acc
    return out


def _pool2(x: np.ndarray) -> np.ndarray:
    t = x.shape[1] // 2 * 2
    return np.maximum(x[:, 0:t:2], x[:, 1:t:2])


def forward_numpy(model: dict, x: np.ndarray, scene_db: float) -> np.ndarray:
    """Class probabilities for one standardized-on-the-fly input, float64."""
    L = {k: np.asarray(v, dtype=float) for k, v in model["weights"].items()}
    z = (x - np.asarray(model["mean"])[:, None]) / np.asarray(model["scale"])[:, None]
    z = _pool2(np.maximum(_conv_same(z, L["conv1.weight"], L["conv1.bias"]), 0.0))
    z = _pool2(np.maximum(_conv_same(z, L["conv2.weight"], L["conv2.bias"]), 0.0))
    z = np.maximum(_conv_same(z, L["conv3.weight"], L["conv3.bias"]), 0.0)
    s = (scene_db - model["scene_mean"]) / model["scene_scale"]
    h = np.concatenate([z.mean(axis=1), z.max(axis=1), [s]])
    h = np.maximum(L["fc1.weight"] @ h + L["fc1.bias"], 0.0)
    logits = L["fc2.weight"] @ h + L["fc2.bias"]
    e = np.exp(logits - logits.max())
    return e / e.sum()


# ---- the network, in PyTorch (training only) ----------------------------------


def build_torch():
    import torch
    from torch import nn

    class FallNet(nn.Module):
        def __init__(self):
            super().__init__()
            self.conv1 = nn.Conv1d(5, 16, 7, padding=3)
            self.conv2 = nn.Conv1d(16, 32, 5, padding=2)
            self.conv3 = nn.Conv1d(32, 32, 5, padding=2)
            self.fc1 = nn.Linear(65, 32)
            self.fc2 = nn.Linear(32, len(CLASSES))
            self.drop = nn.Dropout(0.2)

        def forward(self, x, scene):
            z = torch.max_pool1d(torch.relu(self.conv1(x)), 2)
            z = torch.max_pool1d(torch.relu(self.conv2(z)), 2)
            z = torch.relu(self.conv3(z))
            h = torch.cat([z.mean(dim=2), z.amax(dim=2), scene[:, None]], dim=1)
            return self.fc2(self.drop(torch.relu(self.fc1(h))))

    return FallNet()


def count_weights(net) -> int:
    return sum(p.numel() for p in net.parameters())


@dataclass
class Fitted:
    model: dict              # the exported JSON form
    curves: dict             # per-epoch losses, for the training plot


def fit(xs: list[np.ndarray], scene: np.ndarray, y: np.ndarray, *, epochs: int = 80,
        seed: int = 0, val: tuple | None = None) -> Fitted:
    """Train on augmented inputs. xs[k] is the k-th time-shifted copy of every
    take, shape (n, 5, t); xs[0] is unshifted. Returns the exported model.

    `val` = (x, scene, y) of held-out takes, used only to record a curve.
    """
    import torch

    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    allx = np.concatenate(xs)
    mean = allx.mean(axis=(0, 2))
    scale = allx.std(axis=(0, 2))
    scale = np.where(scale > 1e-9, scale, 1.0)
    s_mean, s_scale = float(scene.mean()), float(scene.std() or 1.0)

    def prep(x, s):
        return (torch.tensor((x - mean[None, :, None]) / scale[None, :, None], dtype=torch.float32),
                torch.tensor((s - s_mean) / s_scale, dtype=torch.float32))

    net = build_torch()
    opt = torch.optim.Adam(net.parameters(), lr=3e-3, weight_decay=1e-4)
    counts = np.bincount(y, minlength=len(CLASSES)).astype(float)
    wts = np.where(counts > 0, counts.sum() / np.maximum(counts, 1) / len(CLASSES), 0.0)
    loss_fn = torch.nn.CrossEntropyLoss(weight=torch.tensor(wts, dtype=torch.float32))
    yt = torch.tensor(y)
    curves = {"train": [], "val": []}
    vx = vs = vy = None
    if val is not None:
        vx, vs = prep(val[0], val[1])
        vy = torch.tensor(val[2])

    for _ in range(epochs):
        net.train()
        total, n = 0.0, 0
        for idx in np.array_split(rng.permutation(len(y)), max(1, len(y) // 32)):
            # Each take appears once per epoch, at a random time shift.
            shift = rng.integers(len(xs), size=len(idx))
            bx, bs = prep(np.stack([xs[k][i] for k, i in zip(shift, idx)]), scene[idx])
            opt.zero_grad()
            loss = loss_fn(net(bx, bs), yt[idx])
            loss.backward()
            opt.step()
            total += loss.item() * len(idx)
            n += len(idx)
        curves["train"].append(total / n)
        if vx is not None:
            net.eval()
            with torch.no_grad():
                curves["val"].append(float(loss_fn(net(vx, vs), vy)))

    net.eval()
    # float32 weights hold about 7 significant digits; 9 keeps them exact.
    weights = {k: np.vectorize(lambda v: float(f"{v:.9g}"))(v.detach().numpy().astype(float)).tolist()
               for k, v in net.state_dict().items()}
    model = {
        "format": NN_FORMAT, "classes": CLASSES, "channels": CHANNELS,
        "mean": mean.tolist(), "scale": scale.tolist(),
        "scene_mean": s_mean, "scene_scale": s_scale,
        "weights": weights, "n_weights": count_weights(net),
    }
    return Fitted(model, curves)


def predict_torch(model: dict, x: np.ndarray, scene: np.ndarray) -> np.ndarray:
    """Probabilities for many inputs at once, using PyTorch (fast, float32)."""
    import torch

    net = build_torch()
    net.load_state_dict({k: torch.tensor(v, dtype=torch.float32) for k, v in model["weights"].items()})
    net.eval()
    mean = np.asarray(model["mean"])[None, :, None]
    scale = np.asarray(model["scale"])[None, :, None]
    with torch.no_grad():
        logits = net(torch.tensor((x - mean) / scale, dtype=torch.float32),
                     torch.tensor((scene - model["scene_mean"]) / model["scene_scale"], dtype=torch.float32))
        return torch.softmax(logits, dim=1).numpy().astype(float)
