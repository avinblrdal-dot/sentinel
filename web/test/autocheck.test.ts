import { describe, expect, it } from "vitest";
import type { BandResult } from "../src/audio/diagnostics";
import { LEVEL_STEP_DB, MIN_LEVEL_DB, newCheckState, nextCheckStep } from "../src/engine/autocheck";

const result = (snr: number, audibleDb = -30): BandResult => ({
  chirpSnrDb: snr, toneSnrDb: snr, levelDbfs: -20, quiet: false,
  audibleDb, audible: audibleDb > 0,
  verdict: snr > 15 ? "pass" : snr > 6 ? "marginal" : "fail",
});

describe("automatic phone check", () => {
  it("is done when the signal is good and silent", () => {
    expect(nextCheckStep(newCheckState("standard", 0), result(30))).toEqual({ kind: "done" });
  });

  it("falls back to the next band, then settles on the best", () => {
    const st = newCheckState("standard", 0);
    expect(nextCheckStep(st, result(9))).toEqual({ kind: "band", band: "low" });
    expect(nextCheckStep(st, result(4))).toEqual({ kind: "settle", band: "standard" });
  });

  it("turns down step by step while it can be heard, and stops when quiet", () => {
    const st = newCheckState("standard", 0);
    expect(nextCheckStep(st, result(35, 8))).toEqual({ kind: "level", levelDb: -LEVEL_STEP_DB, reason: "audible" });
    expect(nextCheckStep(st, result(29, 2))).toEqual({ kind: "level", levelDb: -2 * LEVEL_STEP_DB, reason: "audible" });
    expect(nextCheckStep(st, result(23, -6))).toEqual({ kind: "done" });
    expect(st.levelDb).toBe(-2 * LEVEL_STEP_DB);
  });

  it("goes back up if turning down made the signal too weak, and stays there", () => {
    const st = newCheckState("standard", 0);
    nextCheckStep(st, result(20, 5));
    expect(nextCheckStep(st, result(14, -4))).toEqual({ kind: "level", levelDb: 0, reason: "too-weak" });
    // Still audible, but detection wins: no more lowering this run.
    expect(nextCheckStep(st, result(20, 5))).toEqual({ kind: "done" });
  });

  it("never goes below the minimum level", () => {
    const st = newCheckState("standard", MIN_LEVEL_DB);
    expect(nextCheckStep(st, result(40, 10))).toEqual({ kind: "done" });
  });
});
