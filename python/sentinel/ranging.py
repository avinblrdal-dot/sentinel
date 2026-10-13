"""Range profiles from the chirp channel.

Because the transmit frame repeats exactly every n samples, any n consecutive
received samples contain one full period of every echo, and *circular*
cross-correlation against the chirp gives the round-trip delay of each echo
modulo n. We do not need to know where the frame boundaries are.

We compute an analytic (complex) correlation in one FFT pass, keeping only
positive frequencies, so the inverse FFT is complex and each lag bin has a
phase. reference_spectrum() explains the weighting. For an echo with
round-trip delay tau, the phase at a fixed lag is -2*pi*f_c*tau plus a slowly
varying envelope term, so a change in one-way range dr shows up as

    dphi = -4*pi*f_c*dr / c     (about 2*pi per 9 mm at f_c = 19 kHz)

which is what makes millimeter breathing visible.
"""

from __future__ import annotations

import numpy as np

from .config import Config, Derived
from .waveform import tx_frame


def reference_spectrum(cfg: Config, d: Derived) -> np.ndarray:
    """Weighted, whitened, analytic correlation filter.

    A plain matched filter conj(S) has a nearly rectangular passband, so its
    lag response has sinc sidelobes (-13 dB, slow decay). The direct
    speaker-to-mic path is 20-40 dB stronger than any echo, so those
    sidelobes would bury everything within a meter. We instead divide out the
    chirp's own spectrum and apply a Hann weight across the band:

        H(k) = conj(S(k)) / (|S(k)|^2 + eps) * W(k)

    so the lag response is the inverse FFT of W: Hann sidelobes, -31 dB and
    falling 18 dB/octave, at the cost of about 1.6x wider mainlobe. W is
    symmetric about the band center, so phase still maps to range through
    f_c (see module docstring).
    """
    _, chirp = tx_frame(cfg, d)
    s = np.fft.fft(chirp)
    f = np.arange(d.n) * d.fs / d.n
    f0, f1 = cfg["chirp"]["f_start_hz"], cfg["chirp"]["f_stop_hz"]
    band = (f >= f0) & (f <= f1) & (np.arange(d.n) < d.n // 2)
    w = np.zeros(d.n)
    u = (f[band] - f0) / (f1 - f0)
    w[band] = 0.5 * (1.0 - np.cos(2.0 * np.pi * u))
    power = np.abs(s) ** 2
    eps = 1e-3 * power[band].max()
    # Factor 2 makes this the analytic signal (positive frequencies only).
    return 2.0 * np.conj(s) / (power + eps) * w


class RangeProcessor:
    def __init__(self, cfg: Config, d: Derived):
        self.d = d
        self._ref = reference_spectrum(cfg, d)

    def profile(self, frame: np.ndarray) -> np.ndarray:
        """Complex range profile of one n-sample frame (all n lags)."""
        return np.fft.ifft(np.fft.fft(frame, self.d.n) * self._ref)

    def profiles(self, rx: np.ndarray) -> np.ndarray:
        """Profiles for consecutive non-overlapping frames, shape (frames, n)."""
        n = self.d.n
        count = len(rx) // n
        frames = rx[: count * n].reshape(count, n)
        return np.fft.ifft(np.fft.fft(frames, axis=1) * self._ref, axis=1)


def find_direct_path(profiles: np.ndarray) -> int:
    """Lag of the strongest static return, which is the speaker-to-mic path.

    Averaging over frames first suppresses anything that moves.
    """
    return int(np.argmax(np.abs(profiles.mean(axis=0))))


def align(profiles: np.ndarray, direct_lag: int) -> np.ndarray:
    """Rotate lags so the direct path sits at lag 0."""
    return np.roll(profiles, -direct_lag, axis=-1)


def lag_to_range(lag, d: Derived):
    return np.asarray(lag) * d.meters_per_lag


def range_to_lag(r_m: float, d: Derived) -> float:
    return r_m / d.meters_per_lag


def phase_to_meters(dphi, d: Derived, c: float):
    return -np.asarray(dphi) * c / (4.0 * np.pi * d.center_hz)
