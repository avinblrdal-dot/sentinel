"""Train the activity classifier and write an evaluation report.

    python scripts/train.py --data ../data/real --out ../web/public/model.json

Cross-validation holds out one person at a time (--group-by person), so the
reported numbers estimate performance on someone the model has never seen.
Use --group-by person+placement to also hold out phone placements.
"""

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.dataset import load_dataset
from sentinel.model import CLASSES, save_model, train_and_evaluate


def render_report(report: dict, missed: list, data_dir: str, synthetic: bool) -> str:
    lines = [f"# Sentinel classifier report", "",
             f"- Data: `{data_dir}`" + ("  **(synthetic, not evidence of real-world performance)**" if synthetic else ""),
             f"- Takes used: {report['n']}, takes with no detected event: {len(missed)}",
             f"- Evaluation: {report['scheme']}", "",
             "## Fall detection", "",
             f"| | Sentinel model | Rule: peak speed >= 1.5 m/s |",
             f"|---|---|---|",
             f"| Sensitivity (falls caught) | {report['fall_sensitivity']:.1%} | {report['rule_peak_speed_1p5']['sensitivity']:.1%} |",
             f"| Specificity (non-falls ignored) | {report['fall_specificity']:.1%} | {report['rule_peak_speed_1p5']['specificity']:.1%} |",
             f"| ROC AUC | {report['fall_auc']:.3f} | |" if report["fall_auc"] is not None else "",
             "", f"Threshold P(fall) >= {report['fall_threshold']:.3f}, chosen to catch 95% of falls in cross-validation.",
             "", "## Confusion matrix (rows = true, columns = predicted)", "",
             "| | " + " | ".join(CLASSES) + " |", "|---" * (len(CLASSES) + 1) + "|"]
    for i, row in enumerate(report["confusion"]):
        lines.append(f"| **{CLASSES[i]}** | " + " | ".join(str(v) for v in row) + " |")
    lines += ["", f"Overall accuracy: {report['accuracy']:.1%}"]
    if missed:
        lines += ["", "## Takes with no detected event", ""]
        by = {}
        for t in missed:
            by.setdefault(t.meta["label"], []).append(t.path.name)
        for label, names in sorted(by.items()):
            lines.append(f"- {label}: {len(names)} ({', '.join(names[:5])}{'...' if len(names) > 5 else ''})")
        lines.append("")
        lines.append("A missed fall here is a fall the system would never have alerted on. "
                     "Count these against sensitivity when you report results.")
    return "\n".join(lines) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", default="../web/public/model.json")
    ap.add_argument("--report", default="../reports/classifier.md")
    ap.add_argument("--group-by", default="person")
    ap.add_argument("--C", type=float, default=1.0)
    args = ap.parse_args()

    cfg = load_config()
    x, y, g, missed = load_dataset(args.data, cfg, args.group_by)
    if len(x) == 0:
        raise SystemExit("no usable takes found")
    synthetic = "synthetic" in str(args.data)
    meta = {"data": str(args.data), "synthetic": synthetic, "group_by": args.group_by,
            "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "config_version": cfg["version"], "missed_takes": len(missed)}
    res = train_and_evaluate(x, y, g, c=args.C, meta=meta)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    save_model(res.model, args.out)
    Path(args.report).parent.mkdir(parents=True, exist_ok=True)
    Path(args.report).write_text(render_report(res.report, missed, args.data, synthetic))
    r = res.report
    print(f"{r['n']} takes, {len(missed)} missed | {r['scheme']}")
    print(f"fall sensitivity {r['fall_sensitivity']:.1%}  specificity {r['fall_specificity']:.1%}  "
          f"AUC {r['fall_auc']}  | rule baseline {r['rule_peak_speed_1p5']}")
    print(f"model -> {args.out}\nreport -> {args.report}")


if __name__ == "__main__":
    main()
