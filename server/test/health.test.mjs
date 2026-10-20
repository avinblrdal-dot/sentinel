import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp } from "../app.mjs";

describe("status dashboard data", () => {
  let server;
  let base;
  let clock = 5_000_000;
  const app = createApp({ dataDir: mkdtempSync(join(tmpdir(), "sentinel-health-")), now: () => clock });
  const post = (path, body, household = "SECRET-HOUSE-42") =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-household": household }, body: JSON.stringify(body) });

  before(async () => {
    server = createServer(app.handler);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
    // Distinctive values, so a search for them can't match a field name or a total.
    await post("/api/heartbeat", { sensorId: "sensor-qx7", room: "Grandma Rosa's room", presence: "resting", bpm: 17.3 });
    await post("/api/heartbeat", { sensorId: "sensor-wv8", room: "Kitchen", presence: "empty" }, "OTHER-HOUSE");
    // A fall alert the phone raised 1.2 s before the relay got it, and a replayed one.
    await post("/api/events", { sensorId: "sensor-qx7", events: [{ id: "f1", type: "fall_alert", at: clock - 1200 }] });
    await post("/api/events", { sensorId: "sensor-qx7", events: [{ id: "f2", type: "fall_alert", at: clock - 9000, replay: true }] });
  });
  after(() => server.close());

  it("needs no household code", async () => {
    const r = await fetch(`${base}/api/health`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
  });

  it("reports totals across households", async () => {
    const h = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(h.households, 2);
    assert.equal(h.sensors, 2);
    assert.equal(h.sensorsOnline, 2);
    assert.equal(h.heartbeatsPerHour.length, 24);
    assert.equal(h.heartbeatsPerHour[23], 2);
  });

  it("measures how fast real fall alerts arrive, ignoring replays", async () => {
    const h = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(h.alerts.fallAlerts24h, 1);
    assert.equal(h.alerts.medianDelayMs, 1200);
    assert.equal(h.alerts.measured, 1);
  });

  it("never reveals a household code, a room, or a reading", async () => {
    const text = await fetch(`${base}/api/health`).then((r) => r.text());
    for (const secret of ["SECRET-HOUSE-42", "OTHER-HOUSE", "Rosa", "Kitchen", "sensor-qx7", "sensor-wv8", "bpm", "17.3"]) {
      assert.ok(!text.includes(secret), `leaked ${secret}`);
    }
  });
});
