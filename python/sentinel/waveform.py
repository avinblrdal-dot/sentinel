"""The transmitted signal.

One frame is `n` samples long and loops forever. It is the sum of

* a linear chirp sweeping f_start -> f_stop across the whole frame, shaped by a
  Tukey taper so the frequency jump at the loop seam does not splatter energy
  into the audible band, and
* a pure tone snapped to an exact DFT bin, so it is periodic in `n` samples and
  loops with no discontinuity at all.

`tx_continuous` evaluates the same waveform at arbitrary real times. The
simulator uses it to compute echoes with exact fractional delays instead of
interpolating sampled data.
"""

from __future__ import annotations

import numpy as np

from .config import Config, Derived


def tukey(u: np.ndarray, alpha: float) -> np.ndarray:
    """Continuous Tukey window on u in [0, 1)."""
    u = np.asarray(u, dtype=float)
    w = np.ones_like(u)
    if alpha <= 0:
        return w
    edge = alpha / 2.0
    lo = u < edge
    hi = u > 1.0 - edge
    w[lo] = 0.5 * (1.0 - np.cos(2.0 * np.pi * u[lo] / alpha))
    w[hi] = 0.5 * (1.0 - np.cos(2.0 * np.pi * (1.0 - u[hi]) / alpha))
    return w


def chirp_continuous(t: np.ndarray, cfg: Config, d: Derived) -> np.ndarray:
    ch = cfg["chirp"]
    period = d.n / d.fs
    tau = np.mod(t, period)
    f0, f1 = ch["f_start_hz"], ch["f_stop_hz"]
    phase = 2.0 * np.pi * (f0 * tau + (f1 - f0) * tau * tau / (2.0 * period))
    return ch["amplitude"] * tukey(tau / period, ch["taper_fraction"]) * np.cos(phase)


def tone_continuous(t: np.ndarray, cfg: Config, d: Derived) -> np.ndarray:
    return cfg["tone"]["amplitude"] * np.cos(2.0 * np.pi * d.tone_hz * t)


def tx_continuous(t: np.ndarray, cfg: Config, d: Derived) -> np.ndarray:
    t = np.asarray(t, dtype=float)
    return chirp_continuous(t, cfg, d) + tone_continuous(t, cfg, d)


def tx_frame(cfg: Config, d: Derived) -> tuple[np.ndarray, np.ndarray]:
    """Return (full transmit frame, chirp-only reference) sampled at fs."""
    t = np.arange(d.n) / d.fs
    chirp = chirp_continuous(t, cfg, d)
    return chirp + tone_continuous(t, cfg, d), chirp
