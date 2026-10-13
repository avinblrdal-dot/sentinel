"""Activity classifier: standardized features -> multinomial logistic regression.

Deliberately small. Ten features and six classes is about 66 parameters,
which is the right size for a few hundred training examples, is fast enough to
run in a browser on an old phone, and can be inspected: each coefficient says
how much a feature pushes toward each class.

Evaluation uses leave-one-group-out cross-validation, where a group is one
person (or person + placement). Shuffled k-fold would put near-identical takes
from the same session in train and test and report inflated accuracy.
"""

from __future__ import annotations

import json
from dataclasses import dataclass

import numpy as np

from .features import FEATURE_NAMES

CLASSES = ["fall", "sit", "stand", "lie", "walk", "other"]
MODEL_FORMAT = 1


def softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(axis=-1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=-1, keepdims=True)


def predict_proba(model: dict, x: np.ndarray) -> np.ndarray:
    """Pure-numpy inference from the exported JSON. Mirrors web/src/dsp/model.ts."""
    x = np.atleast_2d(np.asarray(x, dtype=float))
    mean = np.asarray(model["mean"])
    scale = np.asarray(model["scale"])
    w = np.asarray(model["coef"])
    b = np.asarray(model["intercept"])
    return softmax(((x - mean) / scale) @ w.T + b)


@dataclass
class TrainResult:
    model: dict
    report: dict


def _fit(x, y, c):
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    scaler = StandardScaler().fit(x)
    clf = LogisticRegression(C=c, class_weight="balanced", max_iter=5000)
    clf.fit(scaler.transform(x), y)
    return scaler, clf


def _export(scaler, clf, classes, threshold, meta) -> dict:
    # sklearn orders classes by label; reorder rows to our canonical order and
    # fill classes absent from the training data with a large negative bias.
    order = {int(c): i for i, c in enumerate(clf.classes_)}
    coef = np.zeros((len(classes), clf.coef_.shape[1]))
    intercept = np.full(len(classes), -50.0)
    for ci in range(len(classes)):
        if ci in order:
            coef[ci] = clf.coef_[order[ci]]
            intercept[ci] = clf.intercept_[order[ci]]
    scale = np.where(scaler.scale_ > 0, scaler.scale_, 1.0)
    return {
        "format": MODEL_FORMAT,
        "classes": classes,
        "feature_names": FEATURE_NAMES,
        "mean": scaler.mean_.tolist(),
        "scale": scale.tolist(),
        "coef": coef.tolist(),
        "intercept": intercept.tolist(),
        "fall_threshold": float(threshold),
        **meta,
    }


def choose_threshold(p_fall: np.ndarray, is_fall: np.ndarray, target_sensitivity: float) -> float:
    """Highest threshold that still catches target_sensitivity of falls.

    For a safety device a missed fall costs far more than a false alarm (the
    person can cancel a false alarm during the countdown), so we fix
    sensitivity and accept whatever false-alarm rate that implies -- and
    report it honestly.
    """
    falls = np.sort(p_fall[is_fall])
    if len(falls) == 0:
        return 0.5
    k = int(np.floor((1.0 - target_sensitivity) * len(falls)))
    return float(min(falls[k], 0.99))


def train_and_evaluate(
    x: np.ndarray, y: np.ndarray, groups: np.ndarray, *,
    c: float = 1.0, target_sensitivity: float = 0.95, meta: dict | None = None,
) -> TrainResult:
    from sklearn.metrics import confusion_matrix, roc_auc_score

    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=int)
    groups = np.asarray(groups)
    uniq = np.unique(groups)
    probs = np.zeros((len(y), len(CLASSES)))

    if len(uniq) >= 3:
        folds = [(groups != g, groups == g) for g in uniq]
        scheme = f"leave-one-group-out ({len(uniq)} groups)"
    else:
        rng = np.random.default_rng(0)
        fold_id = rng.integers(0, 5, len(y))
        folds = [(fold_id != f, fold_id == f) for f in range(5)]
        scheme = "5-fold (fewer than 3 groups: results are optimistic)"

    for tr, te in folds:
        if te.sum() == 0 or len(np.unique(y[tr])) < 2:
            continue
        scaler, clf = _fit(x[tr], y[tr], c)
        m = _export(scaler, clf, CLASSES, 0.5, {})
        probs[te] = predict_proba(m, x[te])

    is_fall = y == CLASSES.index("fall")
    p_fall = probs[:, CLASSES.index("fall")]
    threshold = choose_threshold(p_fall, is_fall, target_sensitivity)
    pred_fall = p_fall >= threshold
    tp = int((pred_fall & is_fall).sum())
    fn = int((~pred_fall & is_fall).sum())
    fp = int((pred_fall & ~is_fall).sum())
    tn = int((~pred_fall & ~is_fall).sum())

    # Baseline: a single physical rule, to show what the model adds.
    peak = x[:, FEATURE_NAMES.index("peak_speed")]
    rule = peak >= 1.5
    report = {
        "scheme": scheme,
        "n": int(len(y)),
        "class_counts": {c_: int((y == i).sum()) for i, c_ in enumerate(CLASSES)},
        "accuracy": float((probs.argmax(1) == y).mean()),
        "confusion": confusion_matrix(y, probs.argmax(1), labels=range(len(CLASSES))).tolist(),
        "fall_threshold": threshold,
        "fall_sensitivity": tp / max(tp + fn, 1),
        "fall_specificity": tn / max(tn + fp, 1),
        "fall_auc": float(roc_auc_score(is_fall, p_fall)) if 0 < is_fall.sum() < len(y) else None,
        "rule_peak_speed_1p5": {
            "sensitivity": float((rule & is_fall).sum() / max(is_fall.sum(), 1)),
            "specificity": float((~rule & ~is_fall).sum() / max((~is_fall).sum(), 1)),
        },
    }
    scaler, clf = _fit(x, y, c)
    model = _export(scaler, clf, CLASSES, threshold, {"training": {**(meta or {}), "report": report}})
    return TrainResult(model, report)


def save_model(model: dict, path) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(model, f, indent=1)
        f.write("\n")


def load_model(path) -> dict:
    with open(path, encoding="utf-8") as f:
        m = json.load(f)
    if m.get("format") != MODEL_FORMAT:
        raise ValueError(f"unsupported model format {m.get('format')}")
    if m["feature_names"] != FEATURE_NAMES:
        raise ValueError("model was trained with a different feature set")
    return m
