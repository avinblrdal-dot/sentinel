"""Per-event features for the activity classifier.

Ten numbers per event, chosen because each corresponds to something physical
that differs between a fall and the things that look like one:

  peak_speed        falls are fast (1.5-3 m/s); sitting is ~0.5-1 m/s
  p90_speed         robust version of the above
  duration_s        falls are short; walking is long
  rise_time_s       falls accelerate quickly
  stop_time_s       falls stop abruptly at impact; sitting decelerates smoothly
  max_energy_db     how much of the room is moving
  post_stillness    after a fall the person usually stays down and still
  approach_fraction direction of motion relative to the phone
  peak_accel        derivative of speed; impacts produce large values
  speed_std         variability; walking is periodic, a fall is one sweep

Everything is computed from MotionSeries with plain arithmetic (median of
three, linear-interpolated percentile, central differences) that the
TypeScript port reproduces exactly.
"""

from __future__ import annotations

import numpy as np

from .config import Config
from .doppler import MotionSeries
from .events import EventSpan

FEATURE_NAMES = [
    "peak_speed", "p90_speed", "duration_s", "rise_time_s", "stop_time_s",
    "max_energy_db", "post_stillness", "approach_fraction", "peak_accel", "speed_std",
]


def median3(x: np.ndarray) -> np.ndarray:
    """Median of each sample with its two neighbors.

    Edges are left unchanged so the operation is well defined for any length.
    """
    y = np.array(x, dtype=float, copy=True)
    if len(x) >= 3:
        stacked = np.vstack([x[:-2], x[1:-1], x[2:]])
        y[1:-1] = np.median(stacked, axis=0)
    return y


def percentile_linear(x: np.ndarray, p: float) -> float:
    """Same definition as numpy's default ('linear') percentile."""
    s = np.sort(np.asarray(x, dtype=float))
    if len(s) == 0:
        return 0.0
    pos = (p / 100.0) * (len(s) - 1)
    lo = int(np.floor(pos))
    hi = min(lo + 1, len(s) - 1)
    return float(s[lo] + (s[hi] - s[lo]) * (pos - lo))


def event_features(ms: MotionSeries, span: EventSpan, cfg: Config) -> np.ndarray:
    ev = cfg["events"]
    rate = ms.hop_rate
    n = len(ms)
    post = int(round(ev["post_s"] * rate))
    s, e = span.start, min(span.end, n)
    speed = median3(np.maximum(ms.v_pos, ms.v_neg))
    seg = speed[s:e]

    peak = float(seg.max()) if len(seg) else 0.0
    p90 = percentile_linear(seg, 90.0)
    duration = (e - s) / rate

    rise_idx = s + int(np.argmax(seg >= 0.8 * peak)) if peak > 0 else s
    rise = (rise_idx - s) / rate

    above = np.nonzero(seg >= 0.8 * peak)[0] if peak > 0 else np.array([0])
    last_hi = s + int(above[-1])
    limit = min(e + post, n)
    j = last_hi + 1
    while j < limit and speed[j] >= 0.3 * peak:
        j += 1
    stop = (j - last_hi) / rate

    max_e = float(ms.energy_db[s:e].max()) if e > s else 0.0

    post_lo, post_hi = e, min(e + post, n)
    if post_hi > post_lo:
        still = float(np.mean(ms.energy_db[post_lo:post_hi] < ev["still_db"]))
    else:
        still = 0.0

    app = float(ms.e_approach[s:e].sum())
    rec = float(ms.e_recede[s:e].sum())
    approach = app / (app + rec) if app + rec > 0 else 0.5

    accel = 0.0
    for i in range(s, e):
        a, b = max(i - 2, 0), min(i + 2, n - 1)
        if b > a:
            accel = max(accel, (speed[b] - speed[a]) * rate / (b - a))

    std = float(np.std(seg)) if len(seg) else 0.0
    return np.array([peak, p90, duration, rise, stop, max_e, still, approach, accel, std])
