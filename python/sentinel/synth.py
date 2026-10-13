"""Synthetic activity takes for testing the pipeline end to end.

The body is a handful of point scatterers (head, torso, hips, knees, hands)
whose motion follows simple physical models:

* fall   -- the body topples as a rigid rod pivoting at the feet, governed by
            theta'' = (3 g_eff / 2H) sin(theta). g_eff < g because people
            brace and twist; it puts torso speeds in the 1.5-3.5 m/s range
            reported for real falls. Some falls crumple at the knees first.
* sit / stand -- hips move between standing and seat height on a
            minimum-jerk profile (the smooth trajectory people produce).
* lie    -- the torso rotates from upright to horizontal at bed height.
* walk   -- constant-velocity path with step bounce and swinging legs.
* other  -- arm waving: fast but small, the classic false-alarm source.

These takes exist to test that the code works and that features separate
classes in principle. They are not evidence that the system detects real falls.
"""

from __future__ import annotations

import numpy as np

from .config import Config, Derived
from .simulate import Scatterer, simulate, static_point

G = 9.81


def min_jerk(u: np.ndarray) -> np.ndarray:
    u = np.clip(u, 0.0, 1.0)
    return 10 * u**3 - 15 * u**4 + 6 * u**5


def _unit(theta: float) -> np.ndarray:
    return np.array([np.cos(theta), np.sin(theta), 0.0])


def _topple_angle(t_grid: np.ndarray, g_eff: float, height: float, theta0: float,
                  theta_max: float = np.pi / 2) -> np.ndarray:
    """Integrate the rod equation on t_grid (starting at t_grid[0]=0).

    theta_max < pi/2 models a partial fall that is stopped part way, by the
    knees, a bed, or a wall.
    """
    theta = np.empty_like(t_grid)
    th, om = theta0, 0.0
    dt = t_grid[1] - t_grid[0]
    k = 3.0 * g_eff / (2.0 * height)
    for i in range(len(t_grid)):
        theta[i] = th
        if th < theta_max:
            # semi-implicit Euler: stable and plenty accurate at 1 ms steps
            om += k * np.sin(th) * dt
            th = min(th + om * dt, theta_max)
    return theta


# Harder variants. Each maps to a class. scripts/stress_test.py tests on all
# of them; the training set includes only those in TRAINING_MIX.
VARIANTS = {
    "slow_fall": "fall",      # an older adult going down slowly, bracing all the way
    "partial_fall": "fall",   # stopped part way: onto the knees, a bed, a wall
    "pet": "other",           # a small dog running through the room
}

# Pets were added after the first stress test: trained without them, a dog
# running past raised a fall alert in 27% of takes. Partial and slow falls are
# deliberately left out so the stress test keeps measuring how the model
# handles falls it has not seen.
TRAINING_MIX = {"other": (("other", 0.7), ("pet", 0.3))}


def training_variant(label: str, rng: np.random.Generator) -> str:
    """Which variant to simulate for one training take of class `label`."""
    mix = TRAINING_MIX.get(label)
    if not mix:
        return label
    names, weights = zip(*mix)
    return names[int(rng.choice(len(names), p=np.array(weights) / sum(weights)))]


def body_points(label: str, rng: np.random.Generator, base: np.ndarray, t0: float):
    """Return list of (trajectory, sigma) for one activity starting at t0."""
    height = rng.uniform(1.55, 1.9)
    facing = rng.uniform(0, 2 * np.pi)
    fwd = _unit(facing)
    frac = {"head": 0.93, "torso": 0.68, "hips": 0.52, "knees": 0.28}
    sig = {"head": 0.010, "torso": 0.040, "hips": 0.025, "knees": 0.012}

    if label in ("fall", "slow_fall", "partial_fall"):
        if label == "slow_fall":
            g_eff = rng.uniform(0.12, 0.25) * G
        else:
            g_eff = rng.uniform(0.3, 0.6) * G
        theta0 = rng.uniform(0.05, 0.15)
        crumple = rng.uniform() < (0.8 if label == "partial_fall" else 0.4)
        theta_max = rng.uniform(np.pi / 5, np.pi / 3) if label == "partial_fall" else np.pi / 2
        grid = np.arange(0.0, 6.0, 0.001)
        theta = _topple_angle(grid, g_eff, height, theta0, theta_max)

        def make(name):
            f = frac[name]
            def traj(t):
                tau = t - t0
                th = np.interp(tau, grid, theta, left=0.0, right=theta[-1])
                sink = np.zeros_like(tau)
                if crumple:
                    sink = 0.25 * height * min_jerk((tau + 0.3) / 0.5) * (tau > -0.3)
                    th = np.where(tau < 0, 0.0, th)
                r = f * height
                pos = (base[None, :]
                       + (r * np.sin(th))[:, None] * fwd[None, :]
                       + np.column_stack([0 * th, 0 * th, np.maximum(r * np.cos(th) - sink * (1 - th / (np.pi / 2)), 0.08)]))
                return pos
            return traj
        return [(make(k), sig[k]) for k in frac]

    if label in ("sit", "stand"):
        dur = rng.uniform(0.9, 1.9)
        drop = rng.uniform(0.40, 0.55)
        lean = rng.uniform(0.10, 0.25)

        def make(name):
            f = frac[name]
            def traj(t):
                u = min_jerk((t - t0) / dur)
                if label == "stand":
                    u = 1.0 - u
                z = f * height - drop * u * (0.6 if name == "knees" else 1.0)
                bump = lean * np.sin(np.pi * np.clip((t - t0) / dur, 0, 1)) * (name in ("head", "torso"))
                back = 0.25 * u * (name == "hips")
                return base[None, :] + (bump - back)[:, None] * fwd[None, :] + np.column_stack([0 * z, 0 * z, z])
            return traj
        return [(make(k), sig[k]) for k in frac]

    if label == "lie":
        dur = rng.uniform(1.6, 3.2)
        bed = rng.uniform(0.45, 0.6)

        def make(name):
            f = frac[name]
            def traj(t):
                u = min_jerk((t - t0) / dur)
                ang = u * np.pi / 2
                seat = bed
                r = (f - 0.52) * height  # distance from hips along the spine
                z = seat + r * np.cos(ang)
                x = r * np.sin(ang)
                if name == "knees":
                    z = seat + 0.0 * u
                    x = -0.3 * u
                return base[None, :] + x[:, None] * fwd[None, :] + np.column_stack([0 * z, 0 * z, z])
            return traj
        return [(make(k), sig[k]) for k in frac]

    if label == "walk":
        speed = rng.uniform(0.6, 1.3)
        dur = rng.uniform(2.0, 4.5)
        step_hz = rng.uniform(1.6, 2.1)

        def make(name):
            f = frac[name]
            def traj(t):
                tau = np.clip(t - t0, 0, dur)
                along = speed * tau
                moving = (t - t0 > 0) & (t - t0 < dur)
                bob = 0.03 * np.sin(2 * np.pi * 2 * step_hz * tau) * moving
                swing = 0.0
                if name == "knees":
                    swing = 0.25 * np.sin(2 * np.pi * step_hz * tau) * moving
                return (base[None, :] + (along + swing)[:, None] * fwd[None, :]
                        + np.column_stack([0 * tau, 0 * tau, f * height + bob]))
            return traj
        return [(make(k), sig[k]) for k in frac]

    if label == "other":
        dur = rng.uniform(1.5, 3.5)
        wave_hz = rng.uniform(1.0, 2.2)
        amp = rng.uniform(0.15, 0.35)
        side = _unit(facing + np.pi / 2)
        pts = [(lambda t, k=k: np.broadcast_to(base + np.array([0, 0, frac[k] * height]), (len(t), 3)), sig[k])
               for k in frac]

        def hand(t):
            moving = (t - t0 > 0) & (t - t0 < dur)
            s = amp * np.sin(2 * np.pi * wave_hz * (t - t0)) * moving
            return base[None, :] + s[:, None] * side[None, :] + np.array([0, 0, 1.4])[None, :]
        return pts + [(hand, 0.012)]

    if label == "pet":
        # The person sits still (breathing) while a small dog crosses the room.
        speed = rng.uniform(1.2, 3.0)
        dur = rng.uniform(1.0, 2.5)
        heading = _unit(rng.uniform(0, 2 * np.pi))
        start = base + np.array([rng.uniform(-1, 1), rng.uniform(-1, 1), 0.0])
        sitting = [(lambda t, k=k: np.broadcast_to(base + np.array([0, 0, frac[k] * height * 0.6]), (len(t), 3)), sig[k])
                   for k in ("head", "torso", "hips")]

        def dog(t):
            tau = np.clip(t - t0, 0, dur)
            bounce = 0.04 * np.abs(np.sin(2 * np.pi * 3.0 * tau))
            return start[None, :] + (speed * tau)[:, None] * heading[None, :] + np.column_stack([0 * tau, 0 * tau, 0.3 + bounce])
        return sitting + [(dog, rng.uniform(0.004, 0.01))]

    raise ValueError(label)


def make_take(label: str, cfg: Config, d: Derived, rng: np.random.Generator, duration_s: float = 9.0):
    phone = np.array([0.0, 0.0, rng.uniform(0.8, 1.8)])
    dist = rng.uniform(1.0, 2.4)
    az = rng.uniform(-0.6, 0.6)
    base = np.array([dist * np.cos(az), dist * np.sin(az), 0.0])
    t0 = rng.uniform(2.0, 2.8)
    scat = [Scatterer(tr, s) for tr, s in body_points(label, rng, base, t0)]
    for _ in range(rng.integers(3, 7)):
        p = rng.uniform([-1, -2, 0], [3.5, 2, 2.2])
        scat.append(Scatterer(static_point(p), rng.uniform(0.02, 0.2)))
    rx = simulate(cfg, d, duration_s, scat, phone=phone,
                  direct_gain=rng.uniform(0.6, 1.5),
                  latency_samples=rng.uniform(0, 5000),
                  noise_std=rng.uniform(1e-4, 4e-4),
                  seed=int(rng.integers(1 << 31)))
    meta = {"label": VARIANTS.get(label, label), "variant": label, "person": f"S{rng.integers(1, 6)}", "placement": "sim",
            "device": "simulator", "synthetic": True, "config_version": cfg["version"],
            "fs": d.fs, "cue_s": t0}
    return rx, meta
