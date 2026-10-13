"""Laptop feasibility checks, run before anything else. Same DSP as the app.

    python scripts/feasibility.py band       # can this device emit/hear the band? can people hear it?
    python scripts/feasibility.py raw        # is the OS adjusting levels (AGC)?
    python scripts/feasibility.py breathing  # 35 s: breathe 20 s, hold 10 s
    python scripts/feasibility.py motion     # 10 s: stand still 3 s, then wave/sit/walk

The web app's Diagnose screen runs the first two on a phone.
"""

import sys

import numpy as np
import sounddevice as sd

from sentinel import load_config
from sentinel.audibility import LEAK_FLOOR_DB, audible_leak_db
from sentinel.dataset import analyze_take
from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.respiration import analyze_window, displacement, moving_rms
from sentinel.waveform import tx_frame


def run(seconds, fs=48000.0):
    cfg = load_config()
    d = cfg.derive(fs)
    frame, _ = tx_frame(cfg, d)
    out = np.tile(frame, int(np.ceil(seconds * fs / d.n))).astype(np.float32)
    rec = sd.playrec(out, samplerate=int(fs), channels=1, blocking=True)[:, 0].astype(float)
    return cfg, d, rec


def band():
    cfg, d, rec = run(2.0)
    spec = np.abs(np.fft.rfft(rec * np.hanning(len(rec)))) ** 2
    f = np.fft.rfftfreq(len(rec), 1 / d.fs)
    chirp = spec[(f >= cfg["chirp"]["f_start_hz"]) & (f <= cfg["chirp"]["f_stop_hz"])].mean()
    tone = spec[np.abs(f - d.tone_hz) < 5].max()
    ref = spec[(f >= 14000) & (f < 17000)].mean()
    for name, v in (("chirp band", chirp), ("tone", tone)):
        snr = 10 * np.log10(v / ref)
        verdict = "PASS" if snr > 15 else "MARGINAL" if snr > 6 else "FAIL"
        print(f"{name:10s} {snr:6.1f} dB above 14-17 kHz floor  {verdict}")
    # Skip the first 0.25 s, while the speaker and capture settle.
    leak = audible_leak_db(rec[int(0.25 * d.fs):], d.n, d.fs)
    shown = "none found" if leak <= LEAK_FLOOR_DB else f"{leak:.1f} dB over the room"
    print(f"{'audible':10s} {shown}  {'LOUDER THAN THE ROOM: turn down' if leak > 0 else 'ok'}")


def raw():
    cfg, d, rec = run(6.0)
    frames = rec[: len(rec) // d.n * d.n].reshape(-1, d.n)
    amp = np.abs(frames).mean(1)[5:]
    amp /= amp.max()
    drift = amp[:10].mean() - amp[-10:].mean()
    cv = amp.std() / amp.mean()
    ok = abs(drift) < 0.15 and cv < 0.15
    print(f"drift {drift:+.3f}  variation {cv:.3f}  {'PASS' if ok else 'FAIL: capture path is processed'}")


def breathing():
    print("Sit still facing the laptop, 0.5-1 m away. Breathe 20 s, then hold 10 s.")
    cfg, d, rec = run(35.0)
    prof = RangeProcessor(cfg, d).profiles(rec)
    a = align(prof, find_direct_path(prof))
    res = analyze_window(a[: int(20 * d.frame_rate)], cfg, d)
    disp, _ = displacement(a[:, res.lag], d, cfg.c)
    amp = moving_rms(disp, int(4 * d.frame_rate))
    breathe = np.median(amp[int(8 * d.frame_rate): int(19 * d.frame_rate)])
    hold = np.median(amp[int(27 * d.frame_rate): int(34 * d.frame_rate)])
    print(f"range {res.range_m:.2f} m  rate {res.bpm:.1f} bpm  confidence {res.confidence:.2f}  "
          f"presence {res.presence_db:.1f} dB  breathe/hold amplitude {breathe / max(hold, 1e-12):.1f}x")
    print("PASS" if res.detected(cfg) and breathe > 3 * hold else "FAIL / MARGINAL: run analyze.py on a saved take")


def motion():
    print("Stand still 3 s, then do one movement (sit down, wave, take two steps).")
    cfg, d, rec = run(10.0)
    ms, spans, span, feats = analyze_take(rec, d.fs, cfg)
    print(f"{len(spans)} event(s); peak motion energy {ms.energy_db.max():.1f} dB")
    if span is not None:
        print(f"main event {span.start / d.hop_rate:.2f}-{span.end / d.hop_rate:.2f} s, "
              f"peak speed {feats[0]:.2f} m/s")
    print("PASS" if spans else "FAIL: no motion seen")


if __name__ == "__main__":
    {"band": band, "raw": raw, "breathing": breathing, "motion": motion}[sys.argv[1] if len(sys.argv) > 1 else "band"]()
