"""Write golden fixtures that pin the TypeScript port to this implementation.

    python scripts/export_fixtures.py --out ../web/test/fixtures

web/test/parity.test.ts loads these and requires agreement to ~1e-9 relative.
Regenerate whenever an algorithm or config/sentinel.json changes.
"""

import argparse
import json
from dataclasses import asdict
from pathlib import Path

import numpy as np

from sentinel import load_config
from sentinel.audibility import audible_leak_db
from sentinel.doppler import DopplerProcessor, motion_series
from sentinel.events import segment
from sentinel.dataset import echo_magnitudes
from sentinel.features import FEATURE_NAMES, event_features, scene_change_db, scene_windows
from sentinel.model import load_model, predict_proba
from sentinel.nn import available_hops, event_window, forward_numpy, raw_channels, window_spec
from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.respiration import (
    PauseDetector, band_energy, circle_fit, displacement, estimate_rate, moving_rms, presence_db,
)
from sentinel.simulate import Scatterer, breathing_point, simulate, static_point
from sentinel.synth import make_take
from sentinel.waveform import tx_continuous, tx_frame


def cplx(z):
    z = np.asarray(z)
    return {"re": z.real.tolist(), "im": z.imag.tolist()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="../web/test/fixtures")
    ap.add_argument("--model", default="../web/public/model.json")
    ap.add_argument("--nn", default="../web/public/nn.json")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    cfg = load_config()
    d = cfg.derive(48000.0)
    r = cfg["respiration"]

    derived = {str(int(fs)): {k: v for k, v in asdict(cfg.derive(fs)).items()} for fs in (44100.0, 48000.0)}
    for band in cfg.band_names:
        derived[f"{band}@48000"] = asdict(cfg.with_band(band).derive(48000.0))
    frame, chirp = tx_frame(cfg, d)

    # Ranging + respiration from a simulated sleeper.
    phone = np.array([0.0, 0.0, 0.9])
    scat = [Scatterer(breathing_point((1.4, 0.3, 0.9), phone, 15.0, 0.005), 0.04),
            Scatterer(static_point((2.0, -0.8, 1.2)), 0.15),
            Scatterer(static_point((0.9, 1.1, 0.4)), 0.08)]
    rx = simulate(cfg, d, 26.0, scat, phone=phone, latency_samples=1777.0, noise_std=2e-4, seed=9)
    rp = RangeProcessor(cfg, d)
    prof = rp.profiles(rx)
    lag0 = find_direct_path(prof)
    a = align(prof, lag0)
    win = int(r["window_s"] * d.frame_rate)
    lags = d.lags
    z = a[:win, lags]
    in_band, total = band_energy(z, d.frame_rate, r["min_bpm"], r["max_bpm"])
    j = int(np.argmax(in_band * in_band / total))
    fit = circle_fit(z[:, j])
    disp, calibrated = displacement(z[:, j], d, cfg.c)
    bpm, conf = estimate_rate(disp, d.frame_rate, r["min_bpm"], r["max_bpm"], r["rate_nfft"], r["peak_halfwidth_hz"])
    amp = moving_rms(disp, int(r["amp_window_s"] * d.frame_rate))
    near = np.arange(max(j - 3, 0), min(j + 4, len(lags)))
    subset = np.unique(np.concatenate([near, np.linspace(0, len(lags) - 1, 12).astype(int)]))

    # Pause detector on a synthetic amplitude trace with a 15 s dip.
    det = PauseDetector.from_config(cfg, 1.0)
    trace = np.concatenate([np.full(60, 1.0), np.full(15, 0.05), np.full(30, 1.0)])
    trace = trace + 0.05 * np.sin(np.arange(len(trace)))
    events = []
    for v in trace:
        e = det.update(float(v))
        if e:
            events.append([e.start_s, e.end_s])

    resp = {
        "rx_frame": rx[: d.n].tolist(),
        "profile_frame0": cplx(rp.profile(rx[: d.n])[: d.max_lag + 1]),
        "direct_lag": lag0,
        "lags": lags.tolist(),
        # z for a subset of lags only (the full matrix is ~5 MB): the chosen
        # lag, its neighbors, and an even spread of the rest.
        "z_cols": subset.tolist(),
        "z": {"re": z[:, subset].real.T.tolist(), "im": z[:, subset].imag.T.tolist()},  # [col][time]
        "in_band": in_band.tolist(), "total": total.tolist(),
        "chosen": j, "presence_db": presence_db(in_band, j),
        "circle": {"center": [fit.center.real, fit.center.imag], "radius": fit.radius, "ok": fit.ok},
        "displacement": disp.tolist(), "calibrated": calibrated, "bpm": bpm, "confidence": conf,
        "amp": amp.tolist(),
        "pause_trace": trace.tolist(), "pause_events": events,
    }

    # Doppler + events + features from a synthetic fall.
    rng = np.random.default_rng(21)
    rxf, _ = make_take("fall", cfg, d, rng, duration_s=8.0)
    proc = DopplerProcessor(cfg, d)
    power = proc.batch_band_power(rxf)
    ms = motion_series(rxf, cfg, d)
    spans = segment(ms.energy_db, cfg, d.hop_rate)
    mag, ends = echo_magnitudes(rxf, cfg, d)
    post = int(round(cfg["events"]["post_s"] * d.hop_rate))
    scene, feats = [], []
    for s in spans:
        start, decide = d.n + s.start * d.hop, min(d.n + (s.end + post) * d.hop, len(rxf))
        before, after = scene_windows(ends, start, decide, d.fs, cfg)
        mb, ma = mag[before].mean(axis=0), mag[after].mean(axis=0)
        db = scene_change_db(mb, ma)
        scene.append({"start": start, "decide": decide,
                      "before_idx": np.nonzero(before)[0].tolist(), "after_idx": np.nonzero(after)[0].tolist(),
                      "before": mb.tolist(), "after": ma.tolist(), "db": db})
        feats.append(event_features(ms, s, cfg, db).tolist())
    dop = {
        "segment": rxf[d.hop * 100: d.hop * 100 + d.n].tolist(),
        "segment_power": power[100].tolist(),
        "power": power.tolist(),
        "energy_db": ms.energy_db.tolist(), "v_pos": ms.v_pos.tolist(), "v_neg": ms.v_neg.tolist(),
        "e_approach": ms.e_approach.tolist(), "e_recede": ms.e_recede.tolist(),
        "valid": ms.valid.tolist(),
        "spans": [[s.start, s.end, s.active] for s in spans],
        "frame_ends": ends.tolist(), "scene": scene,
        "features": feats,
    }

    model = load_model(args.model)
    k = len(FEATURE_NAMES)
    x = np.array(feats) if feats else np.zeros((1, k))
    probe = np.vstack([x, np.random.default_rng(0).normal(0, 2, (5, k))])
    mdl = {"x": probe.tolist(), "proba": predict_proba(model, probe).tolist()}

    # Neural network: its input window and output for each event in the fall take.
    net = json.loads(Path(args.nn).read_text())
    w = window_spec(cfg, d.hop_rate)
    raw = raw_channels(ms)
    nnfx = {"window": {"pre": w.pre, "length": w.length, "down": w.down}, "events": []}
    for s, sc in zip(spans, scene):
        avail = available_hops(s, cfg, d.hop_rate, len(ms))
        x = event_window(raw, s.start, avail, cfg, w)
        nnfx["events"].append({"start": s.start, "available": avail, "scene_db": sc["db"],
                               "x": x.tolist(), "proba": forward_numpy(net, x, sc["db"]).tolist()})
    # And one window that runs off both ends of the recording.
    x = event_window(raw, 3, 40, cfg, w)
    nnfx["edge"] = {"start": 3, "available": 40, "x": x.tolist(), "proba": forward_numpy(net, x, -20.0).tolist()}

    # Audible leakage: half a second through a slightly nonlinear speaker.
    t = np.arange(int(0.5 * d.fs)) / d.fs
    xa = tx_continuous(t, cfg, d)
    xa = np.round(xa + 0.01 * xa * xa + 2e-4 * np.random.default_rng(4).standard_normal(len(t)), 7)
    aud = {"x": xa.tolist(), "n": d.n, "fs": d.fs, "leak_db": audible_leak_db(xa, d.n, d.fs)}

    for name, obj in (("derived", derived), ("audibility", aud), ("nn", nnfx), ("waveform", {"frame": frame.tolist(), "chirp": chirp.tolist()}),
                      ("respiration", resp), ("doppler", dop), ("model", mdl)):
        (out / f"{name}.json").write_text(json.dumps(obj))
        print(f"{name}.json  {(out / f'{name}.json').stat().st_size / 1024:.0f} KB")
    print(f"spans {dop['spans']}  bpm {bpm:.2f} conf {conf:.2f} circle ok {fit.ok}  pause events {events}")


if __name__ == "__main__":
    main()
