// What to do after each automatic phone check. Pure logic, so the order of
// decisions is tested (test/autocheck.test.ts) rather than only clicked.
//
// Priorities, in order:
//   1. A usable signal. If the band fails, try the next one; if every band
//      has been tried, settle on the best.
//   2. Not being heard. If the signal is good but Sentinel's own sound is
//      louder than the room at the microphone, turn it down a step and check
//      again. If that makes the signal too weak, go back up one step and stop:
//      a safety device that cannot hear falls is worse than a faint sound.
import type { BandResult } from "../audio/diagnostics";
import { BAND_ORDER, type BandName } from "../dsp/bands";

export const LEVEL_STEP_DB = 6;
export const MIN_LEVEL_DB = -18;

export interface CheckState {
  band: BandName;
  levelDb: number;
  /** Worst-case SNR measured on each band tried so far. */
  scores: Map<BandName, number>;
  /** Set while checking a just-lowered level: the level to go back to. */
  loweredFrom: number | null;
  /** Stop adjusting the level for the rest of this run. */
  levelSettled: boolean;
}

export type CheckAction =
  | { kind: "done" }
  | { kind: "band"; band: BandName }
  | { kind: "settle"; band: BandName }
  | { kind: "level"; levelDb: number; reason: "audible" | "too-weak" };

export function newCheckState(band: BandName, levelDb: number): CheckState {
  return { band, levelDb, scores: new Map(), loweredFrom: null, levelSettled: false };
}

/** Decide the next step and update `st` to match it. */
export function nextCheckStep(st: CheckState, r: BandResult): CheckAction {
  const ok = r.verdict === "pass";
  st.scores.set(st.band, Math.min(r.chirpSnrDb, r.toneSnrDb));

  if (st.loweredFrom !== null) {
    const back = st.loweredFrom;
    st.loweredFrom = null;
    if (!ok) {
      st.levelDb = back;
      st.levelSettled = true;
      return { kind: "level", levelDb: back, reason: "too-weak" };
    }
  }

  if (!ok) {
    const next = BAND_ORDER.find((b) => !st.scores.has(b));
    if (next) {
      st.band = next;
      return { kind: "band", band: next };
    }
    const best = [...st.scores.entries()].sort((a, b) => b[1] - a[1])[0][0];
    st.band = best;
    return { kind: "settle", band: best };
  }

  if (r.audible && !st.levelSettled && st.levelDb - LEVEL_STEP_DB >= MIN_LEVEL_DB) {
    st.loweredFrom = st.levelDb;
    st.levelDb -= LEVEL_STEP_DB;
    return { kind: "level", levelDb: st.levelDb, reason: "audible" };
  }
  return { kind: "done" };
}
