import numpy as np

from sentinel.ranging import RangeProcessor, align, find_direct_path, phase_to_meters
from sentinel.simulate import Scatterer, simulate, static_point

PHONE = (0.0, 0.0, 1.0)


def _scene(cfg, d, r, latency, seed=0):
    tgt = Scatterer(static_point((r, 0.0, 1.0)), 0.05)
    return simulate(cfg, d, 1.0, [tgt], phone=PHONE, latency_samples=latency, seed=seed)


def test_lag_maps_to_meters_for_any_latency(cfg, d):
    """Subtracting an empty-room reference isolates the reflector's echo.

    A static echo weaker than the direct path's sidelobes cannot be separated
    from it without a reference; that is fine, because the system only ever
    looks for things that move. This test checks the lag->meters mapping,
    including fractional playback latency.
    """
    rp = RangeProcessor(cfg, d)
    for r, latency in [(0.8, 0.0), (1.5, 1234.5), (2.4, 4000.0)]:
        empty = rp.profiles(simulate(cfg, d, 0.5, [], phone=PHONE, latency_samples=latency, seed=1))
        full = rp.profiles(_scene(cfg, d, r, latency, seed=1)[: len(empty) * d.n])
        lag0 = find_direct_path(empty)
        diff = np.abs(align(full.mean(0) - empty.mean(0), lag0))
        lag = int(np.argmax(diff[: d.n // 2]))
        assert abs(lag * d.meters_per_lag - r) < 0.02, (r, lag * d.meters_per_lag)


def test_phase_converts_to_millimeters(cfg, d):
    """Moving the reflector 1 mm away must read as +1 mm."""
    rp = RangeProcessor(cfg, d)
    a0 = rp.profiles(_scene(cfg, d, 1.2, 777.0))
    a1 = rp.profiles(_scene(cfg, d, 1.201, 777.0))
    lag0 = find_direct_path(a0)
    p0, p1 = align(a0, lag0).mean(0), align(a1, lag0).mean(0)
    k = int(round(1.2 / d.meters_per_lag))
    dphi = np.angle(p1[k] / p0[k])
    assert abs(phase_to_meters(dphi, d, cfg.c) - 0.001) < 0.00005


def test_moving_reflector_is_found_next_to_strong_clutter(cfg, d):
    """What we actually rely on: a small moving echo, a huge static one."""
    from sentinel.simulate import breathing_point
    rp = RangeProcessor(cfg, d)
    chest = (1.1, 0.0, 1.0)
    scat = [Scatterer(breathing_point(chest, PHONE, 15, 0.004), 0.02),
            Scatterer(static_point((1.0, 0.3, 1.0)), 0.3)]
    rx = simulate(cfg, d, 12.0, scat, phone=PHONE, latency_samples=321.0)
    prof = rp.profiles(rx)
    a = align(prof, find_direct_path(prof))
    var = np.var(a[:, : d.n // 2], axis=0)
    lag = int(np.argmax(var))
    assert abs(lag * d.meters_per_lag - 1.1) < 0.05


def test_range_sidelobes_are_low(cfg, d):
    """Direct-path sidelobes: below -40 dB past 30 cm, below -55 dB past 50 cm.

    min_range_m is 0.25 m; inside that the direct path dominates by design.
    """
    rp = RangeProcessor(cfg, d)
    rx = simulate(cfg, d, 0.5, [], phone=PHONE, noise_std=0.0)
    mag = np.abs(rp.profiles(rx).mean(0))
    def worst_beyond(m):
        return 20 * np.log10(mag[int(m / d.meters_per_lag) : d.n // 2].max() / mag.max())
    assert worst_beyond(0.30) < -40
    assert worst_beyond(0.50) < -55
