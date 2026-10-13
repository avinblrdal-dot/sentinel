// The week-one go/no-go tests, run on the phone itself. Same checks as
// python/scripts/feasibility.py ("band" and "raw").
import type { SentinelConfig } from "../dsp/config";
import { derive } from "../dsp/derived";
import { fftPlan } from "../dsp/fft";
import { periodicHann } from "../dsp/respiration";

export interface BandResult {
  chirpSnrDb: number;
  toneSnrDb: number;
  verdict: "pass" | "marginal" | "fail";
}

export interface RawResult {
  drift: number;
  variation: number;
  verdict: "pass" | "fail";
}

const verdictOf = (snr: number) => (snr > 15 ? "pass" : snr > 6 ? "marginal" : "fail");

/** SNR of the chirp band and tone over the 14-17 kHz floor. */
export function bandTest(samples: Float32Array, fs: number, cfg: SentinelConfig): BandResult {
  const n = 1 << Math.floor(Math.log2(Math.min(samples.length, 1 << 16)));
  const x = samples.subarray(samples.length - n);
  const w = periodicHann(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[i] * w[i];
  fftPlan(n).forward(re, im);
  const d = derive(cfg, fs);
  const df = fs / n;
  const mean = (lo: number, hi: number) => {
    let s = 0;
    let c = 0;
    for (let k = Math.ceil(lo / df); k <= Math.floor(hi / df); k++) {
      s += re[k] * re[k] + im[k] * im[k];
      c++;
    }
    return s / Math.max(c, 1);
  };
  let tone = 0;
  for (let k = Math.round((d.toneHz - 5) / df); k <= Math.round((d.toneHz + 5) / df); k++) {
    tone = Math.max(tone, re[k] * re[k] + im[k] * im[k]);
  }
  const floor = mean(14000, 17000);
  const chirpSnrDb = 10 * Math.log10(mean(cfg.chirp.f_start_hz, cfg.chirp.f_stop_hz) / floor);
  const toneSnrDb = 10 * Math.log10(tone / floor);
  const worst = Math.min(chirpSnrDb, toneSnrDb);
  return { chirpSnrDb, toneSnrDb, verdict: verdictOf(worst) };
}

/** Is something adjusting the capture level over time (AGC)? */
export function rawPathTest(samples: Float32Array, fs: number, cfg: SentinelConfig): RawResult {
  const n = derive(cfg, fs).n;
  const frames = Math.floor(samples.length / n);
  const amps: number[] = [];
  for (let f = 5; f < frames; f++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Math.abs(samples[f * n + i]);
    amps.push(s / n);
  }
  const max = Math.max(...amps);
  const a = amps.map((v) => v / max);
  const avg = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
  const drift = avg(a.slice(0, 10)) - avg(a.slice(-10));
  const m = avg(a);
  const variation = Math.sqrt(avg(a.map((v) => (v - m) ** 2))) / m;
  return { drift, variation, verdict: Math.abs(drift) < 0.15 && variation < 0.15 ? "pass" : "fail" };
}
