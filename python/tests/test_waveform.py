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


def test_every_band_is_valid_and_quiet(cfg):
    """Each fallback band must keep its Doppler window clear of its chirp
    echoes and keep energy out of the clearly audible range."""
    import numpy as np
    for name in cfg.band_names:
        b = cfg.with_band(name)
        d = b.derive(48000.0)
        frame, _ = tx_frame(b, d)
        spec = np.abs(np.fft.rfft(np.tile(frame, 32))) ** 2
        f = np.fft.rfftfreq(32 * d.n, 1 / d.fs)
        assert 10 * np.log10(spec[f < 15000].sum() / spec.sum()) < -55, name
        top_echo = b["chirp"]["f_stop_hz"] * (1 + 2 * b["doppler"]["max_speed_mps"] / b.c)
        doppler_floor = d.tone_hz - d.doppler_half_bins * (d.fs / d.n)
        assert top_echo < doppler_floor, name
        b.derive(44100.0)  # must also fit under a 44.1 kHz Nyquist limit


def test_unknown_band_is_refused(cfg):
    import pytest
    with pytest.raises(ValueError):
        cfg.with_band("ultra")
