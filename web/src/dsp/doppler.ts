// Motion from the Doppler shift of the continuous tone. Mirrors
// python/sentinel/doppler.py (per-phase noise floors, thresholded excess
// energy, power-median speed). See that file for the reasoning.
import type { SentinelConfig } from "./config";
import type { Derived } from "./derived";
import { fftPlan } from "./fft";
import { median, periodicHann } from "./respiration";

export const NO_MOTION_DB = -60;

export interface HopMotion {
  valid: boolean;
  energyDb: number;
  vPos: number;
  vNeg: number;
  eApproach: number;
  eRecede: number;
}

export class DopplerProcessor {
  readonly k: number;
  readonly m: Int32Array;
  private readonly bins: Int32Array;
  private readonly keep: Uint8Array;
  private readonly window: Float64Array;
  private readonly alpha: number;
  private readonly initHops: number;
  private readonly detectLin: number;
  private readonly notch: number;
  private readonly dv: number;
  private readonly phases: number;
  private hopIndex = 0;
  private floors: Float64Array[] | null = null;
  private init: Float64Array[][];
  private readonly re: Float64Array;
  private readonly im: Float64Array;

  constructor(cfg: SentinelConfig, private readonly d: Derived) {
    const dop = cfg.doppler;
    this.k = d.dopplerHalfBins;
    const width = 2 * this.k + 1;
    this.m = new Int32Array(width);
    this.bins = new Int32Array(width);
    this.keep = new Uint8Array(width);
    for (let i = 0; i < width; i++) {
      this.m[i] = i - this.k;
      this.bins[i] = d.toneBin + this.m[i];
      this.keep[i] = Math.abs(this.m[i]) > dop.notch_bins ? 1 : 0;
    }
    this.window = periodicHann(d.n);
    this.phases = Math.max(1, Math.floor(d.n / d.hop));
    this.alpha = 1 - Math.exp(-Math.floor(d.n / d.hop) / (dop.floor_tau_s * d.hopRate));
    this.initHops = Math.max(1, Math.round(dop.floor_init_s * d.hopRate));
    this.detectLin = 10 ** (dop.detect_db / 10);
    this.notch = dop.notch_bins;
    this.dv = d.metersPerSecPerBin;
    this.init = Array.from({ length: this.phases }, () => []);
    this.re = new Float64Array(d.n);
    this.im = new Float64Array(d.n);
  }

  /** Power in the bins around the tone for one n-sample segment. */
  bandPower(segment: ArrayLike<number>): Float64Array {
    const { re, im, window } = this;
    for (let i = 0; i < this.d.n; i++) {
      re[i] = segment[i] * window[i];
      im[i] = 0;
    }
    fftPlan(this.d.n).forward(re, im);
    const out = new Float64Array(this.bins.length);
    for (let i = 0; i < this.bins.length; i++) {
      const b = this.bins[i];
      out[i] = re[b] * re[b] + im[b] * im[b];
    }
    return out;
  }

  private medianSpeed(excess: Float64Array, positive: boolean): number {
    // Walk from the notch outward. Bin index for |m| on each side:
    let total = 0;
    for (let mag = this.notch + 1; mag <= this.k; mag++) total += excess[positive ? this.k + mag : this.k - mag];
    if (total <= 0) return 0;
    let cum = 0;
    for (let mag = this.notch + 1; mag <= this.k; mag++) {
      cum += excess[positive ? this.k + mag : this.k - mag];
      if (cum >= 0.5 * total) return mag * this.dv;
    }
    return this.k * this.dv;
  }

  update(power: Float64Array): HopMotion {
    const phase = this.hopIndex % this.phases;
    this.hopIndex++;
    if (this.floors === null) {
      this.init[phase].push(Float64Array.from(power));
      const minLen = Math.min(...this.init.map((b) => b.length));
      if (minLen * this.phases >= this.initHops) {
        this.floors = this.init.map((rows) => {
          const f = new Float64Array(power.length);
          for (let i = 0; i < power.length; i++) f[i] = median(rows.map((r) => r[i])) + 1e-30;
          return f;
        });
        this.init = Array.from({ length: this.phases }, () => []);
      }
      return { valid: false, energyDb: NO_MOTION_DB, vPos: 0, vNeg: 0, eApproach: 0, eRecede: 0 };
    }

    const floor = this.floors[phase];
    const width = power.length;
    const excess = new Float64Array(width);
    let total = 0;
    let ref = 0;
    let eApproach = 0;
    let eRecede = 0;
    for (let i = 0; i < width; i++) {
      const f = floor[i];
      const detected = power[i] > f * this.detectLin;
      excess[i] = detected ? (power[i] - f) / f : 0;
      const rate = detected ? this.alpha * 0.1 : this.alpha;
      floor[i] = Math.max(f + rate * (power[i] - f), 1e-30);
      if (this.keep[i]) {
        total += excess[i];
        ref += 1;
      }
      if (this.m[i] > this.notch) eApproach += excess[i];
      if (this.m[i] < -this.notch) eRecede += excess[i];
    }
    const energyDb = total > 0 ? Math.max(10 * Math.log10(total / ref), NO_MOTION_DB) : NO_MOTION_DB;
    return {
      valid: true,
      energyDb,
      vPos: this.medianSpeed(excess, true),
      vNeg: this.medianSpeed(excess, false),
      eApproach,
      eRecede,
    };
  }
}
