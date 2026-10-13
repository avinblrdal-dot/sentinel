"""Can people hear Sentinel? Measured by the phone on itself.

The transmitted signal has nothing below 16 kHz. A real phone speaker is not
perfectly linear, though, and its distortion makes new frequencies. The worst
is intermodulation between the tone and the chirp: a product at
|f_tone - f_chirp|, which sweeps 1-3 kHz, right where hearing is most
sensitive. Nothing in the simulator models this; it can only be measured.

The measurement uses one fact: the transmit frame repeats exactly every n
samples, so anything the speaker adds to it repeats every n samples too.
Averaging K consecutive n-sample frames keeps that periodic part and shrinks
the room's own noise (talking, a fan) by a factor of K. Comparing the
periodic power in the audible band with the room's noise in the same band
says whether Sentinel is louder than the room.

This is measured at the phone's microphone, a few centimeters from the
speaker. A person across the room hears it about 30 dB quieter, so "louder
than the room at the microphone" is a conservative test.

Assumes the speaker and microphone share a clock, which is true for a
phone's built-in speaker and microphone. Over a Bluetooth speaker the frames
drift apart and the periodic part averages away.
"""

from __future__ import annotations

import numpy as np

AUDIBLE_BAND_HZ = (150.0, 10000.0)
# Below this the periodic part is lost in the room's noise: report the floor.
LEAK_FLOOR_DB = -30.0


def audible_leak_db(x: np.ndarray, n: int, fs: float, band=AUDIBLE_BAND_HZ) -> float:
    """Periodic audible-band power over the room's noise in that band, in dB.

    Uses as many whole n-sample frames as fit, ending at the last sample.
    """
    k = len(x) // n
    if k < 2:
        raise ValueError("need at least two frames")
    frames = np.asarray(x[len(x) - k * n:], dtype=float).reshape(k, n)
    lo = int(np.ceil(band[0] * n / fs))
    hi = int(np.floor(band[1] * n / fs))
    spectra = np.fft.rfft(frames, axis=1)[:, lo:hi + 1]
    each = float(np.mean(np.sum(np.abs(spectra) ** 2, axis=1)))       # |P|^2 + s^2
    mean = float(np.sum(np.abs(spectra.mean(axis=0)) ** 2))           # |P|^2 + s^2/k
    noise = max((each - mean) * k / (k - 1), 1e-30)                   # s^2
    periodic = mean - noise / k                                       # |P|^2
    if periodic <= 0:
        return LEAK_FLOOR_DB
    return max(10.0 * np.log10(periodic / noise), LEAK_FLOOR_DB)
