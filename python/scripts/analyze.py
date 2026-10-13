"""Plot everything the pipeline sees in one recording. Use it on every real take
that misbehaves before touching a threshold.

    python scripts/analyze.py ../data/real/P1_shelfA_fall_017.wav
"""

import argparse
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from sentinel import load_config
from sentinel.dataset import analyze_take, read_wav
from sentinel.doppler import DopplerProcessor
from sentinel.features import FEATURE_NAMES
from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.respiration import analyze_window


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("--out")
    args = ap.parse_args()
    cfg = load_config()
    fs, x = read_wav(args.wav)
    d = cfg.derive(fs)

    prof = RangeProcessor(cfg, d).profiles(x)
    a = align(prof, find_direct_path(prof))
    resp = analyze_window(a, cfg, d)
    ms, spans, span, feats = analyze_take(x, fs, cfg)
    power = DopplerProcessor(cfg, d).batch_band_power(x)

    fig, ax = plt.subplots(4, 1, figsize=(11, 12), constrained_layout=True)
    clutter_removed = np.abs(a[:, : d.max_lag] - a[:, : d.max_lag].mean(0))
    ax[0].imshow(20 * np.log10(clutter_removed.T + 1e-12), aspect="auto", origin="lower",
                 extent=[0, len(a) / d.frame_rate, 0, d.max_lag * d.meters_per_lag], cmap="magma")
    ax[0].axhline(resp.range_m, color="cyan", lw=0.8)
    ax[0].set(title="Range vs time, static clutter removed (cyan: chosen breathing range)",
              ylabel="range (m)")

    t = np.arange(len(resp.displacement_m)) / d.frame_rate
    unit = "mm" if resp.calibrated else "a.u."
    ax[1].plot(t, resp.displacement_m * (1000 if resp.calibrated else 1), lw=0.8)
    ax[1].set(title=f"Breathing at {resp.range_m:.2f} m: {resp.bpm:.1f} bpm, confidence "
                    f"{resp.confidence:.2f}, presence {resp.presence_db:.1f} dB", ylabel=unit)

    vel = (np.arange(power.shape[1]) - d.doppler_half_bins) * d.meters_per_sec_per_bin
    ax[2].imshow(10 * np.log10(power.T + 1e-30), aspect="auto", origin="lower", cmap="viridis",
                 extent=[0, len(power) / d.hop_rate, vel[0], vel[-1]])
    ax[2].set(title="Doppler (positive = toward phone)", ylabel="m/s")

    th = np.arange(len(ms)) / d.hop_rate
    ax[3].plot(th, ms.energy_db, lw=0.8, label="motion energy (dB)")
    ax[3].plot(th, ms.v_pos * 10, lw=0.8, label="approach speed x10")
    ax[3].plot(th, ms.v_neg * 10, lw=0.8, label="recede speed x10")
    for s in spans:
        ax[3].axvspan(s.start / d.hop_rate, s.end / d.hop_rate, color="orange" if s == span else "gray", alpha=0.25)
    ax[3].axhline(cfg["events"]["on_db"], color="k", ls=":", lw=0.8)
    ax[3].set(ylim=(-10, 45), xlabel="seconds", title="Motion events (orange: the one used for features)")
    ax[3].legend(loc="upper right", fontsize=8)

    out = args.out or str(Path(args.wav).with_suffix(".png"))
    fig.savefig(out, dpi=110)
    print(f"-> {out}")
    if feats is not None:
        for n, v in zip(FEATURE_NAMES, feats):
            print(f"  {n:18s} {v:8.3f}")
    else:
        print("  no motion event detected")


if __name__ == "__main__":
    main()
