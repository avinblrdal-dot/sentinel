import numpy as np
import pytest

from sentinel.doppler import MotionSeries
from sentinel.events import EventSpan
from sentinel.features import (
    FEATURE_NAMES, SCENE_FLOOR_DB, event_features, median3, percentile_linear, scene_change_db,
    scene_windows,
)


def test_median3_matches_definition(rng):
    x = rng.standard_normal(50)
    y = median3(x)
    assert y[0] == x[0] and y[-1] == x[-1]
    for i in range(1, 49):
        assert y[i] == np.median(x[i - 1:i + 2])


def test_percentile_matches_numpy(rng):
    for n in (1, 2, 7, 100):
        x = rng.standard_normal(n)
        for p in (0, 10, 50, 90, 100):
            # numpy lerps from the nearer end for t >= 0.5; same value to rounding.
            assert percentile_linear(x, p) == pytest.approx(np.percentile(x, p), abs=1e-12)


def _series(speed, energy, rate=100.0):
    n = len(speed)
    return MotionSeries(np.ones(n, bool), np.asarray(energy, float), np.asarray(speed, float),
                        np.zeros(n), np.asarray(speed, float), np.zeros(n), rate)


def test_features_of_a_known_shape(cfg):
    rate = 100.0
    t = np.arange(800) / rate
    # Triangle up to 2 m/s over 0.5 s, abrupt stop at 1.5 s, then stillness.
    speed = np.where((t >= 1.0) & (t < 1.5), (t - 1.0) * 4.0, 0.0)
    energy = np.where((t >= 1.0) & (t < 1.5), 20.0, -60.0)
    f = dict(zip(FEATURE_NAMES, event_features(_series(speed, energy), EventSpan(100, 150, 50), cfg)))
    assert abs(f["peak_speed"] - 1.96) < 0.05
    assert abs(f["duration_s"] - 0.5) < 1e-9
    assert abs(f["rise_time_s"] - 0.40) < 0.03
    assert f["stop_time_s"] < 0.05
    assert f["post_stillness"] == 1.0
    assert f["approach_fraction"] == 1.0
    assert abs(f["peak_accel"] - 4.0) < 0.5


def test_scene_change_db_definition():
    before = np.array([1.0, 2.0, 2.0])
    # A change with 1/10 the energy of the profile is -10 dB.
    after = before + np.array([0.0, 0.3, 0.0])
    expect = 10 * np.log10(0.09 / 9.0)
    assert scene_change_db(before, after) == pytest.approx(expect)
    assert scene_change_db(before, before) == SCENE_FLOOR_DB
    # Scale-free: the speaker's volume must not matter.
    assert scene_change_db(5 * before, 5 * after) == pytest.approx(expect)


def test_missing_scene_data_never_vetoes_a_fall():
    assert scene_change_db(None, None) == 0.0
    assert scene_change_db(np.zeros(4), np.ones(4)) == 0.0


def test_scene_windows(cfg):
    fs = 1000.0
    ends = np.arange(1, 101) * 100  # a frame every 0.1 s
    before, after = scene_windows(ends, start_sample=5000, decide_sample=9000, fs=fs, cfg=cfg)
    ev = cfg["events"]
    b = ends[before] / fs
    a = ends[after] / fs
    assert b.min() == pytest.approx(5.0 - ev["scene_gap_s"] - ev["scene_before_s"])
    assert b.max() == pytest.approx(5.0 - ev["scene_gap_s"])
    assert a.max() == pytest.approx(9.0)
    assert a.min() > 9.0 - ev["scene_after_s"]


def test_scene_change_separates_a_fall_from_a_pet(cfg, d):
    from sentinel.dataset import analyze_take
    from sentinel.synth import make_take

    rng = np.random.default_rng(5)
    idx = FEATURE_NAMES.index("scene_change_db")

    def median_scene(label):
        vals = []
        for _ in range(6):
            x, _ = make_take(label, cfg, d, rng)
            f = analyze_take(x, d.fs, cfg)[3]
            if f is not None:
                vals.append(f[idx])
        return np.median(vals)

    # The person is the biggest reflector; a fall moves them, a dog does not.
    assert median_scene("fall") > median_scene("pet") + 10.0
