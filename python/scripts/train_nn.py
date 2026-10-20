"""Train the neural network and compare it with logistic regression.

    python scripts/train_nn.py --data ../data/synthetic

Both models are scored the same way, on the same takes: hold out one person
at a time, then pick the threshold that catches 95% of falls. A third row
averages the two models' probabilities (an ensemble), which is what the app
uses when both models are present.

Writes the network for the app (web/public/nn.json), a report
(reports/neural-network.md, or -synthetic.md for simulated data), and the
raw cross-validation results the figures are drawn from (reports/nn-cv.json).
"""

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.dataset import NON_ACTIVITY_LABELS, load_take, take_meta
from sentinel.model import CLASSES, cross_val_proba, cv_folds, fall_metrics
from sentinel.nn import available_hops, event_window, fit, predict_torch, raw_channels, window_spec

SHIFTS = (-10, -5, 0, 5, 10)  # hops of start-time jitter for training only


def load(root, cfg, group_by):
    feats, xs, scene, ys, gs = [], [[] for _ in SHIFTS], [], [], []
    for wav in sorted(Path(root).glob("*.wav")):
        if (take_meta(wav) or {}).get("label") in NON_ACTIVITY_LABELS:
            continue
        t = load_take(wav, cfg)
        if t.features is None or t.meta["label"] not in CLASSES:
            continue
        ms = t.motion
        w = window_spec(cfg, ms.hop_rate)
        raw = raw_channels(ms)
        avail = available_hops(t.span, cfg, ms.hop_rate, len(ms))
        for k, sh in enumerate(SHIFTS):
            xs[k].append(event_window(raw, t.span.start + sh, avail, cfg, w))
        feats.append(t.features)
        scene.append(t.features[-1])
        ys.append(CLASSES.index(t.meta["label"]))
        gs.append("/".join(str(t.meta.get(k, "?")) for k in group_by.split("+")))
    return (np.array(feats), [np.array(x) for x in xs], np.array(scene), np.array(ys), np.array(gs))


def render(rows, n, scheme, data, synthetic, n_weights, epochs):
    head = ["# Neural network vs. logistic regression", "",
            f"- Data: `{data}`" + ("  **(synthetic, not evidence of real-world performance)**" if synthetic else ""),
            f"- Takes: {n}. Evaluation: {scheme}, the same folds for every model.",
            f"- Network: 1-D convolutional, {n_weights:,} weights, {epochs} epochs, trained with PyTorch.",
            "- Every threshold is chosen to catch 95% of falls in cross-validation.", "",
            "| Model | Falls caught | Non-falls ignored | ROC AUC | Accuracy (6 classes) |",
            "|---|---|---|---|---|"]
    for name, m in rows:
        head.append(f"| {name} | {m['fall_sensitivity']:.1%} | {m['fall_specificity']:.1%} | "
                    f"{m['fall_auc']:.3f} | {m['accuracy']:.1%} |")
    head += ["", "The logistic regression sees 11 measurements chosen by hand; the network",
             "sees about six seconds of the raw Doppler signal and learns its own.",
             "Where the two disagree, averaging them (the ensemble) is usually",
             "steadier than either alone. Scores within a point or two of each other",
             "are within the noise of this many takes."]
    for name, m in rows:
        head += ["", f"## {name}: confusion matrix (rows = true, columns = predicted)", "",
                 "| | " + " | ".join(CLASSES) + " |", "|---" * (len(CLASSES) + 1) + "|"]
        for i, row in enumerate(m["confusion"]):
            head.append(f"| **{CLASSES[i]}** | " + " | ".join(str(v) for v in row) + " |")
    return "\n".join(head) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", default="../web/public/nn.json")
    ap.add_argument("--report")
    ap.add_argument("--cv-out", default="../reports/nn-cv.json")
    ap.add_argument("--group-by", default="person")
    ap.add_argument("--epochs", type=int, default=80)
    args = ap.parse_args()

    cfg = load_config()
    synthetic = "synthetic" in str(args.data)
    report_path = args.report or f"../reports/neural-network{'-synthetic' if synthetic else ''}.md"
    feats, xs, scene, y, g = load(args.data, cfg, args.group_by)
    if len(y) == 0:
        raise SystemExit("no usable takes found")
    print(f"{len(y)} takes, input {xs[0].shape[1:]} per take")

    folds, scheme = cv_folds(y, g)
    nn_probs = np.zeros((len(y), len(CLASSES)))
    curves = []
    for k, (tr, te) in enumerate(folds):
        f = fit([x[tr] for x in xs], scene[tr], y[tr], epochs=args.epochs, seed=k,
                val=(xs[0][te], scene[te], y[te]))
        nn_probs[te] = predict_torch(f.model, xs[0][te], scene[te])
        curves.append(f.curves)
        print(f"  fold {k + 1}/{len(folds)}: held-out loss {f.curves['val'][-1]:.3f}")

    lr_probs, _ = cross_val_proba(feats, y, g)
    ens_probs = (lr_probs + nn_probs) / 2
    rows = [("Logistic regression (11 features)", fall_metrics(lr_probs, y)),
            ("Neural network (raw Doppler)", fall_metrics(nn_probs, y)),
            ("Ensemble (average of both)", fall_metrics(ens_probs, y))]
    for name, m in rows:
        print(f"{name:36s} falls {m['fall_sensitivity']:.1%}  non-falls {m['fall_specificity']:.1%}  "
              f"AUC {m['fall_auc']:.3f}")

    final = fit(xs, scene, y, epochs=args.epochs, seed=len(folds))
    model = final.model
    model["fall_threshold"] = rows[1][1]["fall_threshold"]
    model["ensemble_threshold"] = rows[2][1]["fall_threshold"]
    model["training"] = {
        "data": str(args.data), "synthetic": synthetic, "group_by": args.group_by,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "config_version": cfg["version"], "epochs": args.epochs, "scheme": scheme, "n": int(len(y)),
        "report": {name: m for name, m in rows},
    }
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(model))
    Path(report_path).parent.mkdir(parents=True, exist_ok=True)
    Path(report_path).write_text(render(rows, len(y), scheme, args.data, synthetic, model["n_weights"], args.epochs))
    Path(args.cv_out).write_text(json.dumps({
        "classes": CLASSES, "y": y.tolist(), "groups": g.tolist(), "synthetic": synthetic,
        "lr": lr_probs.tolist(), "nn": nn_probs.tolist(), "ensemble": ens_probs.tolist(),
        "curves": curves, "final_curve": final.curves["train"],
        "thresholds": {name: m["fall_threshold"] for name, m in rows},
    }))
    print(f"network -> {args.out} ({model['n_weights']:,} weights)\nreport -> {report_path}\ncv -> {args.cv_out}")


if __name__ == "__main__":
    main()
