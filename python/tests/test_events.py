import numpy as np

from sentinel.events import segment

RATE = 100.0


def _energy(*bursts, length=1000, low=-20.0, high=20.0):
    e = np.full(length, low)
    for a, b in bursts:
        e[int(a * RATE):int(b * RATE)] = high
    return e


def test_single_burst(cfg):
    spans = segment(_energy((2.0, 3.0)), cfg, RATE)
    assert len(spans) == 1
    assert spans[0].start == 200 and spans[0].end == 300


def test_short_gap_merges_long_gap_splits(cfg):
    gap = cfg["events"]["merge_gap_s"]
    merged = segment(_energy((1.0, 2.0), (2.0 + 0.5 * gap, 3.0)), cfg, RATE)
    split = segment(_energy((1.0, 2.0), (2.0 + 2.0 * gap, 4.0)), cfg, RATE)
    assert len(merged) == 1
    assert len(split) == 2


def test_blips_are_ignored(cfg):
    assert segment(_energy((1.0, 1.05)), cfg, RATE) == []


def test_continuous_motion_is_split(cfg):
    spans = segment(_energy((0.5, 9.5)), cfg, RATE)
    max_len = cfg["events"]["max_len_s"] * RATE
    assert len(spans) == 2
    assert all(s.end - s.start <= max_len + 1 for s in spans)


def test_hysteresis(cfg):
    e = _energy((1.0, 2.0))
    e[150:160] = 0.5 * (cfg["events"]["on_db"] + cfg["events"]["off_db"])  # dips but stays above off
    assert len(segment(e, cfg, RATE)) == 1
