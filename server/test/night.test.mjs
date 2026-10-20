import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp } from "../app.mjs";
import { nightCsv, nightStats } from "../night.mjs";
import { basicSummary, SUMMARY_MODEL, summaryFacts } from "../summary.mjs";

const H = 3600_000;
const T0 = Date.UTC(2026, 9, 20, 2, 0, 0); // 2 a.m.

/** Heartbeats every 30 s for `hours`, resting at 14/min, with a gap. */
function night(hours = 6, gapAt = 3 * H, gapMs = 10 * 60_000) {
  const v = [];
  for (let t = 0; t < hours * H; t += 30_000) {
    if (t > gapAt && t < gapAt + gapMs) continue;
    v.push({ at: T0 + t, presence: t < 0.5 * H ? "moving" : "resting", bpm: t < 0.5 * H ? null : 14 + (t % 3) });
  }
  return v;
}

describe("night statistics", () => {
  const events = [
    { id: "p1", type: "breathing_pause", at: T0 + 2 * H, durationS: 14.6, sensorId: "s1" },
    { id: "p2", type: "breathing_pause", at: T0 + 4 * H, durationS: 11, sensorId: "s1" },
    { id: "x", type: "breathing_pause", at: T0 + 4 * H, durationS: 30, sensorId: "other-room" },
    { id: "f", type: "fall_alert", at: T0 + 5 * H, sensorId: "s1" },
  ];

  it("adds up hours, breathing, pauses and alerts for one sensor", () => {
    const st = nightStats(night(), events, "s1", T0, T0 + 6 * H);
    assert.equal(st.hoursMonitored, 5.8); // 6 h minus a 10-minute gap
    assert.equal(st.hoursResting, 5.3);
    assert.equal(st.longestGapMinutes, 10);
    assert.equal(st.minutesMonitored, 350.5);
    assert.equal(st.breathing.typicalBpm, 14);
    assert.deepEqual(st.pauses, { count: 2, longestS: 15 });
    assert.equal(st.falls.alerts, 1);
    assert.equal(st.replay, false);
  });

  it("only counts what falls inside the window", () => {
    const st = nightStats(night(), events, "s1", T0 + 4.5 * H, T0 + 6 * H);
    assert.equal(st.pauses.count, 0);
    assert.equal(st.falls.alerts, 1);
  });

  it("flags a replayed night so it can never pass as real", () => {
    const v = night(1).map((x) => ({ ...x, replay: true }));
    assert.equal(nightStats(v, [], "s1", T0, T0 + H).replay, true);
    assert.match(basicSummary(nightStats(v, [], "s1", T0, T0 + H), "Bedroom"), /practice replay/);
  });

  it("writes a plain summary that leads with what needs attention", () => {
    const text = basicSummary(nightStats(night(), events, "s1", T0, T0 + 6 * H), "Grandma's room");
    assert.match(text, /^In Grandma's room: 1 possible fall, 2 breathing pauses \(longest 15 s\)\. Please check in\./);
    assert.match(text, /for 5\.8 hours, resting for 5\.3 hours, breathing about 14 times a minute\.$/);
    assert.match(basicSummary(nightStats([], [], "s1", T0, T0 + H), "Bedroom"), /didn't report anything/);
  });

  it("sends the model numbers only, not the readings", () => {
    const facts = summaryFacts(nightStats(night(), events, "s1", T0, T0 + 6 * H), "Bedroom");
    assert.equal(facts.room, "Bedroom");
    assert.equal(facts.typical_breaths_per_minute, 14);
    assert.ok(Object.values(facts).every((v) => !Array.isArray(v) && (typeof v !== "object" || v === null)));
  });

  it("exports a CSV with every heartbeat and event in time order", () => {
    const csv = nightCsv(night(1), [...events, { id: "a", type: "ack", at: T0 + 10 * 60_000, sensorId: "s1", ackedBy: 'Mom, "A"' }], "s1", T0, T0 + H);
    const lines = csv.trim().split("\n");
    assert.equal(lines[0], "time,kind,presence,breaths_per_minute,event,detail");
    assert.equal(lines.length, 1 + 120 + 1);
    assert.ok(lines.some((l) => l.includes('"by Mom, ""A"""')), "quotes commas and quotes");
    const times = lines.slice(1).map((l) => l.split(",")[0]);
    assert.deepEqual(times, [...times].sort());
  });
});

describe("morning summary endpoint", () => {
  let server;
  let base;
  let clock = T0;
  const calls = [];
  let reply = { stop_reason: "end_turn", model: SUMMARY_MODEL, content: [{ type: "text", text: "Mom slept well." }] };
  // Stands in for the Anthropic SDK client; records every request.
  const fakeClient = { beta: { messages: { create: async (req) => { calls.push(req); return reply; } } } };
  const dataDir = mkdtempSync(join(tmpdir(), "sentinel-night-"));
  const app = createApp({ dataDir, now: () => clock, ai: { client: fakeClient } });

  before(async () => {
    server = createServer(app.handler);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (let i = 0; i < 20; i++) {
      clock = T0 + i * 30_000;
      await fetch(`${base}/api/heartbeat`, {
        method: "POST", headers: { "content-type": "application/json", "x-household": "N1" },
        body: JSON.stringify({ sensorId: "s1", room: "Bedroom", presence: "resting", bpm: 13 }),
      });
    }
  });
  after(() => server.close());

  const get = (q) => fetch(`${base}/api/night?household=N1&sensor=s1&from=${T0 - H}&to=${T0 + H}&${q}`).then((r) => r.json());

  it("uses the basic summary unless the family turns AI on", async () => {
    const r = await get("lang=hi");
    assert.equal(r.summary.source, "basic");
    assert.equal(calls.length, 0);
    assert.equal(r.stats.breathing.typicalBpm, 13);
  });

  it("asks Claude in the family's language, with the safety fallback on", async () => {
    const r = await get("lang=kn&ai=1");
    assert.equal(r.summary.text, "Mom slept well.");
    assert.equal(r.summary.source, SUMMARY_MODEL);
    assert.equal(calls.length, 1);
    const req = calls[0];
    assert.equal(req.model, "claude-opus-5-5");
    assert.equal(req.fallbacks, "default");
    assert.deepEqual(req.betas, ["server-side-fallback-2026-07-01"]);
    assert.match(req.system, /Write the note in Kannada\./);
    assert.match(req.system, /not a medical device/);
    assert.match(req.messages[0].content, /"typical_breaths_per_minute": 13/);
  });

  it("reuses a fresh summary instead of asking again", async () => {
    await get("lang=kn&ai=1");
    assert.equal(calls.length, 1);
  });

  it("falls back to the basic summary when the model declines", async () => {
    reply = { stop_reason: "refusal", model: SUMMARY_MODEL, content: [] };
    const r = await get("lang=hi&ai=1");
    assert.equal(r.summary.source, "basic");
    assert.equal(calls.length, 2);
  });

  it("refuses unknown sensors and windows longer than a day", async () => {
    assert.equal((await fetch(`${base}/api/night?household=N1&sensor=nope`)).status, 404);
    assert.equal((await fetch(`${base}/api/night?household=N1&sensor=s1&from=0&to=${T0}`)).status, 400);
  });

  it("still has last night after a restart, with the sensor shown offline", async () => {
    const again = createApp({ dataDir, now: () => clock });
    const srv = createServer(again.handler);
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${srv.address().port}`;
    const snap = await fetch(`${url}/api/state?household=N1`).then((r) => r.json());
    const night = await fetch(`${url}/api/night?household=N1&sensor=s1&from=${T0 - H}&to=${T0 + H}`).then((r) => r.json());
    srv.close();
    assert.equal(snap.sensors[0].room, "Bedroom");
    assert.equal(snap.sensors[0].online, false);
    assert.equal(night.stats.samples, 20);
  });

  it("serves the CSV as a download", async () => {
    const r = await fetch(`${base}/api/night.csv?household=N1&sensor=s1&from=${T0 - H}&to=${T0 + H}`);
    assert.match(r.headers.get("content-type"), /text\/csv/);
    assert.match(r.headers.get("content-disposition"), /attachment; filename="sentinel-night-2026-10-20\.csv"/);
    assert.equal((await r.text()).trim().split("\n").length, 21);
  });
});

describe("durations people can read", () => {
  it("uses minutes under an hour and hours above", async () => {
    const { duration } = await import("../summary.mjs");
    assert.equal(duration(1), "1 minute");
    assert.equal(duration(2), "2 minutes");
    assert.equal(duration(60), "1 hour");
    assert.equal(duration(450), "7.5 hours");
  });
});
