"""Breathing from the phase of one range bin.

Pipeline, for a window of complex samples z(t) at every candidate lag:

1. Score each lag by how much of its variation sits in the breathing band.
   The person is the lag with the highest score.
2. At that lag, z(t) = S + A*exp(j*phi(t)): a static reflection S (furniture,
   the still parts of the body) plus the moving chest. That traces an arc of a
   circle centered at S, so we fit the circle and take the angle around the
   *fitted center*, not around the origin. Using the raw angle instead would
   make the displacement estimate nonlinear and wrong.
3. Convert phase to meters, estimate the rate from the spectrum, and track a
   moving RMS amplitude to detect breathing pauses.

Every function here has a twin in web/src/dsp/respiration.ts, and
web/test/parity.test.ts checks they agree on fixtures produced by this module.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .config import Config, Derived


def band_bins(t: int, frame_rate: float, min_bpm: float, max_bpm: float) -> np.ndarray:
    """DFT bin indices (both signs) whose |frequency| is in the breathing band."""
    k = np.arange(t)
    freqs = np.abs(np.where(k <= t // 2, k, k - t)) * frame_rate / t
    return k[(freqs >= min_bpm / 60.0) & (freqs <= max_bpm / 60.0)]


def band_energy(z: np.ndarray, frame_rate: float, min_bpm: float, max_bpm: float):
    """Per column of z (T, B): (energy in the breathing band, total non-DC energy).

    The window is T = window_s * frame_rate frames (562 at 48 kHz), not a
    power of two, and only ~30 of its T frequencies matter. So we evaluate
    the DFT directly at the band bins and get the total from Parseval's
    theorem. The TypeScript port does the identical sums.
    """
    t = z.shape[0]
    zc = (z - z.mean(axis=0, keepdims=True)) * periodic_hann(t)[:, None]
    ks = band_bins(t, frame_rate, min_bpm, max_bpm)
    basis = np.exp(-2j * np.pi * np.outer(ks, np.arange(t)) / t)  # (bins, T)
    in_band = (np.abs(basis @ zc) ** 2).sum(axis=0)
    dc = np.abs(zc.sum(axis=0)) ** 2
    total = t * (np.abs(zc) ** 2).sum(axis=0) - dc
    return in_band, total + 1e-30


def band_scores(z: np.ndarray, frame_rate: float, min_bpm: float, max_bpm: float) -> np.ndarray:
    """Rank lags by breathing-like variation.

    Band energy times band fraction: an empty bin whose noise happens to fall
    in band has a low fraction, a strong mover outside the band (a fan) has a
    low fraction, and a breathing chest is high on both. The product ranks
    bins the same way regardless of the device's absolute gain.
    """
    in_band, total = band_energy(z, frame_rate, min_bpm, max_bpm)
    return in_band * (in_band / total)


def presence_db(in_band: np.ndarray, j: int) -> float:
    """How far the chosen lag's breathing energy stands above a typical lag.

    The median over all candidate lags is the room's noise level, so this is
    a gain-independent SNR. An empty room scores a few dB; a sleeper tens.
    """
    med = float(np.median(in_band))
    return 10.0 * np.log10(in_band[j] / med) if med > 0 else 0.0


def periodic_hann(n: int) -> np.ndarray:
    return 0.5 * (1.0 - np.cos(2.0 * np.pi * np.arange(n) / n))


@dataclass
class CircleFit:
    center: complex
    radius: float
    arc_rad: float
    ok: bool


def circle_fit(z: np.ndarray) -> CircleFit:
    """Algebraic (Kasa) least-squares circle fit in the complex plane.

    Solves x^2 + y^2 + D x + E y + F = 0 for D, E, F. It is closed form, so the
    TypeScript port can reproduce it exactly. Falls back (ok=False) when the
    arc is too short to define a circle, in which case callers should use
    pca_projection.
    """
    x = z.real - z.real.mean()
    y = z.imag - z.imag.mean()
    scale = np.sqrt(np.mean(x * x + y * y)) + 1e-30
    x, y = x / scale, y / scale
    a = np.column_stack([x, y, np.ones_like(x)])
    b = -(x * x + y * y)
    ata = a.T @ a
    if np.linalg.cond(ata) > 1e10:
        return CircleFit(complex(z.mean()), 0.0, 0.0, False)
    dd, ee, ff = np.linalg.solve(ata, a.T @ b)
    cx, cy = -dd / 2.0, -ee / 2.0
    r2 = cx * cx + cy * cy - ff
    if r2 <= 0:
        return CircleFit(complex(z.mean()), 0.0, 0.0, False)
    radius = float(np.sqrt(r2))
    # Validity, in normalized units:
    # 1. The points must lie on a ring. For an isotropic noise blob the
    #    radial spread is about half the radius; for a real arc it is noise.
    radial = np.hypot(x - cx, y - cy) - radius
    ring_ok = np.sqrt(np.mean(radial**2)) < 0.2 * radius
    # 2. The circle must beat a straight line. On a tiny arc both fit equally
    #    well and the center is meaningless, so use the linear fallback.
    line_res = float(np.linalg.eigvalsh(np.cov(np.vstack([x, y])))[0])
    circle_res = float(np.mean(radial**2))
    curved = circle_res < 0.5 * line_res
    center = complex(cx * scale + z.real.mean(), cy * scale + z.imag.mean())
    ang = np.unwrap(np.angle(z - center))
    arc = float(ang.max() - ang.min())
    ok = bool(ring_ok and curved and radius < 50.0)
    return CircleFit(center, radius * scale, arc, ok)


def pca_projection(z: np.ndarray) -> np.ndarray:
    """Project onto the principal axis. Linear-small-motion fallback, unscaled."""
    p = np.column_stack([z.real - z.real.mean(), z.imag - z.imag.mean()])
    cov = p.T @ p
    w, v = np.linalg.eigh(cov)
    axis = v[:, int(np.argmax(w))]
    if axis[0] < 0:  # deterministic sign so Python and TS agree
        axis = -axis
    return p @ axis


def displacement(z: np.ndarray, d: Derived, c: float) -> tuple[np.ndarray, bool]:
    """Chest displacement in meters (mean removed). Second value: calibrated?"""
    fit = circle_fit(z)
    if fit.ok:
        phi = np.unwrap(np.angle(z - fit.center))
        disp = -phi * c / (4.0 * np.pi * d.center_hz)
        return disp - disp.mean(), True
    return pca_projection(z), False


def detrend(x: np.ndarray) -> np.ndarray:
    n = len(x)
    t = np.arange(n) - (n - 1) / 2.0
    denom = float(np.dot(t, t)) or 1.0
    slope = float(np.dot(t, x)) / denom
    return x - x.mean() - slope * t


def estimate_rate(
    disp: np.ndarray, frame_rate: float, min_bpm: float, max_bpm: float,
    nfft: int, halfwidth_hz: float,
) -> tuple[float, float]:
    """Breathing rate (breaths/min) and a 0..1 confidence from one window."""
    x = detrend(disp)
    w = periodic_hann(len(x))
    spec = np.abs(np.fft.fft(x * w, nfft)) ** 2
    df = frame_rate / nfft
    k_lo = int(np.ceil(min_bpm / 60.0 / df))
    k_hi = int(np.floor(max_bpm / 60.0 / df))
    band = spec[k_lo : k_hi + 1]
    # Normalize by everything from just above DC to the top of the band, so
    # slow drift below the band (a sleeper shifting, a random walk from a bad
    # fit) counts against confidence instead of posing as a 6 bpm peak.
    total = float(spec[1 : k_hi + 1].sum())
    if total <= 0 or band.sum() <= 0:
        return 0.0, 0.0
    i = int(np.argmax(band))
    k = k_lo + i
    delta = 0.0
    if 0 < i < len(band) - 1:
        y0, y1, y2 = spec[k - 1], spec[k], spec[k + 1]
        den = y0 - 2.0 * y1 + y2
        if den != 0:
            delta = 0.5 * (y0 - y2) / den
    hw = int(round(halfwidth_hz / df))
    lo, hi = max(k - hw, k_lo), min(k + hw, k_hi)
    conf = float(spec[lo : hi + 1].sum()) / total
    return float((k + delta) * df * 60.0), conf


def moving_rms(x: np.ndarray, win: int) -> np.ndarray:
    """Causal RMS of the locally de-meaned signal over the last `win` samples.

    Uses running sums so it is O(n) and easy to reproduce in a streaming port.
    Samples before index win-1 use the shorter available history.
    """
    x = np.asarray(x, dtype=float)
    c1 = np.concatenate([[0.0], np.cumsum(x)])
    c2 = np.concatenate([[0.0], np.cumsum(x * x)])
    idx = np.arange(1, len(x) + 1)
    start = np.maximum(idx - win, 0)
    cnt = idx - start
    m1 = (c1[idx] - c1[start]) / cnt
    m2 = (c2[idx] - c2[start]) / cnt
    return np.sqrt(np.maximum(m2 - m1 * m1, 0.0))


@dataclass
class PauseEvent:
    start_s: float
    end_s: float

    @property
    def duration_s(self) -> float:
        return self.end_s - self.start_s


@dataclass
class PauseDetector:
    """Streaming breathing-pause detector over amplitude samples.

    A pause starts when amplitude drops below pause_ratio * baseline and
    becomes an event once it lasts pause_min_s. It ends when amplitude
    recovers above recover_ratio * baseline (hysteresis avoids flicker).
    The baseline is the median amplitude over the last baseline_s of
    non-pause samples, and nothing is reported until warmup_s of breathing
    has been seen.

    Sleep medicine defines an apnea as a >=90% airflow drop for >=10 s and
    scores it with sensors we do not have (airflow, oxygen). We report
    "breathing pauses", not apneas, and do not compute an AHI.
    """

    rate_hz: float
    pause_ratio: float
    recover_ratio: float
    pause_min_s: float
    baseline_s: float
    warmup_s: float
    amp_window_s: float
    history: list[float] = field(default_factory=list)
    t: float = 0.0
    below_since: float | None = None
    in_event: bool = False
    events: list[PauseEvent] = field(default_factory=list)

    @classmethod
    def from_config(cls, cfg: Config, rate_hz: float) -> "PauseDetector":
        r = cfg["respiration"]
        return cls(rate_hz, r["pause_ratio"], r["recover_ratio"], r["pause_min_s"],
                   r["baseline_s"], r["warmup_s"], r["amp_window_s"])

    @property
    def onset_lag_s(self) -> float:
        """How late a moving RMS over W seconds crosses pause_ratio.

        If breathing stops at t0, the window still holds a fraction f of
        breathing at t0 + W(1 - f), and its RMS is about sqrt(f) * baseline.
        It crosses pause_ratio when f = pause_ratio^2.
        """
        return self.amp_window_s * (1.0 - self.pause_ratio**2)

    @property
    def offset_lag_s(self) -> float:
        """How late the RMS recovers above recover_ratio after breathing resumes."""
        return self.amp_window_s * self.recover_ratio**2

    def baseline(self) -> float | None:
        need = int(self.warmup_s * self.rate_hz)
        if len(self.history) < need:
            return None
        keep = int(self.baseline_s * self.rate_hz)
        return float(np.median(self.history[-keep:]))

    def update(self, amp: float, valid: bool = True, t: float | None = None) -> PauseEvent | None:
        """Feed one amplitude sample. Returns a completed event, if any.

        `valid` should mean "the person is still there and not moving" --
        never "the breathing rate is confident". A pause flattens the signal
        and drags rate confidence down, so gating on confidence would throw
        away exactly the events we are looking for. Movement during a pause
        ends it (sleep apneas commonly end with an arousal and a movement)
        rather than discarding it. `t` is the caller's clock in seconds; if
        omitted the detector counts updates.
        """
        dt = 1.0 / self.rate_hz
        self.t = self.t + dt if t is None else float(t)
        base = self.baseline()
        done = None
        if base is None or base <= 0:
            if valid:
                self.history.append(amp)
            self.below_since = None
            self.in_event = False
            return None
        if not valid:
            if self.in_event:
                done = PauseEvent(self.below_since, self.t - dt)
                self.events.append(done)
            self.below_since = None
            self.in_event = False
            return done
        if self.below_since is None:
            if amp < self.pause_ratio * base:
                # Back-date to when breathing actually stopped.
                self.below_since = self.t - dt - self.onset_lag_s
            else:
                self.history.append(amp)
        else:
            if amp > self.recover_ratio * base:
                if self.in_event:
                    done = PauseEvent(self.below_since, self.t - dt - self.offset_lag_s)
                    self.events.append(done)
                self.below_since = None
                self.in_event = False
                self.history.append(amp)
            elif self.t - self.below_since >= self.pause_min_s:
                self.in_event = True
        return done


@dataclass
class RespirationResult:
    lag: int
    range_m: float
    displacement_m: np.ndarray
    calibrated: bool
    bpm: float
    confidence: float
    presence_db: float
    scores: np.ndarray

    def detected(self, cfg: Config) -> bool:
        r = cfg["respiration"]
        return self.presence_db >= r["min_presence_db"] and self.confidence >= r["min_confidence"]


def analyze_window(
    aligned: np.ndarray, cfg: Config, d: Derived,
) -> RespirationResult:
    """Offline analysis of one window of aligned profiles, shape (T, n)."""
    r = cfg["respiration"]
    lags = d.lags
    z = aligned[:, lags]
    in_band, total = band_energy(z, d.frame_rate, r["min_bpm"], r["max_bpm"])
    scores = in_band * (in_band / total)
    j = int(np.argmax(scores))
    disp, calibrated = displacement(z[:, j], d, cfg.c)
    bpm, conf = estimate_rate(disp, d.frame_rate, r["min_bpm"], r["max_bpm"],
                              r["rate_nfft"], r["peak_halfwidth_hz"])
    return RespirationResult(int(lags[j]), float(lags[j] * d.meters_per_lag), disp,
                             calibrated, bpm, conf, presence_db(in_band, j), scores)
