"""Motion from the Doppler shift of the continuous tone.

A reflector moving at radial speed v shifts the 21 kHz tone by
f_d = 2 v f_tone / c, about 122 Hz per m/s. We take a short-time FFT every
`hop` samples and keep only the bins within +/-K of the tone.

Why static clutter stays out of the way: the tone is snapped to an exact DFT
bin of an n-sample window, so a *stationary* reflection is a sinusoid with an
integer number of cycles in every window. With a periodic Hann window its
energy lands in exactly three bins (the tone bin and one on each side) no
matter where the window starts. Those three bins are notched out. Everything
left is motion, plus a slowly varying noise floor that we track per bin.

DopplerProcessor is a per-hop recurrence so the streaming web pipeline and
this offline version produce identical numbers given identical input.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .config import Config, Derived


def periodic_hann(n: int) -> np.ndarray:
    return 0.5 * (1.0 - np.cos(2.0 * np.pi * np.arange(n) / n))


@dataclass
class HopMotion:
    valid: bool
    energy_db: float       # total excess power over the floor, in dB re floor
    v_pos: float           # power-median approaching speed (m/s), >= 0
    v_neg: float           # power-median receding speed (m/s), >= 0
    e_approach: float      # excess power in approaching bins (floor units)
    e_recede: float


NO_MOTION_DB = -60.0


class DopplerProcessor:
    def __init__(self, cfg: Config, d: Derived):
        dop = cfg["doppler"]
        self.d = d
        self.k = d.doppler_half_bins
        self.m = np.arange(-self.k, self.k + 1)
        self.bins = d.tone_bin + self.m
        self.keep = np.abs(self.m) > int(dop["notch_bins"])
        self.window = periodic_hann(d.n)
        # Each phase's floor updates once every n/hop hops.
        self.alpha = 1.0 - np.exp(-(d.n // d.hop) / (dop["floor_tau_s"] * d.hop_rate))
        self.init_hops = max(1, int(round(dop["floor_init_s"] * d.hop_rate)))
        self.detect_lin = 10.0 ** (dop["detect_db"] / 10.0)
        self.notch = int(dop["notch_bins"])
        self.dv = d.meters_per_sec_per_bin
        # The transmit signal repeats every n samples, so the static
        # background repeats every n/hop hops: a window that straddles the
        # chirp's loop seam sees slightly more energy near the tone than one
        # that does not. One floor per hop phase models that exactly; a
        # single floor averages the phases and the seam phases false-trigger.
        self.phases = max(1, d.n // d.hop)
        self.hop_index = 0
        self.floors: np.ndarray | None = None  # (phases, bins)
        self._init: list[list[np.ndarray]] = [[] for _ in range(self.phases)]

    def band_power(self, segment: np.ndarray) -> np.ndarray:
        spec = np.fft.fft(segment * self.window)
        return np.abs(spec[self.bins]) ** 2

    def batch_band_power(self, rx: np.ndarray) -> np.ndarray:
        """Band power for every hop of a recording, shape (hops, 2K+1).

        Hop h covers samples [h*hop, h*hop + n).
        """
        n, hop = self.d.n, self.d.hop
        count = (len(rx) - n) // hop + 1
        if count <= 0:
            return np.zeros((0, len(self.bins)))
        idx = np.arange(n)[None, :] + hop * np.arange(count)[:, None]
        spec = np.fft.fft(rx[idx] * self.window[None, :], axis=1)
        return np.abs(spec[:, self.bins]) ** 2

    def _median_speed(self, excess: np.ndarray, side: np.ndarray) -> float:
        """Speed below which half of this side's motion power lies.

        Reporting the outermost bin that clears the threshold reads 1.5-2
        bins high, because a strong echo's window mainlobe spills into its
        neighbors. The power median is unbiased for a single reflector (mean
        error about 0.07 m/s, a third of a bin, in tests/test_doppler.py) and
        for a body it tracks the torso, which carries most of the echo.
        Bins are walked from the notch outward.
        """
        e = excess[side]
        mags = np.abs(self.m[side])
        order = np.argsort(mags)
        e, mags = e[order], mags[order]
        total = float(e.sum())
        if total <= 0:
            return 0.0
        i = int(np.searchsorted(np.cumsum(e), 0.5 * total))
        return float(mags[min(i, len(mags) - 1)] * self.dv)

    def update(self, power: np.ndarray) -> HopMotion:
        phase = self.hop_index % self.phases
        self.hop_index += 1
        if self.floors is None:
            self._init[phase].append(power)
            if min(len(b) for b in self._init) * self.phases >= self.init_hops:
                self.floors = np.vstack([np.median(np.vstack(b), axis=0) for b in self._init]) + 1e-30
                self._init = [[] for _ in range(self.phases)]
            return HopMotion(False, NO_MOTION_DB, 0.0, 0.0, 0.0, 0.0)

        floor = self.floors[phase]
        # Count excess power only in bins that clear the detection threshold.
        # Noise power in a bin is exponentially distributed, so summing
        # max(P - F, 0) over all bins has a positive bias (about e^-1 floor
        # units per bin) and its tail would trigger events in an empty room.
        # Above an 8 dB threshold a noise bin fires with probability
        # e^-6.3 ~ 0.2%, a constant-false-alarm-rate style detector.
        detected = power > floor * self.detect_lin
        excess = np.where(detected, (power - floor) / floor, 0.0)

        rate = np.where(detected, self.alpha * 0.1, self.alpha)
        self.floors[phase] = np.maximum(floor + rate * (power - floor), 1e-30)

        keep = self.keep
        total = float(excess[keep].sum())
        ref = float(keep.sum())
        energy_db = 10.0 * np.log10(total / ref) if total > 0 else NO_MOTION_DB
        energy_db = max(energy_db, NO_MOTION_DB)

        v_pos = self._median_speed(excess, self.m > self.notch)
        v_neg = self._median_speed(excess, self.m < -self.notch)

        pos = self.m > self.notch
        neg = self.m < -self.notch
        return HopMotion(True, float(energy_db), float(v_pos), float(v_neg),
                         float(excess[pos].sum()), float(excess[neg].sum()))


@dataclass
class MotionSeries:
    """Per-hop motion arrays for a whole recording."""

    valid: np.ndarray
    energy_db: np.ndarray
    v_pos: np.ndarray
    v_neg: np.ndarray
    e_approach: np.ndarray
    e_recede: np.ndarray
    hop_rate: float

    def __len__(self) -> int:
        return len(self.energy_db)


def motion_series(rx: np.ndarray, cfg: Config, d: Derived) -> MotionSeries:
    proc = DopplerProcessor(cfg, d)
    rows = [proc.update(p) for p in proc.batch_band_power(rx)]
    def col(name, dtype=float):
        return np.array([getattr(r, name) for r in rows], dtype=dtype)
    return MotionSeries(col("valid", bool), col("energy_db"), col("v_pos"), col("v_neg"),
                        col("e_approach"), col("e_recede"), d.hop_rate)
