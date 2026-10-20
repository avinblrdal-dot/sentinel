"""Draw the figures for the video and the written answers.

    python scripts/make_figures.py            # after train_nn.py and stress_test.py

Every figure is computed from Sentinel's own code: the simulator, the signal
processing, the trained models, and the saved cross-validation and stress-test
results. Each one says "Simulated data" because it is. Re-run this after
training on real recordings and the figures update themselves.

Writes 1920x1080 PNGs to docs/video/figures/.
"""

import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

from sentinel import load_config
from sentinel.doppler import DopplerProcessor
from sentinel.model import CLASSES
from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.respiration import analyze_window, displacement
from sentinel.simulate import Scatterer, breathing_point, simulate, static_point
from sentinel.synth import make_take

# Validated with the dataviz skill's validator (light surface): categorical
# slots 1-3, and its single-hue blue ramp for magnitudes.
SURFACE, INK, INK2, GRID = "#fcfcfb", "#0b0b0b", "#52514e", "#e6e5e0"
LR, NN, ENS = "#2a78d6", "#eb6834", "#1baf7a"
BLUES = LinearSegmentedColormap.from_list("blues", [
    SURFACE, "#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95", "#0d366b"])
SIM_NOTE = "Simulated data, computed by Sentinel's own code (python/scripts/make_figures.py)"

plt.rcParams.update({
    "font.size": 20, "axes.titlesize": 22, "axes.labelsize": 20,
    "xtick.labelsize": 18, "ytick.labelsize": 18, "legend.fontsize": 18,
    "axes.edgecolor": GRID, "axes.labelcolor": INK2, "xtick.color": INK2, "ytick.color": INK2,
    "axes.spines.top": False, "axes.spines.right": False,
    "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
    "lines.linewidth": 2, "lines.solid_capstyle": "round",
})


def frame(title, subtitle, note=SIM_NOTE):
    fig = plt.figure(figsize=(16, 9), dpi=120)
    fig.text(0.05, 0.93, title, fontsize=34, fontweight="bold", color=INK, va="top")
    fig.text(0.05, 0.865, subtitle, fontsize=20, color=INK2, va="top")
    if note:
        fig.text(0.05, 0.03, note, fontsize=15, color=INK2)
    return fig


def grid(ax, axis="y"):
    ax.grid(axis=axis, color=GRID, linewidth=1)
    ax.set_axisbelow(True)


def save(fig, out, name):
    path = out / name
    fig.savefig(path)
    plt.close(fig)
    print(f"  {path}")


# ---- signal figures ------------------------------------------------------------


def range_profile(cfg, d, out):
    phone = np.array([0.0, 0.0, 0.9])
    things = {"breathing person": ((1.4, 0.3, 0.9), 0.05), "dresser": ((2.3, -0.6, 1.0), 0.15),
              "chair": ((0.5, 0.6, 0.5), 0.08)}
    scat = [Scatterer(breathing_point(things["breathing person"][0], phone, 14.0, 0.006), 0.05)]
    scat += [Scatterer(static_point(p), s) for k, (p, s) in things.items() if k != "breathing person"]
    rx = simulate(cfg, d, 20.0, scat, phone=phone, latency_samples=900, noise_std=2e-4, seed=3)
    prof = RangeProcessor(cfg, d).profiles(rx)
    a = np.abs(align(prof, find_direct_path(prof)))[:, d.min_lag:d.max_lag + 1]
    db = 20 * np.log10(a / a.max() + 1e-9)

    fig = frame("What the phone's sonar sees",
                "Echo strength at every distance, 23 times a second: each line is something in the room")
    ax = fig.add_axes([0.08, 0.13, 0.66, 0.68])
    r0, r1 = d.min_lag * d.meters_per_lag, d.max_lag * d.meters_per_lag
    im = ax.imshow(db.T, origin="lower", aspect="auto", cmap=BLUES, vmin=-45, vmax=0,
                   extent=[0, a.shape[0] / d.frame_rate, r0, r1], interpolation="nearest")
    ax.set_xlabel("time (seconds)")
    ax.set_ylabel("distance from the phone (meters)")
    labels = {name: np.linalg.norm(np.asarray(p) - phone) for name, (p, _) in things.items()}
    labels["sound straight from\nspeaker to microphone"] = r0 + 0.08
    for name, r in labels.items():
        ax.annotate(name, xy=(20.0, r), xytext=(20.5, r), color=INK, fontsize=18, va="center",
                    annotation_clip=False, linespacing=1.2)
    cb = fig.colorbar(im, ax=ax, fraction=0.025, pad=0.25)
    cb.set_label("echo strength (dB)", color=INK2)
    cb.outline.set_visible(False)
    save(fig, out, "01-sonar-range-profile.png")


def breathing(cfg, d, out):
    phone = np.array([0.0, 0.0, 0.9])
    # A whole number of breaths, so the simulated chest resumes where it stopped.
    hold = (32.0, 32.0 + 4 * 60.0 / 14.0)
    chest = Scatterer(breathing_point((1.4, 0.3, 0.9), phone, 14.0, 0.006, holds=[hold]), 0.05)
    rx = simulate(cfg, d, 60.0, [chest, Scatterer(static_point((2.3, -0.6, 1.0)), 0.15)],
                  phone=phone, latency_samples=900, noise_std=2e-4, seed=4)
    prof = RangeProcessor(cfg, d).profiles(rx)
    a = align(prof, find_direct_path(prof))
    win = int(cfg["respiration"]["window_s"] * d.frame_rate)
    res = analyze_window(a[:win], cfg, d)
    disp, _ = displacement(a[:, res.lag], d, cfg.c)
    mm = (disp - np.median(disp)) * 1000
    t = np.arange(len(mm)) / d.frame_rate

    fig = frame("Breathing, measured in millimeters",
                f"A chest 1.4 m from the phone. Sentinel measured {res.bpm:.1f} breaths per minute "
                f"(the simulated person: 14.0)")
    ax = fig.add_axes([0.08, 0.14, 0.86, 0.66])
    ax.axvspan(*hold, color="#f0efec", linewidth=0)
    pad = np.ptp(mm)
    ax.text(np.mean(hold), mm.max() + 0.08 * pad, f"breath held {hold[1] - hold[0]:.0f} s:\nflat line, pause alert",
            ha="center", va="bottom", color=INK, fontsize=19)
    ax.plot(t, mm, color=LR)
    ax.set_xlim(0, t[-1])
    ax.set_ylim(mm.min() - 0.1 * pad, mm.max() + 0.45 * pad)
    ax.set_xlabel("time (seconds)")
    ax.set_ylabel("chest movement (mm)")
    grid(ax)
    save(fig, out, "02-breathing-millimeters.png")


def doppler(cfg, d, out):
    rng = np.random.default_rng(12)
    rx, meta = make_take("fall", cfg, d, rng, duration_s=9.0)
    proc = DopplerProcessor(cfg, d)
    power = proc.batch_band_power(rx)
    # One noise floor per position of the window relative to the chirp's loop,
    # as the app keeps (bug #7 in DESIGN.md); a single floor leaves stripes.
    quiet = max(5 * proc.phases, int(1.0 * d.hop_rate))
    phase = np.arange(power.shape[0]) % proc.phases
    floors = np.stack([np.median(power[:quiet][phase[:quiet] == k], axis=0) for k in range(proc.phases)])
    db = 10 * np.log10(power / floors[phase] + 1e-30)
    db[db < cfg["doppler"]["detect_db"]] = 0.0  # below the app's motion threshold
    db[:, np.abs(proc.m) <= proc.notch] = 0.0   # the notched bins: everything that doesn't move
    speeds = proc.m * proc.dv

    fig = frame("A fall, in the Doppler signal",
                "The 21 kHz tone comes back higher when something moves toward the phone and lower when it moves away")
    ax = fig.add_axes([0.08, 0.13, 0.78, 0.68])
    t1 = power.shape[0] / d.hop_rate
    im = ax.imshow(np.clip(db, 0, 40).T, origin="lower", aspect="auto", cmap=BLUES, vmin=0, vmax=40,
                   extent=[0, t1, speeds[0] - proc.dv / 2, speeds[-1] + proc.dv / 2], interpolation="nearest")
    ax.axhline(0, color=GRID, linewidth=1)
    ax.set_xlabel("time (seconds)")
    ax.set_ylabel("speed (m/s)\n← away from phone      toward phone →")
    # Label the fall where the data puts it: the fastest strongly moving bin.
    moving = db >= 20
    hops, bins = np.nonzero(moving)
    k = np.argmax(np.abs(speeds[bins]))
    th, sp = hops[k] / d.hop_rate, speeds[bins[k]]
    span = (hops.max() - hops.min()) / d.hop_rate
    ax.annotate(f"the fall: up to {abs(sp):.1f} m/s, over in {span:.1f} s",
                xy=(th, sp), xytext=(th + 1.0, sp - 0.6 * np.sign(sp)), color=INK, fontsize=19,
                arrowprops=dict(arrowstyle="-", color=INK2, linewidth=1))
    ax.text(min(th + 1.2, t1 - 2.6), 1.6 * np.sign(sp) * -1, "afterward: stillness", color=INK, fontsize=19)
    cb = fig.colorbar(im, ax=ax, fraction=0.03, pad=0.03)
    cb.set_label("motion over background (dB)", color=INK2)
    cb.outline.set_visible(False)
    save(fig, out, "03-doppler-fall.png")


# ---- the neural network ----------------------------------------------------------


def architecture(net, out):
    w = net["weights"]
    layers = [
        ("Input", "Doppler motion\n5 channels\n× 304 steps\n(6.5 seconds)", "#f0efec"),
        ("Conv 1", f"{len(w['conv1.weight'])} filters\nwidth 7\nReLU\nmax-pool", "#cde2fb"),
        ("Conv 2", f"{len(w['conv2.weight'])} filters\nwidth 5\nReLU\nmax-pool", "#cde2fb"),
        ("Conv 3", f"{len(w['conv3.weight'])} filters\nwidth 5\nReLU", "#cde2fb"),
        ("Pool", "average and\nmaximum\nover time,\n+ scene change", "#f0efec"),
        ("Dense", f"{len(w['fc1.weight'])} units\nReLU", "#cde2fb"),
        ("Output", "6 classes:\nfall, sit,\nstand, lie,\nwalk, other", "#fde3d6"),
    ]
    fig = frame("Sentinel's neural network",
                f"A 1-D convolutional network: {net['n_weights']:,} weights, trained in PyTorch, "
                f"running on the phone in TypeScript", note=None)
    ax = fig.add_axes([0.04, 0.10, 0.92, 0.72])
    ax.set_xlim(0, len(layers))
    ax.set_ylim(0, 1)
    ax.axis("off")
    for i, (name, detail, color) in enumerate(layers):
        ax.add_patch(FancyBboxPatch((i + 0.06, 0.28), 0.88, 0.62, boxstyle="round,pad=0,rounding_size=0.06",
                                    facecolor=color, edgecolor="none"))
        ax.text(i + 0.5, 0.82, name, ha="center", va="center", fontsize=22, fontweight="bold", color=INK)
        ax.text(i + 0.5, 0.55, detail, ha="center", va="center", fontsize=17, color=INK, linespacing=1.45)
        if i < len(layers) - 1:
            ax.add_patch(FancyArrowPatch((i + 0.94, 0.59), (i + 1.06, 0.59), arrowstyle="-|>",
                                         mutation_scale=22, color=INK2, linewidth=2))
    ax.text(0.06, 0.13, "The first model looks at 11 numbers we chose by hand.", fontsize=20, color=INK)
    ax.text(0.06, 0.04, "This one looks at the motion itself and learns its own patterns.", fontsize=20, color=INK)
    fig.text(0.05, 0.03, "Drawn from web/public/nn.json, the network the app loads", fontsize=15, color=INK2)
    save(fig, out, "04-neural-network.png")


def training(cv, out):
    curves = cv["curves"]
    tr = np.array([c["train"] for c in curves])
    va = np.array([c["val"] for c in curves])
    ep = np.arange(1, tr.shape[1] + 1)
    fig = frame("Training the neural network",
                f"Each line is one of {len(curves)} rounds: train on four simulated people, "
                f"test on the fifth it has never seen")
    ax = fig.add_axes([0.08, 0.14, 0.80, 0.66])
    for i in range(len(curves)):
        ax.plot(ep, tr[i], color=LR, alpha=0.25, linewidth=1.5)
        ax.plot(ep, va[i], color=NN, alpha=0.25, linewidth=1.5)
    ax.plot(ep, tr.mean(0), color=LR, label="on the people it trained on (average)")
    ax.plot(ep, va.mean(0), color=NN, label="on the person it never saw (average)")
    for y, color in ((tr.mean(0)[-1], LR), (va.mean(0)[-1], NN)):
        ax.plot(ep[-1], y, "o", color=color, markersize=10, markeredgecolor=SURFACE, markeredgewidth=2)
        ax.text(ep[-1] + 1.2, y, f"{y:.2f}", va="center", color=INK, fontsize=19)
    ax.set_xlim(1, ep[-1])
    ax.set_ylim(0, None)
    ax.set_xlabel("training epoch (one pass over the data)")
    ax.set_ylabel("error (cross-entropy loss)")
    ax.legend(frameon=False, loc="upper right")
    grid(ax)
    save(fig, out, "05-training-curves.png")


def roc(cv, out):
    from sklearn.metrics import roc_auc_score, roc_curve

    y = np.array(cv["y"]) == CLASSES.index("fall")
    fig = frame("Catching falls without false alarms",
                "Every possible threshold, for both models: up and to the left is better")
    ax = fig.add_axes([0.10, 0.14, 0.50, 0.66])
    for key, name, color in (("lr", "Logistic regression", LR), ("nn", "Neural network", NN)):
        p = np.array(cv[key])[:, CLASSES.index("fall")]
        fpr, tpr, thr = roc_curve(y, p)
        auc = roc_auc_score(y, p)
        ax.plot(fpr, tpr, color=color, label=f"{name}  (area {auc:.3f})")
        t = cv["thresholds"][next(k for k in cv["thresholds"] if k.startswith(name))]
        fx, fy = ((p >= t) & ~y).sum() / (~y).sum(), ((p >= t) & y).sum() / y.sum()
        ax.plot(fx, fy, "o", color=color, markersize=11, markeredgecolor=SURFACE, markeredgewidth=2)
    ax.set_xlim(0, 0.3)
    ax.set_ylim(0.7, 1.005)
    ax.set_xlabel("false alarm rate")
    ax.set_ylabel("share of falls caught")
    ax.legend(frameon=False, loc="lower right")
    grid(ax, "both")
    fig.text(0.64, 0.66, "Zoomed into the top-left corner,\nwhere both models live.", fontsize=19, color=INK)
    fig.text(0.64, 0.50, "Dots: the threshold the app uses,\nchosen to catch at least 95% of\n"
             "falls in cross-validation.", fontsize=19, color=INK)
    fig.text(0.64, 0.30, "Scored by holding out one\nsimulated person at a time.", fontsize=19, color=INK2)
    save(fig, out, "06-roc-curve.png")


def confusion(cv, out):
    y = np.array(cv["y"])
    fig = frame("What each model thought every movement was",
                "Rows: what really happened. Columns: what the model said. Percent of each row.")
    for i, (key, name) in enumerate((("lr", "Logistic regression (11 features)"), ("nn", "Neural network (raw Doppler)"))):
        pred = np.array(cv[key]).argmax(1)
        m = np.zeros((len(CLASSES), len(CLASSES)))
        for t, p in zip(y, pred):
            m[t, p] += 1
        m = m / m.sum(1, keepdims=True)
        ax = fig.add_axes([0.08 + i * 0.46, 0.12, 0.38, 0.62])
        ax.imshow(m, cmap=BLUES, vmin=0, vmax=1)
        for r in range(len(CLASSES)):
            for c in range(len(CLASSES)):
                v = m[r, c]
                if v >= 0.005:
                    ax.text(c, r, f"{v:.0%}", ha="center", va="center", fontsize=16,
                            color=SURFACE if v > 0.55 else INK)
        ax.set_xticks(range(len(CLASSES)), CLASSES, rotation=0)
        ax.set_yticks(range(len(CLASSES)), CLASSES if i == 0 else [])
        ax.tick_params(length=0)
        for s in ax.spines.values():
            s.set_visible(False)
        ax.set_title(name, color=INK, pad=14)
    save(fig, out, "07-confusion-matrices.png")


def stress(st, out):
    cases = {c["case"]: c for c in st["cases"]}
    names = {"fall": "Normal fall", "slow_fall": "Slow fall", "partial_fall": "Partial fall",
             "pet": "Dog running past", "sit": "Sitting down", "other": "Waving arms"}
    fig = frame("Stress test: harder cases the models never trained on",
                "60 new simulated takes per case. Thin lines: the 95% range for the true rate.",
                note="Simulated data (reports/stress.json)")
    panels = ((["fall", "slow_fall", "partial_fall"], "Falls caught (higher is better)"),
              (["pet", "sit", "other"], "False alarms (lower is better)"))
    for i, (keys, title) in enumerate(panels):
        ax = fig.add_axes([0.13 + i * 0.47, 0.14, 0.33, 0.62])
        for j, k in enumerate(keys):
            c = cases[k]
            for off, (model, color) in zip((-0.19, 0.19), (("lr", LR), ("nn", NN))):
                v = c[model]["alerts"] / c["n"]
                yy = j + off
                ax.barh(yy, v, height=0.30, color=color, label=st["models"][model] if j == 0 else None)
                ax.plot([c[model]["lo"], c[model]["hi"]], [yy, yy], color=INK2, linewidth=1)
                ax.text(max(v, c[model]["hi"]) + 0.02, yy, f"{v:.0%}", va="center", fontsize=17, color=INK)
        ax.set_yticks(range(len(keys)), [names[k] for k in keys])
        ax.invert_yaxis()
        ax.set_xlim(0, 1.18)
        ax.set_xticks([0, 0.5, 1], ["0%", "50%", "100%"])
        ax.set_title(title, color=INK, loc="left", pad=14)
        ax.tick_params(axis="y", length=0)
        grid(ax, "x")
    handles, labels = fig.axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, frameon=False, loc="lower right", bbox_to_anchor=(0.95, 0.005), ncol=2)
    save(fig, out, "08-stress-test.png")


def pet_fix(st, out):
    pet = next(c for c in st["cases"] if c["case"] == "pet")
    steps = [("First model", 0.27),
             ("+ checks if the room changed,\n+ pets in training", pet["lr"]["alerts"] / pet["n"]),
             ("Neural network", pet["nn"]["alerts"] / pet["n"])]
    fig = frame("Fixing false alarms from a dog",
                "Share of times a dog running past a seated person set off a fall alert",
                note="Simulated data. 27%: Sentinel's first stress test (commit 1236b0d). "
                     "The others: reports/stress.json")
    ax = fig.add_axes([0.30, 0.16, 0.60, 0.60])
    for j, (label, v) in enumerate(steps):
        ax.barh(j, v, height=0.42, color=LR)
        ax.text(v + 0.006, j, f"{v:.0%}", va="center", fontsize=24, color=INK, fontweight="bold")
    ax.set_yticks(range(len(steps)), [s[0] for s in steps], fontsize=20)
    ax.invert_yaxis()
    ax.set_xlim(0, 0.32)
    ax.set_xticks([0, 0.1, 0.2, 0.3], ["0%", "10%", "20%", "30%"])
    ax.tick_params(axis="y", length=0)
    grid(ax, "x")
    save(fig, out, "09-dog-false-alarms.png")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="../docs/video/figures")
    ap.add_argument("--nn", default="../web/public/nn.json")
    ap.add_argument("--cv", default="../reports/nn-cv.json")
    ap.add_argument("--stress", default="../reports/stress.json")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    cfg = load_config()
    d = cfg.derive(48000.0)
    print("figures:")
    range_profile(cfg, d, out)
    breathing(cfg, d, out)
    doppler(cfg, d, out)
    architecture(json.loads(Path(args.nn).read_text()), out)
    cv = json.loads(Path(args.cv).read_text())
    training(cv, out)
    roc(cv, out)
    confusion(cv, out)
    st = json.loads(Path(args.stress).read_text())
    stress(st, out)
    pet_fix(st, out)


if __name__ == "__main__":
    main()
