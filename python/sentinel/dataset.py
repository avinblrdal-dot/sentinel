"""Recordings on disk.

A *take* is one WAV of raw microphone samples plus its metadata, either in a
sidecar JSON (simulator output) or embedded in the WAV as a RIFF "smta" chunk
(what the web app's Collect screen writes):

    data/real/P1_shelfA_fall_017.wav
    data/real/P1_shelfA_fall_017.json   {"label": "fall", "person": "P1",
                                         "placement": "shelfA", "device": "...",
                                         "config_version": 3, ...}

Either way, training data comes from the same phone and capture path that
runs in deployment.
"""

from __future__ import annotations

import json
import warnings
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.io import wavfile

from .config import Config, load_config
from .doppler import MotionSeries, motion_series
from .events import EventSpan, segment
from .features import event_features, scene_change_db, scene_windows
from .model import CLASSES
from .ranging import RangeProcessor, align, find_direct_path

# Takes recorded for other purposes; the activity classifier skips them.
NON_ACTIVITY_LABELS = {"paced"}


def read_meta_chunk(path) -> dict | None:
    """Metadata embedded by the web app's recorder as a RIFF "smta" chunk."""
    with open(path, "rb") as f:
        head = f.read(12)
        if head[:4] != b"RIFF" or head[8:12] != b"WAVE":
            return None
        while True:
            hdr = f.read(8)
            if len(hdr) < 8:
                return None
            cid, size = hdr[:4], int.from_bytes(hdr[4:], "little")
            if cid == b"smta":
                return json.loads(f.read(size).decode("utf-8"))
            f.seek(size + (size & 1), 1)


def read_wav(path) -> tuple[float, np.ndarray]:
    with warnings.catch_warnings():
        # scipy warns about the "smta" metadata chunk it does not know.
        warnings.simplefilter("ignore", wavfile.WavFileWarning)
        fs, x = wavfile.read(path)
    if x.ndim > 1:
        x = x[:, 0]
    if x.dtype == np.int16:
        x = x.astype(np.float64) / 32768.0
    elif x.dtype == np.int32:
        x = x.astype(np.float64) / 2147483648.0
    else:
        x = x.astype(np.float64)
    return float(fs), x


def write_wav(path, fs: float, x: np.ndarray) -> None:
    wavfile.write(path, int(fs), np.asarray(x, dtype=np.float32))


@dataclass
class TakeResult:
    path: Path
    meta: dict
    features: np.ndarray | None
    span: EventSpan | None
    spans: list[EventSpan]
    motion: MotionSeries


def pick_event(ms: MotionSeries, spans: list[EventSpan]) -> EventSpan | None:
    """The take's labeled activity is the event with the most motion energy."""
    if not spans:
        return None
    def energy(s):
        return float((ms.e_approach[s.start:s.end] + ms.e_recede[s.start:s.end]).sum())
    return max(spans, key=energy)


def echo_magnitudes(x: np.ndarray, cfg: Config, d) -> tuple[np.ndarray, np.ndarray]:
    """|range profile| at the body lags for every frame, and each frame's end sample."""
    prof = RangeProcessor(cfg, d).profiles(x)
    mag = np.abs(align(prof, find_direct_path(prof))[:, d.lags])
    return mag, (np.arange(len(mag)) + 1) * d.n


def span_scene_db(mag: np.ndarray, frame_ends: np.ndarray, span: EventSpan,
                  n_samples: int, cfg: Config, d) -> float:
    """scene_change_db for one event, deciding when the app would: end + post_s.

    Hop h's window ends at sample n + h * hop (see doppler.py).
    """
    post = int(round(cfg["events"]["post_s"] * d.hop_rate))
    start = d.n + span.start * d.hop
    decide = min(d.n + (span.end + post) * d.hop, n_samples)
    before, after = scene_windows(frame_ends, start, decide, d.fs, cfg)
    if not before.any() or not after.any():
        return scene_change_db(None, None)
    return scene_change_db(mag[before].mean(axis=0), mag[after].mean(axis=0))


def analyze_take(x: np.ndarray, fs: float, cfg: Config):
    d = cfg.derive(fs)
    ms = motion_series(x, cfg, d)
    spans = segment(ms.energy_db, cfg, d.hop_rate)
    span = pick_event(ms, spans)
    feats = None
    if span:
        mag, ends = echo_magnitudes(x, cfg, d)
        feats = event_features(ms, span, cfg, span_scene_db(mag, ends, span, len(x), cfg, d))
    return ms, spans, span, feats


def take_meta(wav_path) -> dict | None:
    """Metadata from the sidecar JSON if present, else the embedded chunk."""
    wav_path = Path(wav_path)
    sidecar = wav_path.with_suffix(".json")
    return json.loads(sidecar.read_text()) if sidecar.exists() else read_meta_chunk(wav_path)


def load_take(wav_path, cfg: Config | None = None) -> TakeResult:
    cfg = cfg or load_config()
    wav_path = Path(wav_path)
    meta = take_meta(wav_path)
    if meta is None:
        raise ValueError(f"{wav_path.name}: no sidecar JSON and no embedded metadata")
    if meta.get("config_version") not in (None, cfg["version"]):
        raise ValueError(f"{wav_path.name}: recorded with config v{meta['config_version']}, "
                         f"current is v{cfg['version']}")
    fs, x = read_wav(wav_path)
    ms, spans, span, feats = analyze_take(x, fs, cfg.with_band(meta.get("band")))
    return TakeResult(wav_path, meta, feats, span, spans, ms)


def load_dataset(root, cfg: Config | None = None, group_by: str = "person"):
    """Features, labels, groups, and the takes that produced no event."""
    cfg = cfg or load_config()
    xs, ys, gs, missed = [], [], [], []
    for wav in sorted(Path(root).glob("*.wav")):
        if (take_meta(wav) or {}).get("label") in NON_ACTIVITY_LABELS:
            continue
        t = load_take(wav, cfg)
        label = t.meta["label"]
        if label in NON_ACTIVITY_LABELS:
            continue
        if label not in CLASSES:
            raise ValueError(f"{wav.name}: unknown label {label!r}")
        if t.features is None:
            missed.append(t)
            continue
        xs.append(t.features)
        ys.append(CLASSES.index(label))
        gs.append("/".join(str(t.meta.get(k, "?")) for k in group_by.split("+")))
    return np.array(xs), np.array(ys), np.array(gs), missed
