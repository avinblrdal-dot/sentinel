// The convolutional fall network, running on the phone. Mirrors
// forward_numpy and event_window in python/sentinel/nn.py, which explains the
// design; test/parity.test.ts holds the two to ~1e-9.
import type { SentinelConfig } from "./config";

export const NN_CHANNELS = ["energy_db", "v_approach", "v_recede", "log_e_approach", "log_e_recede"] as const;
/** What an empty, still room reads as, per channel. */
const QUIET = [-60, 0, 0, 0, 0];

type Matrix = number[][];
type Tensor3 = number[][][];

export interface SentinelNetwork {
  format: number;
  classes: string[];
  channels: string[];
  mean: number[];
  scale: number[];
  scene_mean: number;
  scene_scale: number;
  weights: {
    "conv1.weight": Tensor3; "conv1.bias": number[];
    "conv2.weight": Tensor3; "conv2.bias": number[];
    "conv3.weight": Tensor3; "conv3.bias": number[];
    "fc1.weight": Matrix; "fc1.bias": number[];
    "fc2.weight": Matrix; "fc2.bias": number[];
  };
  n_weights: number;
  fall_threshold: number;
  ensemble_threshold: number;
  training?: { synthetic?: boolean; trained_at?: string; epochs?: number };
}

export function validateNetwork(m: unknown): SentinelNetwork {
  const n = m as SentinelNetwork;
  if (!n || n.format !== 1) throw new Error("unsupported network format");
  if (JSON.stringify(n.channels) !== JSON.stringify(NN_CHANNELS)) throw new Error("network expects different inputs");
  const w = n.weights;
  if (!w || w["conv1.weight"]?.[0]?.length !== NN_CHANNELS.length) throw new Error("bad first layer");
  if (w["fc2.weight"]?.length !== n.classes.length) throw new Error("bad output layer");
  if (w["fc1.weight"]?.[0]?.length !== 2 * w["conv3.weight"].length + 1) throw new Error("bad dense layer");
  return n;
}

export interface Window {
  pre: number;
  length: number;
  down: number;
}

export function windowSpec(cfg: SentinelConfig, hopRate: number): Window {
  const down = cfg.nn.downsample;
  const length = Math.floor(Math.round(cfg.nn.window_s * hopRate) / down) * down;
  return { pre: Math.round(cfg.nn.pre_s * hopRate), length, down };
}

export interface MotionChannels {
  energyDb: ArrayLike<number>;
  vPos: ArrayLike<number>;
  vNeg: ArrayLike<number>;
  eApproach: ArrayLike<number>;
  eRecede: ArrayLike<number>;
}

/**
 * The network's input for one event: 5 channels x (length / down) steps.
 * `start` is the event's first hop and `available` one past the last hop the
 * app has when it decides. Hops outside [0, available) read as a quiet room.
 */
export function eventWindow(ms: MotionChannels, start: number, available: number, cfg: SentinelConfig, w: Window): Float64Array[] {
  const src = [ms.energyDb, ms.vPos, ms.vNeg, ms.eApproach, ms.eRecede];
  const total = ms.energyDb.length;
  const lo = start - w.pre;
  const [clipLo, clipHi] = cfg.nn.energy_clip_db;
  const steps = w.length / w.down;
  const out: Float64Array[] = [];
  for (let c = 0; c < 5; c++) {
    const row = new Float64Array(steps);
    for (let s = 0; s < steps; s++) {
      let sum = 0;
      for (let j = 0; j < w.down; j++) {
        const hop = lo + s * w.down + j;
        let v = hop >= 0 && hop < available && hop < total ? src[c][hop] : QUIET[c];
        if (c === 0) v = Math.min(Math.max(v, clipLo), clipHi);
        else if (c >= 3) v = Math.log1p(Math.max(v, 0));
        sum += v;
      }
      row[s] = sum / w.down;
    }
    out.push(row);
  }
  return out;
}

/** 1-D convolution with zero padding that keeps the length. */
function convSame(x: Float64Array[], w: Tensor3, b: number[]): Float64Array[] {
  const t = x[0].length;
  const k = w[0][0].length;
  const p = Math.floor(k / 2);
  return w.map((filters, o) => {
    const acc = new Float64Array(t).fill(b[o]);
    for (let i = 0; i < filters.length; i++) {
      const xi = x[i];
      const fi = filters[i];
      for (let j = 0; j < k; j++) {
        const wij = fi[j];
        const off = j - p;
        const from = Math.max(0, -off);
        const to = Math.min(t, t - off);
        for (let n = from; n < to; n++) acc[n] += wij * xi[n + off];
      }
    }
    return acc;
  });
}

const relu = (x: Float64Array[]) => x.map((r) => r.map((v) => (v > 0 ? v : 0)));

function pool2(x: Float64Array[]): Float64Array[] {
  return x.map((r) => {
    const out = new Float64Array(Math.floor(r.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = Math.max(r[2 * i], r[2 * i + 1]);
    return out;
  });
}

function dense(w: Matrix, b: number[], h: ArrayLike<number>): Float64Array {
  return Float64Array.from(w, (row, o) => {
    let s = b[o];
    for (let i = 0; i < row.length; i++) s += row[i] * h[i];
    return s;
  });
}

/** Class probabilities for one event. */
export function predictNetwork(net: SentinelNetwork, x: Float64Array[], sceneDb: number): Float64Array {
  const W = net.weights;
  let z: Float64Array[] = x.map((row, c) => row.map((v) => (v - net.mean[c]) / net.scale[c]));
  z = pool2(relu(convSame(z, W["conv1.weight"], W["conv1.bias"])));
  z = pool2(relu(convSame(z, W["conv2.weight"], W["conv2.bias"])));
  z = relu(convSame(z, W["conv3.weight"], W["conv3.bias"]));
  const feats: number[] = [];
  for (const r of z) feats.push(r.reduce((a, v) => a + v, 0) / r.length);
  for (const r of z) feats.push(r.reduce((a, v) => Math.max(a, v), -Infinity));
  feats.push((sceneDb - net.scene_mean) / net.scene_scale);
  const h = dense(W["fc1.weight"], W["fc1.bias"], feats).map((v) => (v > 0 ? v : 0));
  const logits = dense(W["fc2.weight"], W["fc2.bias"], h);
  let max = -Infinity;
  for (const v of logits) max = Math.max(max, v);
  let sum = 0;
  const p = logits.map((v) => {
    const e = Math.exp(v - max);
    sum += e;
    return e;
  });
  return p.map((v) => v / sum);
}
