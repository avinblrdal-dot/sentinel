// Motion event segmentation with hysteresis. Mirrors python/sentinel/events.py.
import type { SentinelConfig } from "./config";

export interface EventSpan {
  start: number;
  end: number;
  active: number;
}

export class EventSegmenter {
  private readonly onDb: number;
  private readonly offDb: number;
  readonly minActive: number;
  private readonly gap: number;
  private readonly maxLen: number;
  start: number | null = null;
  private lastActive = -1;
  active = 0;

  constructor(cfg: SentinelConfig, hopRate: number) {
    const e = cfg.events;
    this.onDb = e.on_db;
    this.offDb = e.off_db;
    this.minActive = Math.max(1, Math.round(e.min_active_s * hopRate));
    this.gap = Math.max(1, Math.round(e.merge_gap_s * hopRate));
    this.maxLen = Math.round(e.max_len_s * hopRate);
  }

  update(hop: number, energyDb: number): EventSpan | null {
    if (this.start === null) {
      if (energyDb > this.onDb) {
        this.start = hop;
        this.lastActive = hop;
        this.active = 1;
      }
      return null;
    }
    if (energyDb > this.offDb) {
      this.lastActive = hop;
      this.active++;
    }
    const quietTooLong = hop - this.lastActive > this.gap;
    const tooLong = hop - this.start >= this.maxLen;
    if (quietTooLong || tooLong) {
      const span = { start: this.start, end: this.lastActive + 1, active: this.active };
      this.start = null;
      if (tooLong && energyDb > this.onDb) {
        this.start = hop;
        this.lastActive = hop;
        this.active = 1;
      }
      if (span.active >= this.minActive) return span;
    }
    return null;
  }

  /** Close an open event at the end of a recording. */
  flush(): EventSpan | null {
    if (this.start !== null && this.active >= this.minActive) {
      const span = { start: this.start, end: this.lastActive + 1, active: this.active };
      this.start = null;
      return span;
    }
    return null;
  }
}

export function segment(energyDb: ArrayLike<number>, cfg: SentinelConfig, hopRate: number): EventSpan[] {
  const seg = new EventSegmenter(cfg, hopRate);
  const spans: EventSpan[] = [];
  for (let h = 0; h < energyDb.length; h++) {
    const s = seg.update(h, energyDb[h]);
    if (s) spans.push(s);
  }
  const last = seg.flush();
  if (last) spans.push(last);
  return spans;
}
