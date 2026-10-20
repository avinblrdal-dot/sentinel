// What happened overnight, in numbers: computed from the heartbeats a sensor
// sends every 30 seconds and the events it raises. These numbers are the only
// thing the morning summary (summary.mjs) is written from, and what the CSV
// export contains.

/** A heartbeat that arrives later than this after the last one means a gap. */
const MAX_GAP_MS = 90_000;
/** How long one heartbeat vouches for: the sensor sends one every 30 s. */
const HEARTBEAT_MS = 30_000;

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const percentile = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
};

const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

/**
 * Night statistics for one sensor between `from` and `to` (ms).
 * `vitals`: [{at, presence, bpm, replay?}] sorted by time.
 * `events`: the household's events (any order).
 */
export function nightStats(vitals, events, sensorId, from, to) {
  const v = vitals.filter((x) => x.at >= from && x.at <= to);
  let monitoredMs = 0;
  let restingMs = 0;
  let movingMs = 0;
  let emptyMs = 0;
  let longestGapMs = 0;
  for (let i = 0; i < v.length; i++) {
    const next = i + 1 < v.length ? v[i + 1].at : Math.min(to, v[i].at + HEARTBEAT_MS);
    const gap = next - v[i].at;
    if (gap > MAX_GAP_MS) longestGapMs = Math.max(longestGapMs, gap);
    // Across a gap, a heartbeat only covers its own 30 s, not the outage.
    const span = gap <= MAX_GAP_MS ? gap : HEARTBEAT_MS;
    monitoredMs += span;
    if (v[i].presence === "resting") restingMs += span;
    else if (v[i].presence === "moving") movingMs += span;
    else if (v[i].presence === "empty") emptyMs += span;
  }
  const bpm = v.filter((x) => x.presence === "resting" && typeof x.bpm === "number").map((x) => x.bpm);
  const mine = events.filter((e) => e.sensorId === sensorId && e.at >= from && e.at <= to);
  const of = (type) => mine.filter((e) => e.type === type);
  const pauses = of("breathing_pause");
  const hours = (ms) => Math.round((ms / 3_600_000) * 10) / 10;
  return {
    sensorId,
    from,
    to,
    samples: v.length,
    replay: v.some((x) => x.replay) || mine.some((e) => e.replay),
    // One decimal, so turning these into hours later doesn't round twice.
    minutesMonitored: Math.round(monitoredMs / 6000) / 10,
    minutesResting: Math.round(restingMs / 6000) / 10,
    hoursMonitored: hours(monitoredMs),
    hoursResting: hours(restingMs),
    hoursMoving: hours(movingMs),
    hoursEmpty: hours(emptyMs),
    longestGapMinutes: Math.round(longestGapMs / 60_000),
    breathing: {
      typicalBpm: round1(median(bpm)),
      lowBpm: round1(percentile(bpm, 5)),
      highBpm: round1(percentile(bpm, 95)),
      readings: bpm.length,
    },
    pauses: { count: pauses.length, longestS: pauses.length ? Math.round(Math.max(...pauses.map((p) => p.durationS ?? 0))) : 0 },
    falls: {
      alerts: of("fall_alert").length,
      cancelledInRoom: of("fall_cancelled").length,
      unanswered: of("unanswered").length,
    },
    wentOffline: of("offline").length,
  };
}

/** One CSV row per heartbeat, plus the events, for the night export. */
export function nightCsv(vitals, events, sensorId, from, to) {
  const iso = (t) => new Date(t).toISOString();
  const q = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = [["time", "kind", "presence", "breaths_per_minute", "event", "detail"].join(",")];
  const items = [
    ...vitals.filter((x) => x.at >= from && x.at <= to)
      .map((x) => ({ at: x.at, row: [iso(x.at), "heartbeat", x.presence, x.bpm ?? "", "", x.replay ? "replay" : ""] })),
    ...events.filter((e) => e.sensorId === sensorId && e.at >= from && e.at <= to)
      .map((e) => ({ at: e.at, row: [iso(e.at), "event", "", "", e.type,
        [e.durationS != null ? `${Math.round(e.durationS)} s` : "", e.ackedBy ? `by ${e.ackedBy}` : "", e.replay ? "replay" : ""]
          .filter(Boolean).join("; ")] })),
  ].sort((a, b) => a.at - b.at);
  for (const it of items) rows.push(it.row.map((c) => q(String(c))).join(","));
  return rows.join("\n") + "\n";
}
