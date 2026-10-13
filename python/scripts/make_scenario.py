"""A simulated night for exercising the whole app without a phone:

    0-40 s   asleep, breathing 13/min
    40-56 s  breath held (a pause)
    56-75 s  breathing again
    ~75 s    gets up and falls
    after    lies still on the floor, breathing

    python scripts/make_scenario.py --out ../web/dist/samples/scenario.wav

The WAV's metadata says synthetic: true and the app shows it as a replay.
"""

import argparse
import json
import struct
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.simulate import Scatterer, breathing_point, simulate, static_point
from sentinel.synth import body_points


def write_take_wav(path, fs, x, meta):
    """Same layout as web/src/net/wav.ts: PCM16 + an "smta" JSON chunk."""
    m = json.dumps(meta).encode()
    pad = len(m) % 2
    pcm = (np.clip(x, -1, 1) * 32767).round().astype("<i2").tobytes()
    body = (b"WAVE" + b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, int(fs), int(fs) * 2, 2, 16)
            + b"smta" + struct.pack("<I", len(m)) + m + b"\0" * pad
            + b"data" + struct.pack("<I", len(pcm)) + pcm)
    Path(path).write_bytes(b"RIFF" + struct.pack("<I", len(body)) + body)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="../web/dist/samples/scenario.wav")
    ap.add_argument("--fall-at", type=float, default=75.0)
    ap.add_argument("--seconds", type=float, default=95.0)
    args = ap.parse_args()
    cfg = load_config()
    d = cfg.derive(48000.0)
    phone = np.array([0.0, 0.0, 1.5])
    rng = np.random.default_rng(11)

    # Sleeper in bed: breathing with a hold. Stops existing (gets up) before the fall.
    chest = breathing_point((1.6, 0.4, 0.6), phone, 13.0, 0.005, holds=[(40.0, 56.0)])
    def asleep(t):
        p = chest(t)
        gone = t > args.fall_at - 3.0
        p[gone] = [9.0, 9.0, 9.0]  # far away = effectively silent
        return p
    scat = [Scatterer(asleep, 0.05)]
    # The fall itself, starting from standing next to the bed.
    for tr, s in body_points("fall", rng, np.array([1.5, -0.3, 0.0]), args.fall_at):
        def standing_then_fall(t, tr=tr):
            p = tr(t)
            p[t < args.fall_at - 3.0] = [9.0, 9.0, 9.0]
            return p
        scat.append(Scatterer(standing_then_fall, s))
    # After the fall: still on the floor, breathing.
    floor_chest = breathing_point((2.1, -0.3, 0.2), phone, 16.0, 0.004)
    def on_floor(t):
        p = floor_chest(t)
        p[t < args.fall_at + 1.5] = [9.0, 9.0, 9.0]
        return p
    scat.append(Scatterer(on_floor, 0.03))
    for pos, sig in [((2.4, 1.2, 0.8), 0.15), ((0.8, -1.4, 0.3), 0.1), ((3.0, 0.0, 1.0), 0.2)]:
        scat.append(Scatterer(static_point(pos), sig))

    rx = simulate(cfg, d, args.seconds, scat, phone=phone, latency_samples=1500.0, noise_std=2e-4, seed=3)
    rx = rx / np.abs(rx).max() * 0.8
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    meta = {"label": "scenario", "synthetic": True, "device": "simulator", "fs": d.fs,
            "config_version": cfg["version"], "description": "simulated night: breathing, a 16 s pause, a fall"}
    write_take_wav(args.out, d.fs, rx, meta)
    print(f"-> {args.out} ({len(rx) / d.fs:.0f} s)")


if __name__ == "__main__":
    main()
