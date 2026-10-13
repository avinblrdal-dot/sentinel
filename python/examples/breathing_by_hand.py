"""Study guide, unit 3: a simulated sleeper, then the same sleeper holding
their breath.

    cd python && ../.venv/bin/python examples/breathing_by_hand.py 9

Try different rates (6 to 40 per minute), smaller breaths (amplitude), and a
weaker reflection (sigma). Where does it stop working, and why?
"""

import sys

import numpy as np

from sentinel import load_config
from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.respiration import analyze_window
from sentinel.simulate import Scatterer, breathing_point, simulate, static_point

bpm = float(sys.argv[1]) if len(sys.argv) > 1 else 9.0
amplitude_m = 0.005   # 5 mm of chest movement toward the phone
sigma = 0.04          # how strongly the chest reflects
cfg = load_config()
d = cfg.derive(48000.0)
phone = np.array([0.0, 0.0, 0.9])

for label, holds in (("breathing", None), ("holding breath", [(0.0, 60.0)])):
    chest = Scatterer(breathing_point((1.2, 0.3, 0.9), phone, bpm, amplitude_m, holds=holds), sigma)
    dresser = Scatterer(static_point((2.0, -0.8, 1.2)), 0.15)
    rx = simulate(cfg, d, 26.0, [chest, dresser], phone=phone, latency_samples=500, noise_std=2e-4, seed=1)
    profiles = RangeProcessor(cfg, d).profiles(rx)
    a = align(profiles, find_direct_path(profiles))
    r = analyze_window(a[-int(cfg["respiration"]["window_s"] * d.frame_rate):], cfg, d)
    print(f"{label:15s} range {r.range_m:.2f} m  rate {r.bpm:5.1f}/min  confidence {r.confidence:.2f}  "
          f"presence {r.presence_db:5.1f} dB  movement {np.ptp(r.displacement_m) * 1000:.2f} mm peak-to-peak")
