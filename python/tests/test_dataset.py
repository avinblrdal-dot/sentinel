import json

import numpy as np
import pytest

from sentinel.dataset import load_dataset, load_take, write_wav
from sentinel.synth import make_take


def _write(tmp_path, name, rx, meta):
    write_wav(tmp_path / f"{name}.wav", meta["fs"], rx)
    (tmp_path / f"{name}.json").write_text(json.dumps(meta))


def test_round_trip_and_features(cfg, d, tmp_path):
    rng = np.random.default_rng(2)
    rx, meta = make_take("fall", cfg, d, rng)
    _write(tmp_path, "S1_sim_fall_001", rx, meta)
    t = load_take(tmp_path / "S1_sim_fall_001.wav", cfg)
    assert t.features is not None
    assert t.meta["label"] == "fall"
    # The detected event should begin within a second of the cue.
    assert abs(t.span.start / d.hop_rate - meta["cue_s"]) < 1.5


def test_config_version_mismatch_is_refused(cfg, d, tmp_path):
    rng = np.random.default_rng(3)
    rx, meta = make_take("sit", cfg, d, rng)
    meta["config_version"] = cfg["version"] - 1
    _write(tmp_path, "S1_sim_sit_001", rx, meta)
    with pytest.raises(ValueError, match="config"):
        load_take(tmp_path / "S1_sim_sit_001.wav", cfg)


def test_dataset_loader_groups(cfg, d, tmp_path):
    rng = np.random.default_rng(4)
    for i, label in enumerate(["fall", "sit", "walk"]):
        rx, meta = make_take(label, cfg, d, rng)
        meta["person"] = f"P{i}"
        _write(tmp_path, f"P{i}_sim_{label}_001", rx, meta)
    x, y, g, missed = load_dataset(tmp_path, cfg)
    assert len(x) + len(missed) == 3
    assert set(g) <= {"P0", "P1", "P2"}


def _wav_with_chunk(path, fs, x, meta):
    """Byte-for-byte the layout web/src/net/wav.ts writes."""
    import struct
    m = json.dumps(meta).encode()
    pad = len(m) % 2
    pcm = (np.clip(x, -1, 1) * 32767).round().astype("<i2").tobytes()
    body = (b"WAVE" + b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, int(fs), int(fs) * 2, 2, 16)
            + b"smta" + struct.pack("<I", len(m)) + m + b"\0" * pad
            + b"data" + struct.pack("<I", len(pcm)) + pcm)
    path.write_bytes(b"RIFF" + struct.pack("<I", len(body)) + body)


def test_embedded_metadata_from_the_phone(cfg, d, tmp_path):
    rng = np.random.default_rng(5)
    rx, meta = make_take("walk", cfg, d, rng)
    rx = rx / np.abs(rx).max() * 0.9
    _wav_with_chunk(tmp_path / "P2_shelf_walk_004.wav", d.fs, rx, meta)
    t = load_take(tmp_path / "P2_shelf_walk_004.wav", cfg)
    assert t.meta["label"] == "walk"
    assert t.features is not None
