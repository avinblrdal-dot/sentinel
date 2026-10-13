import numpy as np

from sentinel.doppler import DopplerProcessor, motion_series
from sentinel.events import segment
from sentinel.simulate import Scatterer, simulate, static_point

PHONE = np.array([0.0, 0.0, 1.0])


def _radial_mover(start_r, speed, t_on, t_off):
    """Point on the x axis moving at constant radial speed between t_on and t_off.

    speed > 0 means moving away from the phone.
    """
    def traj(t):
        tau = np.clip(t, t_on, t_off) - t_on
        r = start_r + speed * tau
        return np.column_stack([r, 0 * r, 0 * r + 1.0])
    return traj


def _clutter(seed):
    r = np.random.default_rng(seed)
    return [Scatterer(static_point(r.uniform([0.5, -1.5, 0.2], [3, 1.5, 2])), r.uniform(0.05, 0.3))
            for _ in range(5)]


def test_static_scene_produces_no_events(cfg, d):
    rx = simulate(cfg, d, 6.0, _clutter(0), phone=PHONE, latency_samples=900.0, noise_std=3e-4)
    ms = motion_series(rx, cfg, d)
    assert ms.valid[-1]
    assert ms.energy_db[ms.valid].max() < cfg["events"]["on_db"]
    assert segment(ms.energy_db, cfg, d.hop_rate) == []


def test_speed_and_direction(cfg, d):
    for speed in (-1.5, 1.0, 2.2):
        start = 2.6 if speed < 0 else 0.8
        mover = Scatterer(_radial_mover(start, speed, 2.0, 2.7), 0.05)
        rx = simulate(cfg, d, 4.0, _clutter(1) + [mover], phone=PHONE, latency_samples=50.0)
        ms = motion_series(rx, cfg, d)
        approaching = speed < 0
        v = ms.v_pos if approaching else ms.v_neg
        other = ms.v_neg if approaching else ms.v_pos
        win = slice(int(2.1 * d.hop_rate), int(2.6 * d.hop_rate))
        est = np.median(v[win])
        # One Doppler bin is 0.19 m/s; the power median should be within a bin.
        assert abs(est - abs(speed)) < 0.2, (speed, est)
        assert np.median(other[win]) < 0.5
        spans = segment(ms.energy_db, cfg, d.hop_rate)
        assert len(spans) == 1
        s = spans[0]
        assert abs(s.start / d.hop_rate - 2.0) < 0.15
        assert abs(s.end / d.hop_rate - 2.7) < 0.2


def test_bin_exact_tone_confines_static_energy(cfg, d):
    """A stationary reflection must land only in the notched bins."""
    proc = DopplerProcessor(cfg, d)
    rx = simulate(cfg, d, 1.0, [Scatterer(static_point((1.2, 0, 1)), 0.5)], phone=PHONE,
                  latency_samples=333.3, noise_std=0.0)
    p = proc.batch_band_power(rx)[5]
    outside = p[proc.keep].sum() / p.sum()
    assert 10 * np.log10(outside + 1e-30) < -60
