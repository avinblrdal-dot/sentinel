"""Stress-test the fall pipeline on harder simulated cases than it trained on.

    python scripts/stress_test.py

Tests the model the app ships (web/public/model.json, trained by
`make train-synth` on the standard activities plus synth.TRAINING_MIX) on
new simulated takes, from a different random seed, of:
  * slow falls (older-adult-like, bracing the whole way down)
  * partial falls (stopped by knees, a bed, or a wall)
  * a small dog running through the room (should NOT alert)
using the same rule the app uses to alert: P(fall) >= threshold and the room
is still afterwards. Writes reports/stress.md.

Like all simulator results, this finds weak spots; it does not measure
real-world performance.
"""

import argparse
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.dataset import analyze_take
from sentinel.features import FEATURE_NAMES
from sentinel.model import CLASSES, load_model, predict_proba
from sentinel.synth import TRAINING_MIX, make_take

STILL = FEATURE_NAMES.index("post_stillness")


def wilson(k, n, z=1.96):
    """95% confidence interval for a rate of k out of n (Wilson score)."""
    if n == 0:
        return 0.0, 1.0
    p = k / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return max(0.0, centre - half), min(1.0, centre + half)


def features_for(label, n, cfg, d, rng):
    out = []
    for _ in range(n):
        rx, meta = make_take(label, cfg, d, rng)
        _, _, _, f = analyze_take(rx, d.fs, cfg)
        out.append(f)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="../web/public/model.json")
    ap.add_argument("--test-per-case", type=int, default=60)
    ap.add_argument("--report", default="../reports/stress.md")
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    cfg = load_config()
    d = cfg.derive(48000.0)
    rng = np.random.default_rng(args.seed)
    min_still = cfg["alerts"]["min_post_stillness"]

    model = load_model(args.model)
    thr = model["fall_threshold"]
    n_train = sum(model["training"]["report"]["class_counts"].values())

    def alert_rate(feats):
        hits = missed = 0
        for f in feats:
            if f is None:
                missed += 1
                continue
            p = predict_proba(model, f)[0][CLASSES.index("fall")]
            hits += int(p >= thr and f[STILL] >= min_still)
        return hits, missed

    rows = []
    for case, should_alert in (("fall", True), ("slow_fall", True), ("partial_fall", True), ("pet", False), ("other", False), ("sit", False)):
        feats = features_for(case, args.test_per_case, cfg, d, rng)
        hits, missed = alert_rate(feats)
        lo, hi = wilson(hits, len(feats))
        rows.append((case, should_alert, hits / len(feats), lo, hi, missed))
        print(f"{case:13s} alerts {hits / len(feats):6.1%}  [{lo:.0%}-{hi:.0%}]  (no event detected in {missed})")

    lines = ["# Stress test (simulated)", "",
             f"Shipped model (`{args.model}`), trained on {n_train} simulated takes "
             f"with training mix {dict(TRAINING_MIX)}. Alert rule: P(fall) >= {thr:.2f} "
             f"and post-event stillness >= {min_still}. {args.test_per_case} new takes per case.", "",
             "| Case | Should alert? | Alerted | 95% interval | No event detected | Verdict |",
             "|---|---|---|---|---|---|"]
    for case, should, rate, lo, hi, missed in rows:
        good = rate >= 0.9 if should else rate <= 0.1
        lines.append(f"| {case} | {'yes' if should else 'no'} | {rate:.0%} | {lo:.0%}-{hi:.0%} | {missed} "
                     f"| {'ok' if good else '**weak spot**'} |")
    lines += ["", "The interval is where the true rate probably is, given only this many takes.",
              "\"No event detected\" counts as no alert: for a fall that is a miss.", "",
              "Weak spots are what to look hardest at in real recordings: record more of",
              "them, and check them in `analyze.py`. Simulated results find weak spots;",
              "they do not measure real-world performance."]
    Path(args.report).parent.mkdir(parents=True, exist_ok=True)
    Path(args.report).write_text("\n".join(lines) + "\n")
    print(f"report -> {args.report}")


if __name__ == "__main__":
    main()
