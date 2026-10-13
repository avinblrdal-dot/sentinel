// The transmitted frame. Mirrors python/sentinel/waveform.py.
import type { SentinelConfig } from "./config";
import type { Derived } from "./derived";

export function tukey(u: number, alpha: number): number {
  if (alpha <= 0) return 1;
  const edge = alpha / 2;
  if (u < edge) return 0.5 * (1 - Math.cos((2 * Math.PI * u) / alpha));
  if (u > 1 - edge) return 0.5 * (1 - Math.cos((2 * Math.PI * (1 - u)) / alpha));
  return 1;
}

/** Python's np.mod for floats: result has the sign of the divisor. */
function pymod(a: number, b: number): number {
  const r = a % b;
  return r < 0 ? r + b : r;
}

export function chirpAt(t: number, cfg: SentinelConfig, d: Derived): number {
  const { f_start_hz: f0, f_stop_hz: f1, amplitude, taper_fraction } = cfg.chirp;
  const period = d.n / d.fs;
  const tau = pymod(t, period);
  const phase = 2 * Math.PI * (f0 * tau + ((f1 - f0) * tau * tau) / (2 * period));
  return amplitude * tukey(tau / period, taper_fraction) * Math.cos(phase);
}

export function toneAt(t: number, cfg: SentinelConfig, d: Derived): number {
  return cfg.tone.amplitude * Math.cos(2 * Math.PI * d.toneHz * t);
}

export function txAt(t: number, cfg: SentinelConfig, d: Derived): number {
  return chirpAt(t, cfg, d) + toneAt(t, cfg, d);
}

export function txFrame(cfg: SentinelConfig, d: Derived): { frame: Float64Array; chirp: Float64Array } {
  const frame = new Float64Array(d.n);
  const chirp = new Float64Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const t = i / d.fs;
    chirp[i] = chirpAt(t, cfg, d);
    frame[i] = chirp[i] + toneAt(t, cfg, d);
  }
  return { frame, chirp };
}
