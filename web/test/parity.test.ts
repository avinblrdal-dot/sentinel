// Pins the TypeScript port to the Python reference implementation using
// fixtures from python/scripts/export_fixtures.py. If an algorithm changes,
// change it in both places and regenerate the fixtures.
import { describe, expect, it } from "vitest";
import { audibleLeakDb } from "../src/audio/diagnostics";
import { CONFIG } from "../src/dsp/config";
import { derive } from "../src/dsp/derived";
import { DopplerProcessor } from "../src/dsp/doppler";
import { segment } from "../src/dsp/events";
import { eventFeatures, sceneChangeDb, sceneWindow } from "../src/dsp/features";
import { predictProba, validateModel } from "../src/dsp/model";
import { eventWindow, predictNetwork, validateNetwork, windowSpec } from "../src/dsp/nn";
import { RangeProcessor } from "../src/dsp/ranging";
import {
  BandEnergy, circleFit, displacement, estimateRate, movingRms, PauseDetector, presenceDb,
} from "../src/dsp/respiration";
import { txFrame } from "../src/dsp/waveform";
import { expectClose, fixture } from "./helpers";
import modelJson from "../public/model.json";
import nnJson from "../public/nn.json";

const d = derive(CONFIG, 48000);

describe("derived parameters", () => {
  const want = fixture("derived");
  it.each(["44100", "48000"])("match Python at %s Hz", (fs) => {
    const got = derive(CONFIG, Number(fs));
    const w = want[fs];
    expect(got.n).toBe(w.n);
    expect(got.toneBin).toBe(w.tone_bin);
    expect(got.toneHz).toBeCloseTo(w.tone_hz, 9);
    expect(got.minLag).toBe(w.min_lag);
    expect(got.maxLag).toBe(w.max_lag);
    expect(got.dopplerHalfBins).toBe(w.doppler_half_bins);
    expect(got.metersPerLag).toBeCloseTo(w.meters_per_lag, 15);
    expect(got.metersPerSecPerBin).toBeCloseTo(w.meters_per_sec_per_bin, 15);
    expect(got.hopRate).toBeCloseTo(w.hop_rate, 12);
  });
});

describe("waveform", () => {
  it("transmit frame matches Python sample for sample", () => {
    const w = fixture("waveform");
    const { frame, chirp } = txFrame(CONFIG, d);
    expectClose(frame, w.frame, 1e-9, 1e-12);
    expectClose(chirp, w.chirp, 1e-9, 1e-12);
  });
});

describe("respiration", () => {
  const r = fixture("respiration");
  const rc = CONFIG.respiration;

  it("range profile of one frame", () => {
    const p = new RangeProcessor(CONFIG, d).profile(r.rx_frame);
    const k = r.profile_frame0.re.length;
    expectClose(p.re.subarray(0, k), r.profile_frame0.re, 1e-7, 1e-9);
    expectClose(p.im.subarray(0, k), r.profile_frame0.im, 1e-7, 1e-9);
  });

  it("band energy per lag", () => {
    const t = r.z.re[0].length;
    const be = new BandEnergy(t, d.frameRate, rc.min_bpm, rc.max_bpm);
    const gotIn: number[] = [];
    const gotTot: number[] = [];
    for (let c = 0; c < r.z_cols.length; c++) {
      const [e, total] = be.compute(r.z.re[c], r.z.im[c]);
      gotIn.push(e);
      gotTot.push(total);
    }
    expectClose(gotIn, r.z_cols.map((j: number) => r.in_band[j]), 1e-7);
    expectClose(gotTot, r.z_cols.map((j: number) => r.total[j]), 1e-7);
  });

  it("presence and chosen lag", () => {
    const score = r.in_band.map((e: number, i: number) => (e * e) / r.total[i]);
    const best = score.indexOf(Math.max(...score));
    expect(best).toBe(r.chosen);
    expect(presenceDb(r.in_band, r.chosen)).toBeCloseTo(r.presence_db, 9);
  });

  it("circle fit, displacement, rate", () => {
    const col = r.z_cols.indexOf(r.chosen);
    const re = r.z.re[col];
    const im = r.z.im[col];
    const fit = circleFit(re, im);
    expect(fit.ok).toBe(r.circle.ok);
    expect(fit.cx).toBeCloseTo(r.circle.center[0], 6);
    expect(fit.cy).toBeCloseTo(r.circle.center[1], 6);
    const { disp, calibrated } = displacement(re, im, d, CONFIG.speed_of_sound_mps);
    expect(calibrated).toBe(r.calibrated);
    expectClose(disp, r.displacement, 1e-6, 1e-12);
    const { bpm, confidence } = estimateRate(disp, d.frameRate, rc.min_bpm, rc.max_bpm, rc.rate_nfft, rc.peak_halfwidth_hz);
    expect(bpm).toBeCloseTo(r.bpm, 6);
    expect(confidence).toBeCloseTo(r.confidence, 6);
    expectClose(movingRms(disp, Math.trunc(rc.amp_window_s * d.frameRate)), r.amp, 1e-6, 1e-12);
  });

  it("pause detector", () => {
    const det = new PauseDetector(CONFIG, 1);
    const events: number[][] = [];
    for (const v of r.pause_trace) {
      const e = det.update(v);
      if (e) events.push([e.startS, e.endS]);
    }
    expect(events.length).toBe(r.pause_events.length);
    events.forEach((e, i) => {
      expect(e[0]).toBeCloseTo(r.pause_events[i][0], 9);
      expect(e[1]).toBeCloseTo(r.pause_events[i][1], 9);
    });
  });
});

describe("doppler, events, features", () => {
  const f = fixture("doppler");

  it("band power of one segment", () => {
    expectClose(new DopplerProcessor(CONFIG, d).bandPower(f.segment), f.segment_power, 1e-7, 1e-20);
  });

  it("per-hop motion recurrence", () => {
    const proc = new DopplerProcessor(CONFIG, d);
    const rows = f.power.map((p: number[]) => proc.update(Float64Array.from(p)));
    expect(rows.map((x: any) => x.valid)).toEqual(f.valid);
    expectClose(rows.map((x: any) => x.energyDb), f.energy_db, 1e-7, 1e-9);
    expectClose(rows.map((x: any) => x.vPos), f.v_pos, 1e-12, 1e-12);
    expectClose(rows.map((x: any) => x.vNeg), f.v_neg, 1e-12, 1e-12);
    expectClose(rows.map((x: any) => x.eApproach), f.e_approach, 1e-7, 1e-9);
  });

  it("event spans and features", () => {
    const spans = segment(f.energy_db, CONFIG, d.hopRate);
    expect(spans.map((s) => [s.start, s.end, s.active])).toEqual(f.spans);
    const ms = { energyDb: f.energy_db, vPos: f.v_pos, vNeg: f.v_neg, eApproach: f.e_approach, eRecede: f.e_recede, hopRate: d.hopRate };
    spans.forEach((s, i) => expectClose(eventFeatures(ms, s, CONFIG, f.scene[i].db), f.features[i], 1e-9, 1e-12));
  });

  it("scene change across each event", () => {
    for (const sc of f.scene) {
      const w = f.frame_ends.map((e: number) => sceneWindow(e, sc.start, sc.decide, d.fs, CONFIG));
      const idx = (want: string) => w.flatMap((x: string | null, i: number) => (x === want ? [i] : []));
      expect(idx("before")).toEqual(sc.before_idx);
      expect(idx("after")).toEqual(sc.after_idx);
      expect(sceneChangeDb(sc.before, sc.after)).toBeCloseTo(sc.db, 9);
    }
  });
});

describe("audibility", () => {
  it("audible leakage matches Python", () => {
    const a = fixture("audibility");
    expect(audibleLeakDb(a.x, a.n, a.fs)).toBeCloseTo(a.leak_db, 8);
  });
});

describe("model", () => {
  it("probabilities match Python", () => {
    const m = validateModel(modelJson);
    const fx = fixture("model");
    fx.x.forEach((x: number[], i: number) => expectClose(predictProba(m, x), fx.proba[i], 1e-9, 1e-15));
  });

  it("rejects a model with a different feature set", () => {
    expect(() => validateModel({ ...modelJson, feature_names: [...modelJson.feature_names].reverse() })).toThrow();
  });
});

describe("neural network", () => {
  const fx = fixture("nn");
  const dop = fixture("doppler");
  const net = validateNetwork(nnJson);
  const ms = { energyDb: dop.energy_db, vPos: dop.v_pos, vNeg: dop.v_neg, eApproach: dop.e_approach, eRecede: dop.e_recede };
  const w = windowSpec(CONFIG, d.hopRate);

  it("uses the same window as Python", () => {
    expect(w).toEqual(fx.window);
  });

  it("builds the same input for each event", () => {
    for (const e of [...fx.events, fx.edge]) {
      const x = eventWindow(ms, e.start, e.available, CONFIG, w);
      x.forEach((row, c) => expectClose(row, e.x[c], 1e-12, 1e-12));
    }
  });

  it("gives the same probabilities as Python", () => {
    for (const e of fx.events) {
      expectClose(predictNetwork(net, e.x.map((r: number[]) => Float64Array.from(r)), e.scene_db), e.proba, 1e-9, 1e-12);
    }
    const g = fx.edge;
    expectClose(predictNetwork(net, g.x.map((r: number[]) => Float64Array.from(r)), -20), g.proba, 1e-9, 1e-12);
  });

  it("rejects a network built for different inputs", () => {
    expect(() => validateNetwork({ ...nnJson, channels: ["a", "b"] })).toThrow();
  });
});
