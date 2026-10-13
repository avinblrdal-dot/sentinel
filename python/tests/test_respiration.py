import numpy as np
import pytest

from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.respiration import (
    PauseDetector, analyze_window, circle_fit, displacement, estimate_rate, moving_rms,
    pca_projection,
)
from sentinel.simulate import Scatterer, breathing_point, simulate, static_point

PHONE = np.array([0.0, 0.0, 0.9])


def test_circle_fit_finds_offset_center(rng):
    s = 3.0 - 2.0j
    phi = np.linspace(0, 1.4, 400)
    z = s + 0.5 * np.exp(1j * phi) + 0.002 * (rng.standard_normal(400) + 1j * rng.standard_normal(400))
    fit = circle_fit(z)
    assert fit.ok
    assert abs(fit.center - s) < 0.02
    assert abs(fit.radius - 0.5) < 0.02


def test_circle_fit_rejects_tiny_arcs(rng):
    phi = np.linspace(0, 0.02, 200)
    z = 1 + 0.5 * np.exp(1j * phi) + 1e-4 * rng.standard_normal(200)
    assert not circle_fit(z).ok


def test_pca_sign_is_deterministic(rng):
    z = (rng.standard_normal(100) * (1 + 0.1j))
    p1, p2 = pca_projection(z), pca_projection(z.copy())
    np.testing.assert_allclose(p1, p2)


def test_rate_of_clean_sinusoid():
    fr = 23.4375
    t = np.arange(int(24 * fr)) / fr
    for bpm in (8.0, 14.0, 22.0, 35.0):
        x = 0.004 * np.sin(2 * np.pi * bpm / 60 * t)
        est, conf = estimate_rate(x, fr, 6, 40, 4096, 0.05)
        assert abs(est - bpm) < 0.3
        assert conf > 0.8


def test_moving_rms_matches_brute_force(rng):
    x = rng.standard_normal(300)
    w = 37
    got = moving_rms(x, w)
    for i in [0, 5, 36, 37, 150, 299]:
        seg = x[max(0, i - w + 1): i + 1]
        assert got[i] == pytest.approx(seg.std(), abs=1e-9)


def _breathing_recording(cfg, d, duration, bpm, amp, holds=None, dist=1.3, seed=3):
    chest = (dist, 0.2, 0.9)
    scat = [Scatterer(breathing_point(chest, PHONE, bpm, amp, holds), 0.04)]
    r = np.random.default_rng(seed)
    for _ in range(4):
        scat.append(Scatterer(static_point(r.uniform([0.5, -1.5, 0.2], [3, 1.5, 2])), r.uniform(0.03, 0.15)))
    return simulate(cfg, d, duration, scat, phone=PHONE, latency_samples=2222.0,
                    noise_std=2e-4, seed=seed)


@pytest.fixture(scope="module")
def breathing(cfg, d):
    rx = _breathing_recording(cfg, d, 40.0, 14.0, 0.005)
    rp = RangeProcessor(cfg, d)
    prof = rp.profiles(rx)
    return align(prof, find_direct_path(prof))


def test_end_to_end_breathing_rate_and_range(cfg, d, breathing):
    res = analyze_window(breathing, cfg, d)
    expected_range = np.linalg.norm(np.array([1.3, 0.2, 0.9]) - PHONE)
    assert abs(res.bpm - 14.0) < 0.7
    assert abs(res.range_m - expected_range) < 0.15
    assert res.calibrated
    assert res.confidence > 0.5
    assert res.detected(cfg)
    # Peak-to-peak displacement should match the simulated 5 mm chest motion.
    assert 0.0035 < np.ptp(res.displacement_m) < 0.0065


def test_breath_hold_is_detected(cfg, d):
    hold = (45.0, 60.0)
    rx = _breathing_recording(cfg, d, 75.0, 13.0, 0.005, holds=[hold], seed=8)
    rp = RangeProcessor(cfg, d)
    prof = rp.profiles(rx)
    a = align(prof, find_direct_path(prof))
    res = analyze_window(a, cfg, d)
    disp, _ = displacement(a[:, res.lag], d, cfg.c)
    r = cfg["respiration"]
    amp = moving_rms(disp, int(r["amp_window_s"] * d.frame_rate))
    step = int(round(d.frame_rate * r["update_s"]))
    det = PauseDetector.from_config(cfg, 1.0 / r["update_s"])
    events = [e for i in range(step - 1, len(amp), step) if (e := det.update(float(amp[i])))]
    assert len(events) == 1
    ev = events[0]
    assert abs(ev.start_s - hold[0]) < 3.0
    assert abs(ev.end_s - hold[1]) < 3.0


def test_empty_room_has_low_confidence(cfg, d):
    r = np.random.default_rng(5)
    scat = [Scatterer(static_point(r.uniform([0.5, -1.5, 0.2], [3, 1.5, 2])), 0.1) for _ in range(5)]
    rx = simulate(cfg, d, 30.0, scat, phone=PHONE, latency_samples=100.0, noise_std=2e-4, seed=5)
    rp = RangeProcessor(cfg, d)
    prof = rp.profiles(rx)
    res = analyze_window(align(prof, find_direct_path(prof)), cfg, d)
    assert res.presence_db < cfg["respiration"]["min_presence_db"]
    assert not res.detected(cfg)


def test_motion_ends_a_pause_instead_of_discarding_it(cfg):
    det = PauseDetector.from_config(cfg, 1.0)
    for _ in range(60):
        det.update(1.0)
    for _ in range(14):
        det.update(0.01)
    done = det.update(0.01, valid=False)  # the sleeper gasps and rolls over
    assert done is not None
    assert 12 < done.duration_s < 20


def test_confidence_does_not_gate_pauses(cfg):
    """Regression: the detector must not need rate confidence to finish a pause."""
    det = PauseDetector.from_config(cfg, 1.0)
    events = [det.update(v) for v in [1.0] * 60 + [0.01] * 15 + [1.0] * 5]
    assert sum(e is not None for e in events) == 1
