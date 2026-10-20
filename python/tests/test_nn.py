import json
from pathlib import Path

import numpy as np
import pytest

from sentinel.doppler import MotionSeries
from sentinel.events import EventSpan
from sentinel.nn import (
    QUIET, available_hops, event_window, forward_numpy, predict_torch, raw_channels, window_spec,
)

NET = Path(__file__).resolve().parents[2] / "web" / "public" / "nn.json"


def _series(n, rate=93.75, value=1.0):
    ones = np.full(n, value)
    return MotionSeries(np.ones(n, bool), 10 * ones, ones, ones, ones, ones, rate)


def test_window_shape_and_padding(cfg):
    ms = _series(200)
    w = window_spec(cfg, ms.hop_rate)
    assert w.length % w.down == 0
    x = event_window(raw_channels(ms), start=10, available=100, cfg=cfg, w=w)
    assert x.shape == (5, w.length // w.down)
    # Before the recording and after the decision moment: a quiet room.
    clip_lo = cfg["nn"]["energy_clip_db"][0]
    assert x[0, 0] == clip_lo and x[1, 0] == QUIET[1]
    assert x[0, -1] == clip_lo and x[3, -1] == 0.0
    # Inside: the real values, log-compressed where they should be.
    mid = (w.pre + 20) // w.down
    assert x[0, mid] == 10.0 and x[1, mid] == 1.0 and x[3, mid] == pytest.approx(np.log1p(1.0))


def test_the_network_never_sees_the_future(cfg):
    """Changing anything after the decision moment must not change the input."""
    a, b = _series(900), _series(900)
    span = EventSpan(300, 400, 80)
    avail = available_hops(span, cfg, a.hop_rate, len(a))
    b.energy_db[avail:] = 45.0
    w = window_spec(cfg, a.hop_rate)
    xa = event_window(raw_channels(a), span.start, avail, cfg, w)
    xb = event_window(raw_channels(b), span.start, avail, cfg, w)
    assert np.array_equal(xa, xb)


@pytest.mark.skipif(not NET.exists(), reason="no trained network")
def test_numpy_reference_matches_pytorch(cfg):
    net = json.loads(NET.read_text())
    rng = np.random.default_rng(3)
    w = window_spec(cfg, 93.75)
    x = rng.normal(0, 1, (4, 5, w.length // w.down)) * np.asarray(net["scale"])[None, :, None] \
        + np.asarray(net["mean"])[None, :, None]
    scene = rng.normal(-25, 10, 4)
    torch_p = predict_torch(net, x, scene)
    for i in range(4):
        np.testing.assert_allclose(forward_numpy(net, x[i], scene[i]), torch_p[i], atol=1e-5)
        assert forward_numpy(net, x[i], scene[i]).sum() == pytest.approx(1.0)
