import numpy as np

from sentinel.audibility import LEAK_FLOOR_DB, audible_leak_db
from sentinel.waveform import tx_continuous


def _received(cfg, d, distortion, seconds=3.0, noise=2e-4, seed=0):
    """Speaker output with a quadratic nonlinearity, heard by the microphone."""
    t = np.arange(int(seconds * d.fs)) / d.fs
    x = tx_continuous(t, cfg, d)
    y = x + distortion * x * x
    return y + noise * np.random.default_rng(seed).standard_normal(len(t))


def test_a_linear_speaker_is_silent(cfg, d):
    assert audible_leak_db(_received(cfg, d, 0.0), d.n, d.fs) <= LEAK_FLOOR_DB + 3


def test_intermodulation_is_found_under_the_room_noise(cfg, d):
    # 0.2% distortion: the 1-3 kHz product is about 30 dB below the room noise
    # per sample, but it repeats every frame and noise does not.
    weak = _received(cfg, d, 0.002, noise=2e-3)
    strong = _received(cfg, d, 0.05, noise=2e-3)
    assert audible_leak_db(weak, d.n, d.fs) < 0
    assert audible_leak_db(strong, d.n, d.fs) > 10


def test_turning_down_6_db_lowers_second_order_leak_12_db(cfg, d):
    t = np.arange(int(3.0 * d.fs)) / d.fs
    x = tx_continuous(t, cfg, d)
    noise = 2e-3 * np.random.default_rng(1).standard_normal(len(t))
    leak = []
    for g in (1.0, 0.5):
        y = g * x + 0.05 * (g * x) ** 2 + noise
        leak.append(audible_leak_db(y, d.n, d.fs))
    assert abs((leak[0] - leak[1]) - 12.0) < 1.5


def test_talking_in_the_room_is_not_mistaken_for_leakage(cfg, d):
    rng = np.random.default_rng(2)
    t = np.arange(int(3.0 * d.fs)) / d.fs
    # Loud, non-periodic "speech": noise bursts shaped to the voice band.
    speech = np.convolve(rng.standard_normal(len(t)), np.hanning(24), "same") * 0.05
    speech *= (np.sin(2 * np.pi * 3.0 * t) > 0)
    y = tx_continuous(t, cfg, d) + speech + 2e-4 * rng.standard_normal(len(t))
    assert audible_leak_db(y, d.n, d.fs) < -10
