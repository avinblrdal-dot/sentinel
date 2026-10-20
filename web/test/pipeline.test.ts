import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/dsp/config";
import { validateModel } from "../src/dsp/model";
import { validateNetwork } from "../src/dsp/nn";
import { SentinelPipeline, type RoomState, type SentinelEvent } from "../src/engine/pipeline";
import modelJson from "../public/model.json";
import nnJson from "../public/nn.json";
import { breathingAt, moverAt, passerAt, simulate, staticAt } from "./sim";

function run(pipe: SentinelPipeline, audio: Float32Array, chunk = 512) {
  const states: RoomState[] = [];
  const events: SentinelEvent[] = [];
  pipe.onState((s) => states.push(s));
  pipe.onEvent((e) => events.push(e));
  // Feed in browser-sized chunks, as the audio worklet does.
  for (let i = 0; i < audio.length; i += chunk) pipe.push(audio.subarray(i, i + chunk));
  return { states, events };
}

const clutter = [staticAt(0.9, 0.12), staticAt(2.1, 0.2), staticAt(2.9, 0.08)];

describe("SentinelPipeline", () => {
  it("calibrates, then tracks a sleeper's breathing rate and range", () => {
    const pipe = new SentinelPipeline(CONFIG, 48000);
    const audio = simulate(pipe.d, 36, [...clutter, breathingAt(1.4, 13, 0.005, 0.04)], { latency: 913, seed: 4 });
    const { states } = run(pipe, audio);
    expect(states[0].presence).toBe("calibrating");
    const last = states[states.length - 1];
    expect(last.presence).toBe("resting");
    expect(last.breathing!.bpm).toBeGreaterThan(12.3);
    expect(last.breathing!.bpm).toBeLessThan(13.7);
    expect(Math.abs(last.breathing!.rangeM - 1.4)).toBeLessThan(0.15);
    expect(last.breathing!.calibrated).toBe(true);
  });

  it("reports an empty room as empty, not as breathing", () => {
    const pipe = new SentinelPipeline(CONFIG, 48000);
    const { states } = run(pipe, simulate(pipe.d, 20, clutter, { latency: 40, seed: 9 }));
    expect(states[states.length - 1].presence).toBe("empty");
  });

  it("segments a fast movement into one event and classifies it", () => {
    const pipe = new SentinelPipeline(CONFIG, 48000, validateModel(modelJson));
    // Several body points sweep toward the phone fast, then stop: fall-like.
    const body = [
      moverAt(2.2, -2.4, 3.0, 3.5, 0.03),
      moverAt(2.25, -1.8, 3.0, 3.55, 0.04),
      moverAt(2.3, -1.2, 3.0, 3.6, 0.02),
    ];
    const { events } = run(pipe, simulate(pipe.d, 9.5, [...clutter, ...body], { latency: 500, seed: 2 }));
    const motion = events.filter((e) => e.type === "activity" || e.type === "fall_suspected");
    expect(motion.length).toBe(1);
    const e = motion[0] as Extract<SentinelEvent, { type: "activity" | "fall_suspected" }>;
    expect(Math.abs(e.t - 3.0)).toBeLessThan(0.3);
    expect(e.features.peak_speed).toBeGreaterThan(1.2);
    expect(Object.values(e.probabilities).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    // The body ended up somewhere new, and the pipeline measured it (0 dB
    // would mean the before/after windows were missing).
    expect(e.features.scene_change_db).toBeLessThan(0);
    expect(e.features.scene_change_db).toBeGreaterThan(-30);
  });

  it("lets the neural network decide, with logistic regression as a second opinion", () => {
    const pipe = new SentinelPipeline(CONFIG, 48000, validateModel(modelJson), validateNetwork(nnJson));
    const body = [
      moverAt(2.2, -2.4, 3.0, 3.5, 0.03),
      moverAt(2.25, -1.8, 3.0, 3.55, 0.04),
      moverAt(2.3, -1.2, 3.0, 3.6, 0.02),
    ];
    const { events } = run(pipe, simulate(pipe.d, 9.5, [...clutter, ...body], { latency: 500, seed: 2 }));
    const motion = events.filter((e) => e.type === "activity" || e.type === "fall_suspected") as Extract<SentinelEvent, { type: "activity" | "fall_suspected" }>[];
    expect(motion.length).toBe(1);
    const e = motion[0];
    expect(e.decidedBy).toBe("neural network");
    expect(Object.values(e.probabilities).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(e.secondOpinion).toBeDefined();
    expect(Object.values(e.secondOpinion!).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });

  it("sees that something which ran through and left did not change the room", () => {
    const pipe = new SentinelPipeline(CONFIG, 48000, validateModel(modelJson));
    const sitter = staticAt(1.6, 0.06);
    const dog = passerAt(3.2, 2.0, 3.0, 0.8, 0.01);
    const { events } = run(pipe, simulate(pipe.d, 11, [...clutter, sitter, dog], { latency: 300, seed: 8 }));
    const motion = events.filter((e) => e.type === "activity" || e.type === "fall_suspected") as Extract<SentinelEvent, { type: "activity" | "fall_suspected" }>[];
    expect(motion.length).toBeGreaterThan(0);
    for (const e of motion) expect(e.features.scene_change_db).toBeLessThan(-30);
  });
});

describe("breathing pauses", () => {
  it("raises one pause event for a 15 s breath hold after warmup", () => {
    const pipe = new SentinelPipeline(CONFIG, 48000);
    const hold: [number, number] = [52, 67];
    const audio = simulate(pipe.d, 80, [...clutter, breathingAt(1.3, 14, 0.005, 0.04, hold)], { latency: 77, seed: 6 });
    const { events, states } = run(pipe, audio);
    const pauses = events.filter((e) => e.type === "breathing_pause");
    expect(pauses.length).toBe(1);
    const p = pauses[0] as Extract<SentinelEvent, { type: "breathing_pause" }>;
    expect(Math.abs(p.startS - hold[0])).toBeLessThan(3);
    expect(Math.abs(p.endS - hold[1])).toBeLessThan(3);
    // While the hold is in progress the state shows it.
    expect(states.some((s) => s.pauseSince !== null)).toBe(true);
  });
});
