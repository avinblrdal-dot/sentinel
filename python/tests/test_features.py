import numpy as np
import pytest

from sentinel.doppler import MotionSeries
from sentinel.events import EventSpan
from sentinel.features import FEATURE_NAMES, event_features, median3, percentile_linear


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
