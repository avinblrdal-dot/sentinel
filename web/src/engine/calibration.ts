// Per-room presence threshold from two measurements: the room empty, and
// with the person resting where they sleep. Pure, so it is unit tested.

export interface RoomCalibration {
  emptyDb: number;
  occupiedDb: number;
  minPresenceDb: number;
  at: number;
}

/** An empty room and a person must differ by at least this to calibrate. */
export const MIN_SEPARATION_DB = 6;

/**
 * Presence readings are averaged over a 24 s window, so only the last few
 * readings of a 35 s measurement describe the room as it is now. Take the
 * median of the last five.
 */
export function settledReading(samples: number[]): number | null {
  const tail = samples.filter(Number.isFinite).slice(-5);
  if (!tail.length) return null;
  const s = [...tail].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

export function updateCalibration(
  prev: RoomCalibration | null, kind: "empty" | "occupied", reading: number, defaultDb: number, now: number,
): { calibration: RoomCalibration; message: string } {
  const base = prev ?? { emptyDb: NaN, occupiedDb: NaN, minPresenceDb: defaultDb, at: 0 };
  const next: RoomCalibration = { ...base, [kind === "empty" ? "emptyDb" : "occupiedDb"]: reading, at: now };
  if (!Number.isFinite(next.emptyDb) || !Number.isFinite(next.occupiedDb)) {
    return {
      calibration: next,
      message: kind === "empty" ? "Empty room measured. Now measure with the person in place." : "Person measured. Now measure the empty room.",
    };
  }
  const gap = next.occupiedDb - next.emptyDb;
  if (gap < MIN_SEPARATION_DB) {
    // Keep the previous threshold: a bad calibration must never replace a good one.
    return {
      calibration: next,
      message: `An empty room and a person differ by only ${gap.toFixed(1)} dB here, too close to tell apart reliably. Move the phone closer to the bed, or higher, and calibrate again.`,
    };
  }
  // Halfway between, in dB: as far from a false "someone is here" as from a missed person.
  next.minPresenceDb = next.emptyDb + gap / 2;
  return {
    calibration: next,
    message: `Calibrated. Empty ${next.emptyDb.toFixed(1)} dB, occupied ${next.occupiedDb.toFixed(1)} dB, threshold ${next.minPresenceDb.toFixed(1)} dB.`,
  };
}
