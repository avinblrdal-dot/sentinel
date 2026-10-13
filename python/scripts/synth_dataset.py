"""Generate synthetic takes in the same on-disk format as real recordings.

    python scripts/synth_dataset.py --out ../data/synthetic --per-class 60

Use these to exercise training and the web app before real data exists.
A model trained on them is labeled synthetic everywhere it appears.
"""

import argparse
import json
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.dataset import write_wav
from sentinel.model import CLASSES
from sentinel.synth import make_take, training_variant


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="../data/synthetic")
    ap.add_argument("--per-class", type=int, default=60)
    ap.add_argument("--fs", type=float, default=48000.0)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    cfg = load_config()
    d = cfg.derive(args.fs)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(args.seed)
    for label in CLASSES:
        for i in range(args.per_class):
            variant = training_variant(label, rng)
            rx, meta = make_take(variant, cfg, d, rng)
            name = f"{meta['person']}_sim_{variant}_{i:03d}"
            write_wav(out / f"{name}.wav", d.fs, rx)
            (out / f"{name}.json").write_text(json.dumps(meta, indent=1))
        print(f"{label}: {args.per_class} takes")


if __name__ == "__main__":
    main()
