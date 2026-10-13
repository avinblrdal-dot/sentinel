// Per-event features. Mirrors python/sentinel/features.py exactly.
import type { SentinelConfig } from "./config";
import type { EventSpan } from "./events";

export const FEATURE_NAMES = [
  "peak_speed", "p90_speed", "duration_s", "rise_time_s", "stop_time_s",
  "max_energy_db", "post_stillness", "approach_fraction", "peak_accel", "speed_std",
  "scene_change_db",
] as const;

export const SCENE_FLOOR_DB = -50;

export interface MotionSeries {
  energyDb: ArrayLike<number>;
  vPos: ArrayLike<number>;
  vNeg: ArrayLike<number>;
  eApproach: ArrayLike<number>;
  eRecede: ArrayLike<number>;
  hopRate: number;
}

export function median3(x: ArrayLike<number>): Float64Array {
  const y = Float64Array.from(x as ArrayLike<number>);
  for (let i = 1; i < x.length - 1; i++) {
    const a = x[i - 1], b = x[i], c = x[i + 1];
    y[i] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  }
  return y;
}

export function percentileLinear(x: ArrayLike<number>, p: number): number {
  if (x.length === 0) return 0;
  const s = Float64Array.from(x as ArrayLike<number>).sort();
  const pos = (p / 100) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/**
 * Which frames count as "before" and "after" an event, by the sample index
 * one past each frame's end. See scene_windows in features.py.
 */
export function sceneWindow(frameEnd: number, startSample: number, decideSample: number, fs: number, cfg: SentinelConfig): "before" | "after" | null {
  const ev = cfg.events;
  const hi = startSample - ev.scene_gap_s * fs;
  const lo = hi - ev.scene_before_s * fs;
  if (frameEnd >= lo && frameEnd <= hi) return "before";
  if (frameEnd > decideSample - ev.scene_after_s * fs && frameEnd <= decideSample) return "after";
  return null;
}

/**
 * Relative change of the mean echo magnitude per range bin, in dB. Missing
 * data returns 0 dB ("assume it changed") so it can never veto a fall alert.
 */
export function sceneChangeDb(before: ArrayLike<number> | null, after: ArrayLike<number> | null): number {
  if (!before || !after || before.length === 0) return 0;
  let num = 0;
  let den = 0;
  for (let i = 0; i < before.length; i++) {
    num += (after[i] - before[i]) ** 2;
    den += before[i] ** 2;
  }
  if (den <= 0) return 0;
  if (num <= 0) return SCENE_FLOOR_DB;
  return Math.max(10 * Math.log10(num / den), SCENE_FLOOR_DB);
}

export function eventFeatures(ms: MotionSeries, span: EventSpan, cfg: SentinelConfig, sceneDb = 0): Float64Array {
  const ev = cfg.events;
  const rate = ms.hopRate;
  const n = ms.energyDb.length;
  const post = Math.round(ev.post_s * rate);
  const s = span.start;
  const e = Math.min(span.end, n);
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) raw[i] = Math.max(ms.vPos[i], ms.vNeg[i]);
  const speed = median3(raw);
  const seg = speed.subarray(s, e);

  let peak = 0;
  for (const v of seg) peak = Math.max(peak, v);
  if (seg.length === 0) peak = 0;
  const p90 = percentileLinear(seg, 90);
  const duration = (e - s) / rate;

  let riseIdx = s;
  if (peak > 0) for (let i = 0; i < seg.length; i++) if (seg[i] >= 0.8 * peak) { riseIdx = s + i; break; }
  const rise = (riseIdx - s) / rate;

  let lastHi = s;
  if (peak > 0) for (let i = 0; i < seg.length; i++) if (seg[i] >= 0.8 * peak) lastHi = s + i;
  const limit = Math.min(e + post, n);
  let j = lastHi + 1;
  while (j < limit && speed[j] >= 0.3 * peak) j++;
  const stop = (j - lastHi) / rate;

  let maxE = 0;
  if (e > s) {
    maxE = -Infinity;
    for (let i = s; i < e; i++) maxE = Math.max(maxE, ms.energyDb[i]);
  }

  const postLo = e;
  const postHi = Math.min(e + post, n);
  let still = 0;
  if (postHi > postLo) {
    let c = 0;
    for (let i = postLo; i < postHi; i++) if (ms.energyDb[i] < ev.still_db) c++;
    still = c / (postHi - postLo);
  }

  let app = 0;
  let rec = 0;
  for (let i = s; i < e; i++) {
    app += ms.eApproach[i];
    rec += ms.eRecede[i];
  }
  const approach = app + rec > 0 ? app / (app + rec) : 0.5;

  let accel = 0;
  for (let i = s; i < e; i++) {
    const a = Math.max(i - 2, 0);
    const b = Math.min(i + 2, n - 1);
    if (b > a) accel = Math.max(accel, ((speed[b] - speed[a]) * rate) / (b - a));
  }

  let mean = 0;
  for (const v of seg) mean += v;
  mean /= seg.length || 1;
  let varSum = 0;
  for (const v of seg) varSum += (v - mean) ** 2;
  const std = seg.length ? Math.sqrt(varSum / seg.length) : 0;

  return Float64Array.from([peak, p90, duration, rise, stop, maxE, still, approach, accel, std, sceneDb]);
}
