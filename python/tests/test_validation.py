import json

import numpy as np

from sentinel.dataset import load_dataset, write_wav
from sentinel.simulate import Scatterer, breathing_point, simulate, static_point
from sentinel.validation import PacedResult, estimate_paced, summarize


def _paced(cfg, d, bpm, seed):
    phone = np.array([0.0, 0.0, 1.4])
    scat = [Scatterer(breathing_point((1.2, 0.3, 0.7), phone, bpm, 0.005), 0.04),
            Scatterer(static_point((2.2, -0.6, 1.0)), 0.12)]
    return simulate(cfg, d, 40.0, scat, phone=phone, latency_samples=321.0, noise_std=2e-4, seed=seed)


def test_paced_estimates_are_accurate(cfg, d):
    results = []
    for i, bpm in enumerate((8.0, 12.0, 16.0, 20.0)):
        est, conf, pdb, _ = estimate_paced(_paced(cfg, d, bpm, i), d.fs, cfg)
        results.append(PacedResult(f"t{i}", bpm, est, conf, pdb, 0.0))
    s = summarize(results)
    assert s["n"] == 4
    assert s["mae_bpm"] < 0.5


def test_activity_loader_skips_paced_takes(cfg, d, tmp_path):
    rx = _paced(cfg, d, 12.0, 9)
    write_wav(tmp_path / "P1_shelfA_paced_001.wav", d.fs, rx)
    (tmp_path / "P1_shelfA_paced_001.json").write_text(json.dumps({"label": "paced", "paced_bpm": 12, "config_version": cfg["version"]}))
    x, y, g, missed = load_dataset(tmp_path, cfg)
    assert len(x) == 0 and len(missed) == 0
