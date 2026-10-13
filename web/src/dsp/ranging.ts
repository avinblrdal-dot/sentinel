// Range profiles from the chirp channel. Mirrors python/sentinel/ranging.py,
// which explains the weighted, whitened analytic correlation in detail.
import type { SentinelConfig } from "./config";
import type { Derived } from "./derived";
import { fftPlan } from "./fft";
import { txFrame } from "./waveform";

export function referenceSpectrum(cfg: SentinelConfig, d: Derived): { re: Float64Array; im: Float64Array } {
  const n = d.n;
  const { chirp } = txFrame(cfg, d);
  const sr = Float64Array.from(chirp);
  const si = new Float64Array(n);
  fftPlan(n).forward(sr, si);
  const { f_start_hz: f0, f_stop_hz: f1 } = cfg.chirp;
  const inBand = (k: number) => {
    const f = (k * d.fs) / n;
    return f >= f0 && f <= f1 && k < n / 2;
  };
  let maxPower = 0;
  for (let k = 0; k < n; k++) if (inBand(k)) maxPower = Math.max(maxPower, sr[k] * sr[k] + si[k] * si[k]);
  const eps = 1e-3 * maxPower;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    if (!inBand(k)) continue;
    const u = ((k * d.fs) / n - f0) / (f1 - f0);
    const w = 0.5 * (1 - Math.cos(2 * Math.PI * u));
    const g = (2 * w) / (sr[k] * sr[k] + si[k] * si[k] + eps);
    re[k] = g * sr[k]; // conj(S) = (sr, -si)
    im[k] = -g * si[k];
  }
  return { re, im };
}

export class RangeProcessor {
  private readonly ref: { re: Float64Array; im: Float64Array };
  private readonly re: Float64Array;
  private readonly im: Float64Array;

  constructor(cfg: SentinelConfig, private readonly d: Derived) {
    this.ref = referenceSpectrum(cfg, d);
    this.re = new Float64Array(d.n);
    this.im = new Float64Array(d.n);
  }

  /**
   * Complex profile of one n-sample frame over all n lags. The returned
   * buffers are reused on the next call; copy what you need.
   */
  profile(frame: ArrayLike<number>): { re: Float64Array; im: Float64Array } {
    const { n } = this.d;
    const { re, im, ref } = this;
    for (let i = 0; i < n; i++) {
      re[i] = frame[i];
      im[i] = 0;
    }
    const fft = fftPlan(n);
    fft.forward(re, im);
    for (let k = 0; k < n; k++) {
      const a = re[k];
      const b = im[k];
      re[k] = a * ref.re[k] - b * ref.im[k];
      im[k] = a * ref.im[k] + b * ref.re[k];
    }
    fft.inverse(re, im);
    return { re, im };
  }
}

/** Accumulates profiles during calibration and finds the direct path. */
export class DirectPathFinder {
  private readonly sumRe: Float64Array;
  private readonly sumIm: Float64Array;
  frames = 0;

  constructor(n: number) {
    this.sumRe = new Float64Array(n);
    this.sumIm = new Float64Array(n);
  }

  add(p: { re: Float64Array; im: Float64Array }): void {
    for (let i = 0; i < this.sumRe.length; i++) {
      this.sumRe[i] += p.re[i];
      this.sumIm[i] += p.im[i];
    }
    this.frames++;
  }

  /** Lag of the strongest average return (Python: find_direct_path). */
  lag(): number {
    let best = 0;
    let bestMag = -1;
    for (let i = 0; i < this.sumRe.length; i++) {
      const m = this.sumRe[i] * this.sumRe[i] + this.sumIm[i] * this.sumIm[i];
      if (m > bestMag) {
        bestMag = m;
        best = i;
      }
    }
    return best;
  }
}
