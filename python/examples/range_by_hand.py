"""Study guide, unit 2: put one reflector in a simulated room and find it.

    cd python && ../.venv/bin/python examples/range_by_hand.py 1.5

Predict the lag before you run it: range per lag is c / (2 * fs).
"""

import sys

import numpy as np

from sentinel import load_config
from sentinel.ranging import RangeProcessor, align, find_direct_path
from sentinel.simulate import Scatterer, simulate, static_point

distance = float(sys.argv[1]) if len(sys.argv) > 1 else 1.5
cfg = load_config()
d = cfg.derive(48000.0)
phone = np.array([0.0, 0.0, 1.0])
wall = Scatterer(static_point((distance, 0.0, 1.0)), 0.2)
# latency_samples: the unknown delay between playing and recording. Change it;
# the answer should not move, because we measure from the direct path.
rx = simulate(cfg, d, 2.0, [wall], phone=phone, latency_samples=700)

profiles = RangeProcessor(cfg, d).profiles(rx)
direct = find_direct_path(profiles)
mag = np.abs(align(profiles, direct)).mean(axis=0)
lag = d.min_lag + int(np.argmax(mag[d.min_lag:d.n // 2]))
print(f"direct path at raw lag {direct} (that's the latency, mod {d.n})")
print(f"echo {lag} lags after it = {lag * d.meters_per_lag:.3f} m  (you put it at {distance} m)")
print(f"one lag = {d.meters_per_lag * 1000:.2f} mm")
