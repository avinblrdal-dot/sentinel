import { describe, expect, it } from "vitest";
import { MIN_SEPARATION_DB, settledReading, updateCalibration } from "../src/engine/calibration";

describe("room calibration", () => {
  it("uses only the settled end of a measurement", () => {
    // The first readings still include the person who just left the room.
    expect(settledReading([40, 38, 30, 12, 4, 3, 2, 3, 2])).toBe(3);
    expect(settledReading([])).toBeNull();
  });

  it("needs both measurements before changing the threshold", () => {
    const r = updateCalibration(null, "empty", 3, 10, 1);
    expect(r.calibration.minPresenceDb).toBe(10);
    expect(r.message).toMatch(/Now measure with the person/);
  });

  it("puts the threshold halfway between empty and occupied", () => {
    const a = updateCalibration(null, "empty", 4, 10, 1).calibration;
    const b = updateCalibration(a, "occupied", 24, 10, 2);
    expect(b.calibration.minPresenceDb).toBe(14);
    expect(b.message).toMatch(/^Calibrated/);
  });

  it("refuses a calibration that cannot tell empty from occupied, keeping the old threshold", () => {
    const good = updateCalibration(updateCalibration(null, "empty", 4, 10, 1).calibration, "occupied", 24, 10, 2).calibration;
    const bad = updateCalibration(good, "occupied", 4 + MIN_SEPARATION_DB - 1, 10, 3);
    expect(bad.calibration.minPresenceDb).toBe(14);
    expect(bad.message).toMatch(/too close/);
  });
});
