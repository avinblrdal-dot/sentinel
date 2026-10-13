// Breathing from the phase of one range bin. Mirrors
// python/sentinel/respiration.py, which documents the method.
import type { SentinelConfig } from "./config";
import type { Derived } from "./derived";
import { fftPlan } from "./fft";
import { eig2, eig3, majorAxis2, solve3 } from "./linalg";

export function periodicHann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
  return w;
}

/** DFT bins (both signs) whose |frequency| falls in the breathing band. */
export function bandBins(t: number, frameRate: number, minBpm: number, maxBpm: number): Int32Array {
  const out: number[] = [];
  for (let k = 0; k < t; k++) {
    const signed = k <= Math.floor(t / 2) ? k : k - t;
    const f = (Math.abs(signed) * frameRate) / t;
    if (f >= minBpm / 60 && f <= maxBpm / 60) out.push(k);
  }
  return Int32Array.from(out);
}

/**
 * Precomputed DFT basis for one window length, reused across all lags and
 * across updates while the window length stays the same.
 */
export class BandEnergy {
  readonly t: number;
  private readonly hann: Float64Array;
  private readonly bins: Int32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly zr: Float64Array;
  private readonly zi: Float64Array;

  constructor(t: number, frameRate: number, minBpm: number, maxBpm: number) {
    this.t = t;
    this.hann = periodicHann(t);
    this.bins = bandBins(t, frameRate, minBpm, maxBpm);
    this.cos = new Float64Array(this.bins.length * t);
    this.sin = new Float64Array(this.bins.length * t);
    for (let b = 0; b < this.bins.length; b++) {
      for (let i = 0; i < t; i++) {
        const ang = (-2 * Math.PI * this.bins[b] * i) / t;
        this.cos[b * t + i] = Math.cos(ang);
        this.sin[b * t + i] = Math.sin(ang);
      }
    }
    this.zr = new Float64Array(t);
    this.zi = new Float64Array(t);
  }

  /** [energy in band, total non-DC energy] for one lag's complex series. */
  compute(re: ArrayLike<number>, im: ArrayLike<number>): [number, number] {
    const t = this.t;
    let mr = 0;
    let mi = 0;
    for (let i = 0; i < t; i++) {
      mr += re[i];
      mi += im[i];
    }
    mr /= t;
    mi /= t;
    let sumR = 0;
    let sumI = 0;
    let energy = 0;
    for (let i = 0; i < t; i++) {
      const w = this.hann[i];
      const a = (re[i] - mr) * w;
      const b = (im[i] - mi) * w;
      this.zr[i] = a;
      this.zi[i] = b;
      sumR += a;
      sumI += b;
      energy += a * a + b * b;
    }
    let inBand = 0;
    for (let k = 0; k < this.bins.length; k++) {
      let xr = 0;
      let xi = 0;
      const off = k * t;
      for (let i = 0; i < t; i++) {
        const c = this.cos[off + i];
        const s = this.sin[off + i];
        xr += this.zr[i] * c - this.zi[i] * s;
        xi += this.zr[i] * s + this.zi[i] * c;
      }
      inBand += xr * xr + xi * xi;
    }
    // Parseval: sum_k |X_k|^2 = t * sum |x|^2; subtract the DC bin.
    const total = t * energy - (sumR * sumR + sumI * sumI);
    return [inBand, total + 1e-30];
  }
}

export function presenceDb(inBand: ArrayLike<number>, j: number): number {
  const med = median(Array.from(inBand));
  return med > 0 ? 10 * Math.log10(inBand[j] / med) : 0;
}

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

export interface CircleFit {
  cx: number;
  cy: number;
  radius: number;
  arc: number;
  ok: boolean;
}

/** Kasa algebraic circle fit with the same validity rules as Python. */
export function circleFit(re: ArrayLike<number>, im: ArrayLike<number>): CircleFit {
  const n = re.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += re[i];
    my += im[i];
  }
  mx /= n;
  my /= n;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  let ss = 0;
  for (let i = 0; i < n; i++) {
    x[i] = re[i] - mx;
    y[i] = im[i] - my;
    ss += x[i] * x[i] + y[i] * y[i];
  }
  const scale = Math.sqrt(ss / n) + 1e-30;
  const ata = new Float64Array(9);
  const atb = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    x[i] /= scale;
    y[i] /= scale;
    const row = [x[i], y[i], 1];
    const b = -(x[i] * x[i] + y[i] * y[i]);
    for (let r = 0; r < 3; r++) {
      atb[r] += row[r] * b;
      for (let c = 0; c < 3; c++) ata[r * 3 + c] += row[r] * row[c];
    }
  }
  const fail: CircleFit = { cx: mx, cy: my, radius: 0, arc: 0, ok: false };
  const [lo, , hi] = eig3(ata);
  if (lo <= 0 || hi / lo > 1e10) return fail;
  const [dd, ee, ff] = solve3(ata, atb);
  const cx = -dd / 2;
  const cy = -ee / 2;
  const r2 = cx * cx + cy * cy - ff;
  if (r2 <= 0) return fail;
  const radius = Math.sqrt(r2);
  let radialSq = 0;
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(x[i] - cx, y[i] - cy) - radius;
    radialSq += d * d;
    sx += x[i];
    sy += y[i];
  }
  const ax = sx / n;
  const ay = sy / n;
  for (let i = 0; i < n; i++) {
    const u = x[i] - ax;
    const v = y[i] - ay;
    sxx += u * u;
    sxy += u * v;
    syy += v * v;
  }
  const [lineRes] = eig2(sxx / (n - 1), sxy / (n - 1), syy / (n - 1)); // np.cov uses n - 1
  const circleRes = radialSq / n;
  const ringOk = Math.sqrt(circleRes) < 0.2 * radius;
  const curved = circleRes < 0.5 * lineRes;
  const ccx = cx * scale + mx;
  const ccy = cy * scale + my;
  const ang = new Float64Array(n);
  for (let i = 0; i < n; i++) ang[i] = Math.atan2(im[i] - ccy, re[i] - ccx);
  unwrapInPlace(ang);
  let amin = Infinity;
  let amax = -Infinity;
  for (const a of ang) {
    amin = Math.min(amin, a);
    amax = Math.max(amax, a);
  }
  return { cx: ccx, cy: ccy, radius: radius * scale, arc: amax - amin, ok: ringOk && curved && radius < 50 };
}

/** numpy.unwrap with the default discontinuity of pi. */
export function unwrapInPlace(p: Float64Array): void {
  let correction = 0;
  for (let i = 1; i < p.length; i++) {
    const raw = p[i] + correction;
    const d = raw - p[i - 1];
    if (Math.abs(d) >= Math.PI) {
      const twoPi = 2 * Math.PI;
      let dd = (((d + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
      if (dd === -Math.PI && d > 0) dd = Math.PI;
      correction += dd - d;
      p[i] = raw + (dd - d);
    } else {
      p[i] = raw;
    }
  }
}

/** Principal-axis projection, the small-arc fallback. Unscaled. */
export function pcaProjection(re: ArrayLike<number>, im: ArrayLike<number>): Float64Array {
  const n = re.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += re[i];
    my += im[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const u = re[i] - mx;
    const v = im[i] - my;
    sxx += u * u;
    sxy += u * v;
    syy += v * v;
  }
  let [ax, ay] = majorAxis2(sxx, sxy, syy);
  if (ax < 0) {
    ax = -ax;
    ay = -ay;
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = (re[i] - mx) * ax + (im[i] - my) * ay;
  return out;
}

export function displacement(
  re: ArrayLike<number>, im: ArrayLike<number>, d: Derived, c: number,
): { disp: Float64Array; calibrated: boolean; fit: CircleFit } {
  const fit = circleFit(re, im);
  if (!fit.ok) return { disp: pcaProjection(re, im), calibrated: false, fit };
  const n = re.length;
  const phi = new Float64Array(n);
  for (let i = 0; i < n; i++) phi[i] = Math.atan2(im[i] - fit.cy, re[i] - fit.cx);
  unwrapInPlace(phi);
  const k = -c / (4 * Math.PI * d.centerHz);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    phi[i] *= k;
    mean += phi[i];
  }
  mean /= n;
  for (let i = 0; i < n; i++) phi[i] -= mean;
  return { disp: phi, calibrated: true, fit };
}

export function detrend(x: ArrayLike<number>): Float64Array {
  const n = x.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const t = i - (n - 1) / 2;
    num += t * x[i];
    den += t * t;
  }
  const slope = num / (den || 1);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = x[i] - mean - slope * (i - (n - 1) / 2);
  return out;
}

export function estimateRate(
  disp: ArrayLike<number>, frameRate: number, minBpm: number, maxBpm: number,
  nfft: number, halfwidthHz: number,
): { bpm: number; confidence: number } {
  const x = detrend(disp);
  const w = periodicHann(x.length);
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  for (let i = 0; i < Math.min(x.length, nfft); i++) re[i] = x[i] * w[i];
  fftPlan(nfft).forward(re, im);
  const spec = new Float64Array(nfft);
  for (let k = 0; k < nfft; k++) spec[k] = re[k] * re[k] + im[k] * im[k];
  const df = frameRate / nfft;
  const kLo = Math.ceil(minBpm / 60 / df);
  const kHi = Math.floor(maxBpm / 60 / df);
  let total = 0;
  for (let k = 1; k <= kHi; k++) total += spec[k];
  let bandSum = 0;
  let best = kLo;
  for (let k = kLo; k <= kHi; k++) {
    bandSum += spec[k];
    if (spec[k] > spec[best]) best = k;
  }
  if (total <= 0 || bandSum <= 0) return { bpm: 0, confidence: 0 };
  let delta = 0;
  if (best > kLo && best < kHi) {
    const y0 = spec[best - 1], y1 = spec[best], y2 = spec[best + 1];
    const den = y0 - 2 * y1 + y2;
    if (den !== 0) delta = (0.5 * (y0 - y2)) / den;
  }
  const hw = Math.round(halfwidthHz / df);
  let peak = 0;
  for (let k = Math.max(best - hw, kLo); k <= Math.min(best + hw, kHi); k++) peak += spec[k];
  return { bpm: (best + delta) * df * 60, confidence: peak / total };
}

/** Causal moving RMS of the locally de-meaned signal (same as Python). */
export function movingRms(x: ArrayLike<number>, win: number): Float64Array {
  const n = x.length;
  const c1 = new Float64Array(n + 1);
  const c2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    c1[i + 1] = c1[i] + x[i];
    c2[i + 1] = c2[i] + x[i] * x[i];
  }
  const out = new Float64Array(n);
  for (let i = 1; i <= n; i++) {
    const start = Math.max(i - win, 0);
    const cnt = i - start;
    const m1 = (c1[i] - c1[start]) / cnt;
    const m2 = (c2[i] - c2[start]) / cnt;
    out[i - 1] = Math.sqrt(Math.max(m2 - m1 * m1, 0));
  }
  return out;
}

export interface PauseEvent {
  startS: number;
  endS: number;
}

/** Streaming breathing-pause detector. See the Python docstring. */
export class PauseDetector {
  private readonly history: number[] = [];
  private t = 0;
  private belowSince: number | null = null;
  inEvent = false;
  readonly events: PauseEvent[] = [];
  private readonly r: SentinelConfig["respiration"];

  constructor(cfg: SentinelConfig, private readonly rateHz: number) {
    this.r = cfg.respiration;
  }

  get onsetLagS(): number {
    return this.r.amp_window_s * (1 - this.r.pause_ratio ** 2);
  }

  get offsetLagS(): number {
    return this.r.amp_window_s * this.r.recover_ratio ** 2;
  }

  /** Seconds since the current pause began, or null. */
  pauseStartedAt(): number | null {
    return this.belowSince;
  }

  get now(): number {
    return this.t;
  }

  baseline(): number | null {
    const need = Math.trunc(this.r.warmup_s * this.rateHz);
    if (this.history.length < need) return null;
    const keep = Math.trunc(this.r.baseline_s * this.rateHz);
    return median(this.history.slice(-keep));
  }

  /**
   * Feed one amplitude sample. `valid` means "present and not moving", never
   * "rate is confident" (a pause destroys rate confidence). Motion during a
   * pause ends it. `t` is the caller's clock; omitted, updates are counted.
   */
  update(amp: number, valid = true, t?: number): PauseEvent | null {
    const dt = 1 / this.rateHz;
    this.t = t === undefined ? this.t + dt : t;
    const base = this.baseline();
    let done: PauseEvent | null = null;
    if (base === null || base <= 0) {
      if (valid) this.history.push(amp);
      this.belowSince = null;
      this.inEvent = false;
      return null;
    }
    if (!valid) {
      if (this.inEvent && this.belowSince !== null) {
        done = { startS: this.belowSince, endS: this.t - dt };
        this.events.push(done);
      }
      this.belowSince = null;
      this.inEvent = false;
      return done;
    }
    if (this.belowSince === null) {
      if (amp < this.r.pause_ratio * base) this.belowSince = this.t - dt - this.onsetLagS;
      else this.history.push(amp);
    } else if (amp > this.r.recover_ratio * base) {
      if (this.inEvent) {
        done = { startS: this.belowSince, endS: this.t - dt - this.offsetLagS };
        this.events.push(done);
      }
      this.belowSince = null;
      this.inEvent = false;
      this.history.push(amp);
    } else if (this.t - this.belowSince >= this.r.pause_min_s) {
      this.inEvent = true;
    }
    // Bound memory: only baseline_s of history is ever read.
    const cap = Math.trunc(this.r.baseline_s * this.rateHz) * 2;
    if (this.history.length > cap) this.history.splice(0, this.history.length - cap);
    return done;
  }
}
