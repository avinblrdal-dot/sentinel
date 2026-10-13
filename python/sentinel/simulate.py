"""Physics simulator for the sonar channel.

Each scatterer has a position over time p(t) and a reflectivity sigma. The
microphone receives

    rx(t) = g_d * tx(t - L) + sum_k  sigma_k / r_k(t)^2 * tx(t - 2 r_k(t) / c - L) + noise

where r_k is the distance from the phone to scatterer k and L is an unknown
playback-to-capture latency. Amplitude falls as 1/r^2 (the two-way spreading of
the radar equation). Because tx_continuous is analytic, the time-varying delay
produces correct Doppler and phase behavior with no interpolation error.

This exists to *test the math* against ground truth. It does not model speaker
frequency response, multipath, or a real body, so a model trained only on
simulated data must not be presented as validated. Real recordings train the
real model.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np

from .config import Config, Derived
from .waveform import tx_continuous

Trajectory = Callable[[np.ndarray], np.ndarray]  # t (n,) -> positions (n, 3)


@dataclass
class Scatterer:
    trajectory: Trajectory
    sigma: float


def static_point(pos) -> Trajectory:
    p = np.asarray(pos, dtype=float)
    return lambda t: np.broadcast_to(p, (len(t), 3))


def breathing_point(
    pos,
    phone,
    rate_bpm: float,
    amplitude_m: float,
    holds: list[tuple[float, float]] | None = None,
    phase: float = 0.0,
) -> Trajectory:
    """Chest surface moving along the line of sight; zero motion during holds."""
    p = np.asarray(pos, dtype=float)
    u = p - np.asarray(phone, dtype=float)
    u /= np.linalg.norm(u)
    f = rate_bpm / 60.0

    def traj(t: np.ndarray) -> np.ndarray:
        disp = 0.5 * amplitude_m * (1.0 - np.cos(2.0 * np.pi * f * t + phase))
        for a, b in holds or []:
            inside = (t >= a) & (t < b)
            # Freeze at the value reached when the hold starts (breath held in).
            frozen = 0.5 * amplitude_m * (1.0 - np.cos(2.0 * np.pi * f * a + phase))
            disp = np.where(inside, frozen, disp)
        return p + disp[:, None] * u

    return traj


def simulate(
    cfg: Config,
    d: Derived,
    duration_s: float,
    scatterers: list[Scatterer],
    phone=(0.0, 0.0, 1.0),
    direct_gain: float = 1.0,
    latency_samples: float = 0.0,
    noise_std: float = 1e-4,
    seed: int = 0,
) -> np.ndarray:
    n = int(round(duration_s * d.fs))
    t = np.arange(n) / d.fs - latency_samples / d.fs
    rx = direct_gain * tx_continuous(t, cfg, d)
    phone = np.asarray(phone, dtype=float)
    for s in scatterers:
        pos = s.trajectory(t + latency_samples / d.fs)
        r = np.linalg.norm(pos - phone, axis=1)
        rx += (s.sigma / (r * r)) * tx_continuous(t - 2.0 * r / cfg.c, cfg, d)
    rng = np.random.default_rng(seed)
    rx += noise_std * rng.standard_normal(n)
    return rx.astype(np.float64)
