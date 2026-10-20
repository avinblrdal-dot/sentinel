"""Activity classifier: standardized features -> multinomial logistic regression.

Deliberately small. Eleven features and six classes is 72 parameters,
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


# Never require more confidence than this. A model that thinks a movement is
# more likely a fall than not always gets to ask "Did you fall?".
MAX_THRESHOLD = 0.5


def choose_threshold(p_fall: np.ndarray, is_fall: np.ndarray, target_sensitivity: float) -> float:
    """Highest threshold that still catches target_sensitivity of falls,
    capped at MAX_THRESHOLD.

    For a safety device a missed fall costs far more than a false alarm (the
    person can cancel a false alarm during the countdown), so we fix
    sensitivity and accept whatever false-alarm rate that implies -- and
    report it honestly.

    The cap matters for a confident model. On data it separates perfectly,
    the 95% rule alone puts the threshold at the confidence of its least
    confident fall, which can be 0.99; a real fall that looks slightly
    different from the training data, at 0.97, would then be missed.
    """
    falls = np.sort(p_fall[is_fall])
    if len(falls) == 0:
        return MAX_THRESHOLD
    k = int(np.floor((1.0 - target_sensitivity) * len(falls)))
    return float(min(falls[k], MAX_THRESHOLD))


def cv_folds(y: np.ndarray, groups: np.ndarray) -> tuple[list, str]:
    """Hold out one group at a time; with fewer than 3 groups, 5 random folds."""
    uniq = np.unique(groups)
    if len(uniq) >= 3:
        return [(groups != g, groups == g) for g in uniq], f"leave-one-group-out ({len(uniq)} groups)"
    rng = np.random.default_rng(0)
    fold_id = rng.integers(0, 5, len(y))
    return [(fold_id != f, fold_id == f) for f in range(5)], "5-fold (fewer than 3 groups: results are optimistic)"


def cross_val_proba(x: np.ndarray, y: np.ndarray, groups: np.ndarray, c: float = 1.0):
    """Every take's class probabilities from a model that never saw its group."""
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=int)
    folds, scheme = cv_folds(y, np.asarray(groups))
    probs = np.zeros((len(y), len(CLASSES)))
    for tr, te in folds:
        if te.sum() == 0 or len(np.unique(y[tr])) < 2:
            continue
        scaler, clf = _fit(x[tr], y[tr], c)
        probs[te] = predict_proba(_export(scaler, clf, CLASSES, 0.5, {}), x[te])
    return probs, scheme


def fall_metrics(probs: np.ndarray, y: np.ndarray, target_sensitivity: float = 0.95) -> dict:
    """Threshold, sensitivity, specificity, AUC, and confusion for one set of
    cross-validated probabilities. Shared by every model so they're compared
    the same way."""
    from sklearn.metrics import confusion_matrix, roc_auc_score

    is_fall = y == CLASSES.index("fall")
    p_fall = probs[:, CLASSES.index("fall")]
    threshold = choose_threshold(p_fall, is_fall, target_sensitivity)
    pred = p_fall >= threshold
    tp, fn = int((pred & is_fall).sum()), int((~pred & is_fall).sum())
    fp, tn = int((pred & ~is_fall).sum()), int((~pred & ~is_fall).sum())
    return {
        "accuracy": float((probs.argmax(1) == y).mean()),
        "confusion": confusion_matrix(y, probs.argmax(1), labels=range(len(CLASSES))).tolist(),
        "fall_threshold": threshold,
        "fall_sensitivity": tp / max(tp + fn, 1),
        "fall_specificity": tn / max(tn + fp, 1),
        "fall_auc": float(roc_auc_score(is_fall, p_fall)) if 0 < is_fall.sum() < len(y) else None,
    }


def train_and_evaluate(
    x: np.ndarray, y: np.ndarray, groups: np.ndarray, *,
    c: float = 1.0, target_sensitivity: float = 0.95, meta: dict | None = None,
) -> TrainResult:
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=int)
    probs, scheme = cross_val_proba(x, y, groups, c)

    is_fall = y == CLASSES.index("fall")
    metrics = fall_metrics(probs, y, target_sensitivity)
    threshold = metrics["fall_threshold"]

    # Baseline: a single physical rule, to show what the model adds.
    peak = x[:, FEATURE_NAMES.index("peak_speed")]
    rule = peak >= 1.5
    report = {
        "scheme": scheme,
        "n": int(len(y)),
        "class_counts": {c_: int((y == i).sum()) for i, c_ in enumerate(CLASSES)},
        **metrics,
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
