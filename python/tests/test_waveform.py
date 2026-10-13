import numpy as np

from sentinel.waveform import tx_continuous, tx_frame


def test_tone_is_bin_exact(d):
    cycles = d.tone_hz * d.n / d.fs
    assert abs(cycles - round(cycles)) < 1e-9


def test_frame_loops_seamlessly(cfg, d, rng):
    period = d.n / d.fs
    t = rng.uniform(0, 10, 500)
    np.testing.assert_allclose(tx_continuous(t, cfg, d), tx_continuous(t + period, cfg, d), atol=1e-9)


def test_sampled_frame_matches_continuous(cfg, d):
    frame, _ = tx_frame(cfg, d)
    np.testing.assert_allclose(frame, tx_continuous(np.arange(d.n) / d.fs, cfg, d), atol=1e-12)


def test_never_clips(cfg, d):
    frame, _ = tx_frame(cfg, d)
    assert np.max(np.abs(frame)) <= cfg["chirp"]["amplitude"] + cfg["tone"]["amplitude"] + 1e-12
    assert np.max(np.abs(frame)) < 1.0


def test_energy_stays_out_of_the_audible_band(cfg, d):
    """Loop seams are where splatter would come from, so test many periods."""
    frame, _ = tx_frame(cfg, d)
    x = np.tile(frame, 32)
    spec = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1 / d.fs)
    audible = spec[f < 16000].sum() / spec.sum()
    assert 10 * np.log10(audible) < -60
