// Classifier inference from the JSON written by python/sentinel/model.py.
import { FEATURE_NAMES } from "./features";

export interface SentinelModel {
  format: number;
  classes: string[];
  feature_names: string[];
  mean: number[];
  scale: number[];
  coef: number[][];
  intercept: number[];
  fall_threshold: number;
  training?: { synthetic?: boolean; trained_at?: string; report?: Record<string, unknown> };
}

export function validateModel(m: unknown): SentinelModel {
  const model = m as SentinelModel;
  if (!model || model.format !== 1) throw new Error("unsupported model format");
  if (JSON.stringify(model.feature_names) !== JSON.stringify(FEATURE_NAMES)) {
    throw new Error("model was trained with a different feature set");
  }
  const f = FEATURE_NAMES.length;
  if (model.mean.length !== f || model.scale.length !== f) throw new Error("bad scaler shape");
  if (model.coef.length !== model.classes.length || model.coef.some((r) => r.length !== f)) {
    throw new Error("bad coefficient shape");
  }
  return model;
}

export function predictProba(model: SentinelModel, x: ArrayLike<number>): Float64Array {
  const k = model.classes.length;
  const z = new Float64Array(k);
  for (let c = 0; c < k; c++) {
    let s = model.intercept[c];
    for (let i = 0; i < x.length; i++) s += ((x[i] - model.mean[i]) / model.scale[i]) * model.coef[c][i];
    z[c] = s;
  }
  let max = -Infinity;
  for (const v of z) max = Math.max(max, v);
  let sum = 0;
  for (let c = 0; c < k; c++) {
    z[c] = Math.exp(z[c] - max);
    sum += z[c];
  }
  for (let c = 0; c < k; c++) z[c] /= sum;
  return z;
}
