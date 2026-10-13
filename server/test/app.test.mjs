import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp } from "../app.mjs";

let clock = 1_000_000;
let server;
let base;
let app;
const dataDir = mkdtempSync(join(tmpdir(), "sentinel-"));
const staticDir = mkdtempSync(join(tmpdir(), "sentinel-static-"));
writeFileSync(join(staticDir, "index.html"), "<p>sensor</p>");
mkdirSync(join(staticDir, "assets"));
writeFileSync(join(staticDir, "assets", "app-abc123.js"), "1");
writeFileSync(join(dataDir, "..", "secret.txt"), "do not serve");

before(async () => {
  app = createApp({ dataDir, staticDir, offlineAfterS: 120, now: () => clock });
  server = createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, household = "H1") =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-household": household }, body: JSON.stringify(body) });
const state = (household = "H1") => fetch(`${base}/api/state?household=${household}`).then((r) => r.json());

describe("relay", () => {
  it("requires a household code", async () => {
    const r = await fetch(`${base}/api/state`);
    assert.equal(r.status, 400);
  });

  it("records heartbeats with the server's clock", async () => {
    await post("/api/heartbeat", { sensorId: "s1", room: "Bedroom", presence: "resting", bpm: 14, at: 5 });
    const s = (await state()).sensors[0];
    assert.equal(s.room, "Bedroom");
    assert.equal(s.lastSeen, clock);
    assert.equal(s.online, true);
  });

  it("de-duplicates retried events by id", async () => {
    const ev = { id: "e-1", type: "fall_alert", at: clock, probability: 0.9 };
    await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [ev] });
    const r = await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [ev] });
    assert.equal((await r.json()).accepted, 0);
    assert.equal((await state()).events.filter((e) => e.id === "e-1").length, 1);
  });

  it("ignores unknown event types", async () => {
    const r = await post("/api/events", { sensorId: "s1", events: [{ id: "x", type: "rm -rf" }] });
    assert.equal((await r.json()).accepted, 0);
  });

  it("keeps households separate", async () => {
    assert.equal((await state("OTHER")).events.length, 0);
  });

  it("marks a silent sensor offline, then online again", async () => {
    clock += 121_000;
    app.tick();
    let st = await state();
    assert.equal(st.sensors[0].online, false);
    assert.equal(st.events[0].type, "offline");
    await post("/api/heartbeat", { sensorId: "s1", room: "Bedroom", presence: "resting" });
    st = await state();
    assert.equal(st.sensors[0].online, true);
    assert.equal(st.events[0].type, "online");
  });

  it("lets family acknowledge an alert", async () => {
    const r = await post("/api/ack", { eventId: "e-1", by: "Priya" });
    assert.equal(r.status, 200);
    const ack = (await state()).events.find((e) => e.type === "ack");
    assert.equal(ack.eventId, "e-1");
    assert.equal(ack.ackedBy, "Priya");
  });

  it("escalates a fall alert nobody answered, exactly once", async () => {
    await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [{ id: "e-late", type: "fall_alert", at: clock }] });
    clock += 299_000;
    app.tick();
    assert.ok(!(await state()).events.some((e) => e.type === "unanswered"));
    clock += 2_000;
    app.tick();
    app.tick();
    const esc = (await state()).events.filter((e) => e.type === "unanswered");
    assert.equal(esc.length, 1);
    assert.equal(esc[0].eventId, "e-late");
  });

  it("does not escalate an acknowledged alert", async () => {
    await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [{ id: "e-acked", type: "fall_alert", at: clock }] });
    await post("/api/ack", { eventId: "e-acked", by: "Sam" });
    clock += 400_000;
    app.tick();
    assert.ok(!(await state()).events.some((e) => e.type === "unanswered" && e.eventId === "e-acked"));
  });

  it("streams a snapshot and then live events over SSE", async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/stream?household=H1`, { signal: ctrl.signal });
    const reader = res.body.getReader();
    const text = new TextDecoder();
    let buf = "";
    const until = async (needle) => {
      while (!buf.includes(needle)) buf += text.decode((await reader.read()).value);
    };
    await until("event: snapshot");
    await post("/api/events", { sensorId: "s1", events: [{ id: "e-2", type: "test_alert", at: clock }] });
    await until('"id":"e-2"');
    ctrl.abort();
  });

  it("survives a restart without forgetting alerts", async () => {
    const again = createApp({ dataDir, now: () => clock });
    const events = again.snapshot("H1").events;
    assert.ok(events.some((e) => e.id === "e-1"));
    assert.ok(events.some((e) => e.id === "e-2"));
  });

  it("serves static files, caching only hashed assets", async () => {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "<p>sensor</p>");
    assert.equal(page.headers.get("cache-control"), "no-cache");
    const asset = await fetch(`${base}/assets/app-abc123.js`);
    assert.match(asset.headers.get("cache-control"), /immutable/);
  });

  it("refuses path traversal out of the static directory", async () => {
    for (const path of ["/..%2fsecret.txt", "/%2e%2e/secret.txt", "/../secret.txt"]) {
      const r = await fetch(base + path);
      assert.equal(r.status, 404, path);
    }
  });
});
