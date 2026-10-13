// The week-one go/no-go tests, run on the phone itself. Same checks as
// python/scripts/feasibility.py ("band" and "raw").
import type { SentinelConfig } from "../dsp/config";
import { derive } from "../dsp/derived";
import { fftPlan } from "../dsp/fft";
import { periodicHann } from "../dsp/respiration";

export interface BandResult {
  chirpSnrDb: number;
  toneSnrDb: number;
  /** Level of the received signal in the chirp band, dB below full scale. */
  levelDbfs: number;
  /** The signal is there but very weak: volume down, or an iPhone earpiece. */
  quiet: boolean;
  /** Sentinel's own audible-band sound over the room's noise, dB. See audibleLeakDb. */
  audibleDb: number;
  /** Louder than the room at the microphone: turn the transmit level down. */
  audible: boolean;
  verdict: "pass" | "marginal" | "fail";
}

/** Below this the speaker is almost certainly not the loudspeaker at full volume. */
export const QUIET_DBFS = -50;

export const AUDIBLE_BAND_HZ: [number, number] = [150, 10000];
export const LEAK_FLOOR_DB = -30;
/** Sentinel's audible sound is louder than the room's own noise, at the microphone. */
export const AUDIBLE_DB = 0;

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
  // Parseval over the band bins gives the band's mean power; Hann loses 1.76 dB.
  let bandPower = 0;
  for (let k = Math.ceil(cfg.chirp.f_start_hz / df); k <= Math.floor(cfg.chirp.f_stop_hz / df); k++) {
    bandPower += re[k] * re[k] + im[k] * im[k];
  }
  const rms = Math.sqrt((2 * bandPower) / (n * n * 0.375));
  const levelDbfs = 20 * Math.log10(rms + 1e-12);
  const audibleDb = audibleLeakDb(samples, d.n, fs);
  return {
    chirpSnrDb, toneSnrDb, levelDbfs, quiet: levelDbfs < QUIET_DBFS,
    audibleDb, audible: audibleDb > AUDIBLE_DB, verdict: verdictOf(worst),
  };
}

/**
 * Can people hear Sentinel? Mirrors python/sentinel/audibility.py, which
 * explains it. In short: whatever the speaker adds to the transmit signal
 * (intermodulation lands at 1-3 kHz) repeats every n samples, so averaging
 * frames separates it from the room's noise. Returns periodic audible-band
 * power over the room's noise in that band, in dB.
 */
export function audibleLeakDb(x: ArrayLike<number>, n: number, fs: number, band = AUDIBLE_BAND_HZ): number {
  const k = Math.floor(x.length / n);
  if (k < 2) throw new Error("need at least two frames");
  const lo = Math.ceil((band[0] * n) / fs);
  const hi = Math.floor((band[1] * n) / fs);
  const width = hi - lo + 1;
  const sumRe = new Float64Array(width);
  const sumIm = new Float64Array(width);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const plan = fftPlan(n);
  const offset = x.length - k * n;
  let each = 0;
  for (let f = 0; f < k; f++) {
    for (let i = 0; i < n; i++) {
      re[i] = x[offset + f * n + i];
      im[i] = 0;
    }
    plan.forward(re, im);
    for (let b = 0; b < width; b++) {
      const r = re[lo + b];
      const m = im[lo + b];
      each += r * r + m * m;
      sumRe[b] += r;
      sumIm[b] += m;
    }
  }
  each /= k;
  let mean = 0;
  for (let b = 0; b < width; b++) mean += (sumRe[b] / k) ** 2 + (sumIm[b] / k) ** 2;
  const noise = Math.max(((each - mean) * k) / (k - 1), 1e-30);
  const periodic = mean - noise / k;
  if (periodic <= 0) return LEAK_FLOOR_DB;
  return Math.max(10 * Math.log10(periodic / noise), LEAK_FLOOR_DB);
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
