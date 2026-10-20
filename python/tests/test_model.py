import json

import numpy as np
import pytest

from sentinel.features import FEATURE_NAMES
from sentinel.model import (
    CLASSES, MAX_THRESHOLD, _export, _fit, choose_threshold, load_model, predict_proba, save_model,
    train_and_evaluate,
)


def _toy(rng, per_class=30, groups=4):
    xs, ys, gs = [], [], []
    centers = rng.normal(0, 3, (len(CLASSES), len(FEATURE_NAMES)))
    for ci in range(len(CLASSES)):
        for i in range(per_class):
            xs.append(centers[ci] + rng.normal(0, 0.5, len(FEATURE_NAMES)))
            ys.append(ci)
            gs.append(f"G{i % groups}")
    return np.array(xs), np.array(ys), np.array(gs)


def test_exported_model_matches_sklearn(rng):
    x, y, _ = _toy(rng)
    scaler, clf = _fit(x, y, 1.0)
    m = _export(scaler, clf, CLASSES, 0.5, {})
    np.testing.assert_allclose(predict_proba(m, x), clf.predict_proba(scaler.transform(x)), atol=1e-10)


def test_missing_class_gets_zero_probability(rng):
    x, y, _ = _toy(rng)
    keep = y != CLASSES.index("other")
    scaler, clf = _fit(x[keep], y[keep], 1.0)
    p = predict_proba(_export(scaler, clf, CLASSES, 0.5, {}), x)
    assert p[:, CLASSES.index("other")].max() < 1e-12
    np.testing.assert_allclose(p.sum(1), 1.0)


def test_threshold_hits_target_sensitivity(rng):
    p = rng.uniform(0, 1, 200)
    is_fall = rng.uniform(0, 1, 200) < 0.3
    thr = choose_threshold(p, is_fall, 0.95)
    assert (p[is_fall] >= thr).mean() >= 0.95


def test_grouped_cross_validation_on_separable_data(rng):
    x, y, g = _toy(rng)
    res = train_and_evaluate(x, y, g)
    assert res.report["scheme"].startswith("leave-one-group-out")
    assert res.report["accuracy"] > 0.95
    assert res.report["fall_sensitivity"] >= 0.95


def test_save_load_round_trip(rng, tmp_path):
    x, y, g = _toy(rng)
    res = train_and_evaluate(x, y, g)
    path = tmp_path / "m.json"
    save_model(res.model, path)
    m = load_model(path)
    np.testing.assert_allclose(predict_proba(m, x), predict_proba(res.model, x))
    bad = json.loads(path.read_text())
    bad["feature_names"] = bad["feature_names"][::-1]
    path.write_text(json.dumps(bad))
    with pytest.raises(ValueError):
        load_model(path)


def test_a_confident_model_never_needs_more_than_the_cap():
    # Falls all at 0.995, non-falls near 0: the 95% rule alone would say 0.995.
    p = np.r_[np.full(40, 0.995), np.full(60, 0.01)]
    is_fall = np.r_[np.ones(40, bool), np.zeros(60, bool)]
    assert choose_threshold(p, is_fall, 0.95) == MAX_THRESHOLD
