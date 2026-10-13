"""Breathing-rate accuracy against a paced reference.

A person breathes in time with a visual pacing guide at a known rate (the
web app's Record screen, "Breathing accuracy test") while the phone records.
The guide is the ground truth. This is how you turn "the trace looks like
breathing" into a number a judge can check: mean absolute error in breaths
per minute, take by take.

People do not follow a pacer perfectly for the first breaths, so the first
`settle_s` seconds are skipped and the estimate uses one window_s window
after that.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .config import Config
from .ranging import RangeProcessor, align, find_direct_path
from .respiration import analyze_window


@dataclass
class PacedResult:
    name: str
    paced_bpm: float
    estimated_bpm: float
    confidence: float
    presence_db: float
    range_m: float

    @property
    def error(self) -> float:
        return self.estimated_bpm - self.paced_bpm


def estimate_paced(x: np.ndarray, fs: float, cfg: Config, settle_s: float = 10.0) -> tuple[float, float, float, float]:
    d = cfg.derive(fs)
    prof = RangeProcessor(cfg, d).profiles(x)
    a = align(prof, find_direct_path(prof[: max(1, int(cfg["ranging"]["calibration_s"] * d.frame_rate))]))
    start = int(settle_s * d.frame_rate)
    win = int(cfg["respiration"]["window_s"] * d.frame_rate)
    seg = a[start: start + win] if len(a) - start >= win else a[start:]
    res = analyze_window(seg, cfg, d)
    return res.bpm, res.confidence, res.presence_db, res.range_m


def summarize(results: list[PacedResult]) -> dict:
    if not results:
        return {"n": 0}
    err = np.array([r.error for r in results])
    return {
        "n": len(results),
        "mae_bpm": float(np.mean(np.abs(err))),
        "bias_bpm": float(np.mean(err)),
        "max_abs_bpm": float(np.max(np.abs(err))),
        "within_1_bpm": float(np.mean(np.abs(err) <= 1.0)),
    }
