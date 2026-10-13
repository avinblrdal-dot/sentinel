// Sample-rate-dependent quantities. Mirrors python/sentinel/config.py:Derived;
// web/test/parity.test.ts checks every field against Python's output.
import type { SentinelConfig } from "./config";

export interface Derived {
  fs: number;
  n: number;
  frameRate: number;
  hop: number;
  hopRate: number;
  toneBin: number;
  toneHz: number;
  centerHz: number;
  metersPerLag: number;
  minLag: number;
  maxLag: number;
  lagStride: number;
  dopplerHalfBins: number;
  metersPerSecPerBin: number;
  lags: Int32Array;
}

export function derive(cfg: SentinelConfig, fs: number): Derived {
  const n = cfg.frame_length;
  if (n & (n - 1)) throw new Error(`frame_length must be a power of two, got ${n}`);
  const c = cfg.speed_of_sound_mps;
  const { chirp, tone, ranging, doppler } = cfg;
  if (chirp.f_stop_hz >= fs / 2 || tone.f_hz >= fs / 2) {
    throw new Error(`sample rate ${fs} too low for the configured band`);
  }
  const binHz = fs / n;
  const toneBin = Math.round(tone.f_hz / binHz);
  const toneHz = toneBin * binHz;
  const metersPerLag = c / (2 * fs);
  const stride = ranging.lag_stride;
  const minLag = Math.floor(ranging.min_range_m / metersPerLag / stride) * stride;
  const maxLag = Math.ceil(ranging.max_range_m / metersPerLag / stride) * stride;
  if (maxLag >= n / 2) throw new Error("max_range_m exceeds the unambiguous range of one frame");
  const maxDopplerHz = (2 * doppler.max_speed_mps * toneHz) / c;
  const lags = new Int32Array(Math.floor((maxLag - minLag) / stride) + 1);
  for (let i = 0; i < lags.length; i++) lags[i] = minLag + i * stride;
  return {
    fs,
    n,
    frameRate: fs / n,
    hop: doppler.hop,
    hopRate: fs / doppler.hop,
    toneBin,
    toneHz,
    centerHz: 0.5 * (chirp.f_start_hz + chirp.f_stop_hz),
    metersPerLag,
    minLag,
    maxLag,
    lagStride: stride,
    dopplerHalfBins: Math.ceil(maxDopplerHz / binHz),
    metersPerSecPerBin: (binHz * c) / (2 * toneHz),
    lags,
  };
}
