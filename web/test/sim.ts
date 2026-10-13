// Minimal TypeScript port of python/sentinel/simulate.py for engine tests:
// point scatterers with arbitrary radial-distance functions r(t).
import { CONFIG } from "../src/dsp/config";
import type { Derived } from "../src/dsp/derived";
import { txAt } from "../src/dsp/waveform";

export interface SimScatterer {
  r: (t: number) => number; // distance from phone, meters
  sigma: number;
}

export function simulate(d: Derived, seconds: number, scatterers: SimScatterer[], opts: { latency?: number; noise?: number; seed?: number } = {}): Float32Array {
  const n = Math.round(seconds * d.fs);
  const latency = (opts.latency ?? 0) / d.fs;
  const noise = opts.noise ?? 2e-4;
  let s = opts.seed ?? 1;
  const gauss = () => {
    // Box-Muller on a small LCG: deterministic, fine for a test.
    s = (s * 1103515245 + 12345) % 2147483648;
    const u = (s + 1) / 2147483649;
    s = (s * 1103515245 + 12345) % 2147483648;
    const v = (s + 1) / 2147483649;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const c = CONFIG.speed_of_sound_mps;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / d.fs - latency;
    let x = txAt(t, CONFIG, d);
    for (const sc of scatterers) {
      const r = sc.r(t + latency);
      x += (sc.sigma / (r * r)) * txAt(t - (2 * r) / c, CONFIG, d);
    }
    out[i] = x + noise * gauss();
  }
  return out;
}

export const staticAt = (r: number, sigma: number): SimScatterer => ({ r: () => r, sigma });

export function breathingAt(r0: number, bpm: number, ampM: number, sigma: number, hold?: [number, number]): SimScatterer {
  const f = bpm / 60;
  return {
    sigma,
    r: (t) => {
      const tt = hold && t >= hold[0] && t < hold[1] ? hold[0] : t;
      return r0 + 0.5 * ampM * (1 - Math.cos(2 * Math.PI * f * tt));
    },
  };
}

/** A body part that moves radially from r0 at `speed` m/s between t0 and t1. */
export function moverAt(r0: number, speed: number, t0: number, t1: number, sigma: number): SimScatterer {
  return { sigma, r: (t) => r0 + speed * (Math.min(Math.max(t, t0), t1) - t0) };
}

/** Something that runs in toward the phone and back out, ending where it began. */
export function passerAt(r0: number, speed: number, t0: number, turnS: number, sigma: number): SimScatterer {
  return {
    sigma,
    r: (t) => {
      const u = Math.min(Math.max(t - t0, 0), 2 * turnS);
      return r0 - speed * (u <= turnS ? u : 2 * turnS - u);
    },
  };
}
