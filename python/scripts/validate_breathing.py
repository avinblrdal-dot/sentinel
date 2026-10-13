"""Score breathing-rate estimates against paced-breathing takes.

    python scripts/validate_breathing.py --data ../data/real

Writes reports/breathing.md with one row per take and the summary numbers
to quote in the submission.
"""

import argparse
from pathlib import Path

from sentinel import load_config
from sentinel.dataset import read_wav, take_meta
from sentinel.validation import PacedResult, estimate_paced, summarize


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--report", default="../reports/breathing.md")
    args = ap.parse_args()
    cfg = load_config()
    results = []
    for wav in sorted(Path(args.data).glob("*.wav")):
        meta = take_meta(wav) or {}
        if meta.get("label") != "paced":
            continue
        fs, x = read_wav(wav)
        bpm, conf, pdb, rng = estimate_paced(x, fs, cfg.with_band(meta.get("band")))
        results.append(PacedResult(wav.name, float(meta["paced_bpm"]), bpm, conf, pdb, rng))
    s = summarize(results)
    synthetic = "synthetic" in str(args.data)
    lines = ["# Breathing-rate accuracy", "",
             f"- Data: `{args.data}`" + ("  **(synthetic)**" if synthetic else ""),
             f"- Takes: {s['n']}"]
    if s["n"]:
        lines += [f"- Mean absolute error: **{s['mae_bpm']:.2f} breaths/min**",
                  f"- Bias: {s['bias_bpm']:+.2f} breaths/min, worst take {s['max_abs_bpm']:.2f}",
                  f"- Within 1 breath/min of the pacer: {s['within_1_bpm']:.0%}", "",
                  "| Take | Paced | Estimated | Error | Confidence | Presence dB | Range m |",
                  "|---|---|---|---|---|---|---|"]
        for r in results:
            lines.append(f"| {r.name} | {r.paced_bpm:.0f} | {r.estimated_bpm:.1f} | {r.error:+.1f} | "
                         f"{r.confidence:.2f} | {r.presence_db:.1f} | {r.range_m:.2f} |")
    Path(args.report).parent.mkdir(parents=True, exist_ok=True)
    Path(args.report).write_text("\n".join(lines) + "\n")
    print("\n".join(lines[:6]))
    print(f"report -> {args.report}")


if __name__ == "__main__":
    main()
