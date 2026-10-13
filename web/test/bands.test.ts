import { describe, expect, it } from "vitest";
import { bandTest } from "../src/audio/diagnostics";
import { BAND_ORDER, withBand } from "../src/dsp/bands";
import { CONFIG } from "../src/dsp/config";
import { derive } from "../src/dsp/derived";
import { txFrame } from "../src/dsp/waveform";
import { fixture } from "./helpers";

describe("frequency bands", () => {
  const want = fixture("derived");
  it.each(BAND_ORDER)("%s band derives the same parameters as Python", (band) => {
    const got = derive(withBand(CONFIG, band), 48000);
    const w = want[`${band}@48000`];
    expect(got.toneBin).toBe(w.tone_bin);
    expect(got.toneHz).toBeCloseTo(w.tone_hz, 9);
    expect(got.centerHz).toBeCloseTo(w.center_hz, 9);
    expect(got.dopplerHalfBins).toBe(w.doppler_half_bins);
  });

  it("does not mutate the shared config", () => {
    withBand(CONFIG, "low");
    expect(CONFIG.chirp.f_start_hz).toBe(18000);
  });
});

describe("phone check signal level", () => {
  it("measures the received band level to within 1.5 dB", () => {
    const cfg = withBand(CONFIG, "standard");
    const d = derive(cfg, 48000);
    const { chirp } = txFrame(cfg, d);
    const reps = 40;
    const x = new Float32Array(d.n * reps);
    for (let r = 0; r < reps; r++) x.set(Float32Array.from(chirp), r * d.n);
    let ss = 0;
    for (const v of chirp) ss += v * v;
    const trueDb = 20 * Math.log10(Math.sqrt(ss / chirp.length));
    for (const gain of [1, 0.003]) {
      const scaled = x.map((v) => v * gain);
      const r = bandTest(scaled, 48000, cfg);
      expect(Math.abs(r.levelDbfs - (trueDb + 20 * Math.log10(gain)))).toBeLessThan(1.5);
      expect(r.quiet).toBe(gain < 0.01);
    }
  });
});
