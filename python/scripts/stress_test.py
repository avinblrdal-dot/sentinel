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
import json
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.dataset import analyze_take
from sentinel.features import FEATURE_NAMES
from sentinel.model import CLASSES, load_model, predict_proba
from sentinel.nn import available_hops, event_window, predict_torch, raw_channels, window_spec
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


def takes_for(label, n, cfg, d, rng):
    """(features, network input) per take; (None, None) if no event was found."""
    out = []
    for _ in range(n):
        rx, meta = make_take(label, cfg, d, rng)
        ms, _, span, f = analyze_take(rx, d.fs, cfg)
        if f is None:
            out.append((None, None))
            continue
        w = window_spec(cfg, ms.hop_rate)
        x = event_window(raw_channels(ms), span.start, available_hops(span, cfg, ms.hop_rate, len(ms)), cfg, w)
        out.append((f, x))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="../web/public/model.json")
    ap.add_argument("--nn", default="../web/public/nn.json")
    ap.add_argument("--test-per-case", type=int, default=60)
    ap.add_argument("--report", default="../reports/stress.md")
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    cfg = load_config()
    d = cfg.derive(48000.0)
    rng = np.random.default_rng(args.seed)
    min_still = cfg["alerts"]["min_post_stillness"]

    model = load_model(args.model)
    net = json.loads(Path(args.nn).read_text()) if Path(args.nn).exists() else None
    n_train = sum(model["training"]["report"]["class_counts"].values())
    fall = CLASSES.index("fall")

    def p_fall(kind, takes):
        """P(fall) for each take that had an event, from one model."""
        fs = np.array([f for f, _ in takes])
        if kind == "lr":
            return predict_proba(model, fs)[:, fall]
        nn_p = predict_torch(net, np.stack([x for _, x in takes]), fs[:, -1])[:, fall]
        return nn_p if kind == "nn" else (predict_proba(model, fs)[:, fall] + nn_p) / 2

    kinds = [("lr", "Logistic regression", model["fall_threshold"])]
    if net:
        kinds += [("nn", "Neural network", net["fall_threshold"]),
                  ("ens", "Ensemble", net["ensemble_threshold"])]

    rows = []
    for case, should_alert in (("fall", True), ("slow_fall", True), ("partial_fall", True), ("pet", False), ("other", False), ("sit", False)):
        takes = takes_for(case, args.test_per_case, cfg, d, rng)
        found = [t for t in takes if t[0] is not None]
        missed = len(takes) - len(found)
        result = {}
        for kind, _, thr in kinds:
            hits = 0
            if found:
                still = np.array([f[STILL] for f, _ in found])
                hits = int(((p_fall(kind, found) >= thr) & (still >= min_still)).sum())
            result[kind] = (hits, *wilson(hits, len(takes)))
        rows.append((case, should_alert, len(takes), missed, result))
        print(f"{case:13s} " + "  ".join(f"{k} {r[0] / len(takes):5.1%}" for k, r in result.items())
              + f"  (no event in {missed})")

    lines = ["# Stress test (simulated)", "",
             f"Shipped models, trained on {n_train} simulated takes with training mix "
             f"{dict(TRAINING_MIX)}, tested on {args.test_per_case} new takes per case "
             f"(a different random seed). Alert rule for each model: P(fall) over its own "
             f"threshold ({', '.join(f'{name} {thr:.2f}' for _, name, thr in kinds)}) "
             f"and post-event stillness >= {min_still}.", "",
             "| Case | Should alert? | " + " | ".join(name for _, name, _ in kinds)
             + " | No event detected |",
             "|---|---|" + "---|" * len(kinds) + "---|"]
    for case, should, n, missed, result in rows:
        cells = []
        for kind, _, _ in kinds:
            hits, lo, hi = result[kind]
            rate = hits / n
            good = rate >= 0.9 if should else rate <= 0.1
            cells.append(f"{rate:.0%} ({lo:.0%}-{hi:.0%}){'' if good else ' **weak**'}")
        lines.append(f"| {case} | {'yes' if should else 'no'} | " + " | ".join(cells) + f" | {missed} |")
    lines += ["", "Brackets are the 95% interval: where the true rate probably is, given only",
              "this many takes. Slow and partial falls are left out of training on purpose,",
              "so these rows measure how each model copes with falls it has never seen.",
              "\"No event detected\" counts as no alert: for a fall that is a miss.", "",
              "Weak spots are what to look hardest at in real recordings: record more of",
              "them, and check them in `analyze.py`. Simulated results find weak spots;",
              "they do not measure real-world performance."]
    Path(args.report).parent.mkdir(parents=True, exist_ok=True)
    Path(args.report).write_text("\n".join(lines) + "\n")
    Path(args.report).with_suffix(".json").write_text(json.dumps({
        "models": {kind: name for kind, name, _ in kinds},
        "cases": [{"case": case, "should_alert": should, "n": n, "no_event": missed,
                   **{kind: {"alerts": r[0], "lo": r[1], "hi": r[2]} for kind, r in result.items()}}
                  for case, should, n, missed, result in rows],
    }, indent=1))
    print(f"report -> {args.report}")


if __name__ == "__main__":
    main()
