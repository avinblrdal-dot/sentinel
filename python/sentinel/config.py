"""Shared signal configuration.

config/sentinel.json is the single source of truth for both this package and
the web app. Anything derived from it (bin indices, meters per lag, velocity
per Doppler bin) is computed here *and* in web/src/dsp/derived.ts with the same
formulas; tests/test_config.py and web/test/parity.test.ts pin them together.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

DEFAULT_PATH = Path(__file__).resolve().parents[2] / "config" / "sentinel.json"


@dataclass(frozen=True)
class Config:
    raw: dict[str, Any]

    def __getitem__(self, key: str) -> Any:
        return self.raw[key]

    @property
    def frame_length(self) -> int:
        return int(self.raw["frame_length"])

    @property
    def c(self) -> float:
        return float(self.raw["speed_of_sound_mps"])

    def derive(self, fs: float) -> "Derived":
        return Derived.from_config(self, fs)

    @property
    def band_names(self) -> list[str]:
        return list(self.raw.get("bands", {}))

    def with_band(self, name: str | None) -> "Config":
        """This config with a named frequency band's chirp and tone applied.

        Recordings store the band they were made with (meta["band"]), so a
        take recorded on the fallback band is analyzed on the fallback band.
        """
        if not name or name == "standard" and "standard" not in self.raw.get("bands", {}):
            return self
        bands = self.raw.get("bands", {})
        if name not in bands:
            raise ValueError(f"unknown band {name!r}; known: {', '.join(bands)}")
        raw = json.loads(json.dumps(self.raw))
        raw["chirp"].update(bands[name]["chirp"])
        raw["tone"].update(bands[name]["tone"])
        raw["active_band"] = name
        return Config(raw)


def load_config(path: str | Path | None = None) -> Config:
    with open(path or DEFAULT_PATH, encoding="utf-8") as f:
        raw = json.load(f)
    n = int(raw["frame_length"])
    if n & (n - 1):
        raise ValueError(f"frame_length must be a power of two, got {n}")
    if raw["doppler"]["stft_length"] != n:
        # The bin-exact tone argument in DESIGN.md requires the STFT window to
        # be an integer number of tone periods, which we get by matching N.
        raise ValueError("doppler.stft_length must equal frame_length")
    return Config(raw)


@dataclass(frozen=True)
class Derived:
    """Quantities that depend on the device sample rate."""

    fs: float
    n: int
    frame_rate: float          # range profiles per second
    hop: int
    hop_rate: float            # Doppler frames per second
    tone_bin: int
    tone_hz: float             # snapped so the tone is periodic in n samples
    center_hz: float           # chirp center frequency, sets phase -> meters
    meters_per_lag: float      # one-way range per lag sample
    min_lag: int
    max_lag: int
    lag_stride: int
    doppler_half_bins: int     # K: bins kept on each side of the tone
    meters_per_sec_per_bin: float

    @classmethod
    def from_config(cls, cfg: Config, fs: float) -> "Derived":
        n = cfg.frame_length
        c = cfg.c
        ch, tone, rng, dop = cfg["chirp"], cfg["tone"], cfg["ranging"], cfg["doppler"]
        if ch["f_stop_hz"] >= fs / 2 or tone["f_hz"] >= fs / 2:
            raise ValueError(f"sample rate {fs} too low for configured band")
        bin_hz = fs / n
        tone_bin = int(round(tone["f_hz"] / bin_hz))
        tone_hz = tone_bin * bin_hz
        meters_per_lag = c / (2.0 * fs)
        stride = int(rng["lag_stride"])
        min_lag = int(math.floor(rng["min_range_m"] / meters_per_lag / stride)) * stride
        max_lag = int(math.ceil(rng["max_range_m"] / meters_per_lag / stride)) * stride
        if max_lag >= n // 2:
            raise ValueError("max_range_m exceeds the unambiguous range of one frame")
        max_doppler_hz = 2.0 * dop["max_speed_mps"] * tone_hz / c
        half = int(math.ceil(max_doppler_hz / bin_hz))
        return cls(
            fs=float(fs),
            n=n,
            frame_rate=fs / n,
            hop=int(dop["hop"]),
            hop_rate=fs / dop["hop"],
            tone_bin=tone_bin,
            tone_hz=tone_hz,
            center_hz=0.5 * (ch["f_start_hz"] + ch["f_stop_hz"]),
            meters_per_lag=meters_per_lag,
            min_lag=min_lag,
            max_lag=max_lag,
            lag_stride=stride,
            doppler_half_bins=half,
            meters_per_sec_per_bin=bin_hz * c / (2.0 * tone_hz),
        )

    @property
    def lags(self):
        import numpy as np

        return np.arange(self.min_lag, self.max_lag + 1, self.lag_stride)
