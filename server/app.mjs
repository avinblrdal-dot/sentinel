// Sentinel relay. Sensors POST heartbeats and events; family phones hold an
// EventSource (Server-Sent Events) stream and receive updates the moment
// they arrive. Everything is scoped by a household code.
//
// The household code is a shared secret, not real authentication. That is
// fine for a family demo on a home network and is NOT fine for a deployed
// product; docs/DESIGN.md lists what would replace it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { nightCsv, nightStats } from "./night.mjs";
import { loadVapidKeys, sendPush, validSubscription } from "./push.mjs";
import { basicSummary, LANGUAGES, summaryFacts, writeSummary } from "./summary.mjs";

const EVENT_TYPES = new Set([
  "fall_alert", "fall_cancelled", "fall_resolved", "breathing_pause", "test_alert",
]);
const MAX_BODY = 64 * 1024;
const MAX_EVENTS_PER_HOUSEHOLD = 500;
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json", ".wav": "audio/wav",
};

const MAX_PUSH_PER_HOUSEHOLD = 20;
const VITALS_KEEP_MS = 48 * 3600_000;  // heartbeats kept for night summaries
const SUMMARY_REUSE_MS = 10 * 60_000;  // a summary is rewritten at most this often

const clean = (v, max = 64) => (typeof v === "string" ? v.slice(0, max) : "");

/** What a family phone's notification says for each event, or null for none. */
export function pushMessage(e) {
  const where = e.room || "a room";
  const tag = (kind) => `${kind}-${e.sensorId}`;
  const m = {
    fall_alert: { title: `Possible fall: ${where}`, body: "Sentinel is asking if they're okay. Open to see more.", tag: tag("fall"), urgent: true },
    unanswered: { title: `No answer: ${where}`, body: "Nobody has answered the fall alert. If you can't reach them, call 911.", tag: tag("fall"), urgent: true },
    fall_resolved: { title: `${where}: they're okay`, body: "They tapped \"I'm okay\" on the sensor.", tag: tag("fall"), urgent: false },
    breathing_pause: { title: `Breathing pause: ${where}`, body: `About ${Math.round(e.durationS ?? 0)} seconds with no breathing movement.`, tag: e.id, urgent: false },
    offline: { title: `Sentinel stopped: ${where}`, body: "The phone in this room stopped reporting. Check that it's plugged in with the page open.", tag: tag("offline"), urgent: false },
    test_alert: { title: `Test alert: ${where}`, body: "Alerts reach this phone, even with Sentinel closed.", tag: e.id, urgent: false },
  }[e.type];
  if (!m) return null;
  return { ...m, title: e.replay ? `[Replay] ${m.title}` : m.title, eventId: e.id, type: e.type, at: e.at };
}

export function createApp({
  staticDir, dataDir, offlineAfterS = 120, escalateAfterS = 300, now = Date.now,
  push: { fetchImpl = globalThis.fetch, subject = "mailto:sentinel@example.com" } = {},
  ai: { client: aiClient } = {},
} = {}) {
  const households = new Map();
  const logFile = dataDir ? join(dataDir, "events.jsonl") : null;
  if (dataDir) mkdirSync(dataDir, { recursive: true });

  // Web Push subscriptions: household -> endpoint -> subscription.
  const vapid = loadVapidKeys(dataDir ? join(dataDir, "vapid.json") : null);
  const pushFile = dataDir ? join(dataDir, "push.json") : null;
  const subscriptions = new Map();
  if (pushFile && existsSync(pushFile)) {
    for (const [code, subs] of Object.entries(JSON.parse(readFileSync(pushFile, "utf8")))) {
      subscriptions.set(code, new Map(subs.map((x) => [x.endpoint, x])));
    }
  }
  const savePush = () => {
    if (pushFile) writeFileSync(pushFile, JSON.stringify(Object.fromEntries([...subscriptions].map(([c, m]) => [c, [...m.values()]]))));
  };
  const pushing = new Set();

  // Totals for the status dashboard (/dashboard). Counts only: nothing here
  // can identify a household, a room, or a reading.
  const startedAt = now();
  const metrics = { requests: 0, push: { delivered: 0, failed: 0, unsubscribed: 0 }, alertDelaysMs: [] };

  /** Send `event` to every subscribed family phone; or only to `only`. */
  function notify(code, event, only = null) {
    const msg = pushMessage(event);
    const subs = subscriptions.get(code);
    if (!msg || !subs) return;
    for (const sub of only ? [only] : [...subs.values()]) {
      const p = sendPush(sub, msg, vapid, { subject, fetchImpl, urgency: msg.urgent ? "high" : "normal", now })
        .then((status) => {
          // 404/410: the phone unsubscribed or the app was removed.
          if (status === 404 || status === 410) {
            metrics.push.unsubscribed++;
            subs.delete(sub.endpoint);
            savePush();
          } else if (status >= 400) {
            metrics.push.failed++;
            console.warn(`push to ${new URL(sub.endpoint).host}: HTTP ${status}`);
          } else metrics.push.delivered++;
        })
        .catch((e) => {
          metrics.push.failed++;
          console.warn("push failed:", e.message);
        })
        .finally(() => pushing.delete(p));
      pushing.add(p);
    }
  }

  function house(code) {
    let h = households.get(code);
    if (!h) {
      h = { sensors: new Map(), events: [], ids: new Set(), clients: new Set(), vitals: new Map() };
      households.set(code, h);
    }
    return h;
  }

  function record(code, event, persist = true) {
    const h = house(code);
    if (h.ids.has(event.id)) return false;
    h.ids.add(event.id);
    h.events.unshift(event);
    if (h.events.length > MAX_EVENTS_PER_HOUSEHOLD) {
      for (const old of h.events.splice(MAX_EVENTS_PER_HOUSEHOLD)) h.ids.delete(old.id);
    }
    if (persist && logFile) appendFileSync(logFile, JSON.stringify({ household: code, event }) + "\n");
    // How long a fall alert took from the phone to the relay (by the phone's
    // clock, so a phone with the wrong time skews it; clamped at zero).
    if (persist && event.type === "fall_alert" && event.receivedAt && !event.replay) {
      metrics.alertDelaysMs.push(Math.max(0, event.receivedAt - event.at));
      if (metrics.alertDelaysMs.length > 200) metrics.alertDelaysMs.shift();
    }
    broadcast(code, "event", event);
    notify(code, event);
    return true;
  }

  function broadcast(code, kind, data) {
    const h = households.get(code);
    if (!h) return;
    const msg = `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of h.clients) res.write(msg);
  }

  // Heartbeats over the last two days, per sensor: what night summaries and
  // the CSV export are computed from. Persisted so a restart keeps last night.
  const vitalsFile = dataDir ? join(dataDir, "vitals.jsonl") : null;
  function addVital(code, sensorId, vital, persist = true) {
    const h = house(code);
    let list = h.vitals.get(sensorId);
    if (!list) h.vitals.set(sensorId, (list = []));
    list.push(vital);
    const cutoff = now() - VITALS_KEEP_MS;
    if (list.length > 64 && list[0].at < cutoff) list.splice(0, list.findIndex((v) => v.at >= cutoff));
    if (persist && vitalsFile) appendFileSync(vitalsFile, JSON.stringify({ household: code, sensorId, ...vital }) + "\n");
  }
  if (vitalsFile && existsSync(vitalsFile)) {
    const cutoff = now() - VITALS_KEEP_MS;
    const keep = [];
    const last = new Map();
    for (const line of readFileSync(vitalsFile, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const { household, sensorId, ...vital } = JSON.parse(line);
        if (vital.at < cutoff) continue;
        addVital(household, sensorId, vital, false);
        last.set(`${household}\n${sensorId}`, { household, sensorId, ...vital });
        keep.push(line);
      } catch {
        // A torn last line after a crash; skip it.
      }
    }
    // Remember every sensor that reported recently, as offline until it
    // checks in again: a phone that died overnight still has a last night.
    for (const v of last.values()) {
      const h = house(v.household);
      if (!h.sensors.has(v.sensorId)) {
        h.sensors.set(v.sensorId, { sensorId: v.sensorId, room: v.room || "Room", presence: v.presence, bpm: v.bpm ?? null,
          battery: null, lastSeen: v.at, online: false });
      }
    }
    // Rewrite without the old lines so the file doesn't grow forever.
    writeFileSync(vitalsFile, keep.length ? keep.join("\n") + "\n" : "");
  }
  const summaries = new Map();

  // Reload history so a restart does not forget tonight's alerts.
  if (dataDir) {
    if (existsSync(logFile)) {
      for (const line of readFileSync(logFile, "utf8").split("\n").slice(-5000)) {
        if (!line.trim()) continue;
        try {
          const { household, event } = JSON.parse(line);
          const h = house(household);
          if (!h.ids.has(event.id)) {
            h.ids.add(event.id);
            h.events.unshift(event);
          }
        } catch {
          // A torn last line after a crash; skip it.
        }
      }
      for (const h of households.values()) h.events.sort((a, b) => b.at - a.at).splice(MAX_EVENTS_PER_HOUSEHOLD);
    }
  }

  function snapshot(code) {
    const h = house(code);
    return { sensors: [...h.sensors.values()], events: h.events.slice(0, 200) };
  }

  /** A fall alert nobody has acknowledged and the person has not resolved. */
  function isOpen(h, alert) {
    return !h.events.some((e) => (e.type === "ack" && e.eventId === alert.id)
      || (e.type === "fall_resolved" && e.sensorId === alert.sensorId && e.at > alert.at)
      || (e.type === "unanswered" && e.eventId === alert.id));
  }

  /**
   * Periodic checks. Call every few seconds.
   *  - sensors whose heartbeat stopped are marked offline
   *  - fall alerts nobody answered within escalateAfterS are escalated once,
   *    so a family phone left on a counter rings again
   */
  function tick() {
    const t = now();
    for (const [code, h] of households) {
      for (const a of h.events) {
        if (a.type !== "fall_alert" || t - a.receivedAt < escalateAfterS * 1000) continue;
        if (isOpen(h, a)) {
          record(code, { id: randomUUID(), type: "unanswered", at: t, eventId: a.id, sensorId: a.sensorId, room: a.room, ...(a.replay ? { replay: true } : {}) });
        }
      }
      for (const s of h.sensors.values()) {
        if (s.online && t - s.lastSeen > offlineAfterS * 1000) {
          s.online = false;
          broadcast(code, "sensor", s);
          record(code, { id: randomUUID(), type: "offline", at: t, sensorId: s.sensorId, room: s.room });
        }
      }
    }
  }

  function readJson(req) {
    return new Promise((resolveBody, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error("body too large"), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => {
        try {
          resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
        } catch {
          reject(Object.assign(new Error("invalid JSON"), { status: 400 }));
        }
      });
      req.on("error", reject);
    });
  }

  function send(res, status, body) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  }

  /** Relay status, totals only. Served without a household code. */
  function health() {
    const t = now();
    const hourly = (items) => {
      const out = new Array(24).fill(0);
      for (const at of items) {
        const age = Math.floor((t - at) / 3600_000);
        if (age >= 0 && age < 24) out[23 - age]++;
      }
      return out;
    };
    let sensors = 0, online = 0, live = 0, subscribed = 0, active = 0;
    const events = [], beats = [];
    for (const [code, h] of households) {
      if (h.sensors.size) active++;
      sensors += h.sensors.size;
      for (const x of h.sensors.values()) if (x.online) online++;
      live += h.clients.size;
      subscribed += subscriptions.get(code)?.size ?? 0;
      for (const e of h.events) if (t - e.at < 24 * 3600_000) events.push(e);
      for (const list of h.vitals.values()) for (const v of list) if (t - v.at < 24 * 3600_000) beats.push(v.at);
    }
    const real = events.filter((e) => !e.replay);
    const delays = [...metrics.alertDelaysMs].sort((a, b) => a - b);
    const q = (p) => (delays.length ? delays[Math.min(delays.length - 1, Math.round(p * (delays.length - 1)))] : null);
    const pushed = metrics.push.delivered + metrics.push.failed;
    return {
      ok: true,
      uptimeS: Math.round((t - startedAt) / 1000),
      households: active, sensors, sensorsOnline: online,
      liveFamilyConnections: live,
      pushSubscriptions: subscribed,
      push: { ...metrics.push, deliveredShare: pushed ? metrics.push.delivered / pushed : null },
      alerts: {
        fallAlerts24h: real.filter((e) => e.type === "fall_alert").length,
        unanswered24h: real.filter((e) => e.type === "unanswered").length,
        breathingPauses24h: real.filter((e) => e.type === "breathing_pause").length,
        medianDelayMs: q(0.5), p95DelayMs: q(0.95), measured: delays.length,
      },
      heartbeatsPerHour: hourly(beats),
      eventsPerHour: hourly(real.map((e) => e.at)),
      requests: metrics.requests,
      memoryMb: Math.round(process.memoryUsage().rss / 1e5) / 10,
      aiSummaries: process.env.SENTINEL_AI_SUMMARIES === "1",
    };
  }

  async function api(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/health") return send(res, 200, health());
    const code = clean(req.headers["x-household"] || url.searchParams.get("household"));
    if (!code) return send(res, 400, { error: "missing household code" });
    const h = house(code);

    if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, snapshot(code));
    if (req.method === "GET" && url.pathname === "/api/push/key") return send(res, 200, { publicKey: vapid.publicKey });

    if (req.method === "GET" && (url.pathname === "/api/night" || url.pathname === "/api/night.csv")) {
      const sensorId = clean(url.searchParams.get("sensor"));
      const to = Number(url.searchParams.get("to") ?? now());
      const from = Number(url.searchParams.get("from") ?? to - 14 * 3600_000);
      if (!sensorId || !h.sensors.has(sensorId)) return send(res, 404, { error: "unknown sensor" });
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 24 * 3600_000) {
        return send(res, 400, { error: "from/to must be a window of up to 24 hours" });
      }
      const vitals = h.vitals.get(sensorId) ?? [];
      if (url.pathname === "/api/night.csv") {
        res.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="sentinel-night-${new Date(to).toISOString().slice(0, 10)}.csv"`,
          "cache-control": "no-store",
        });
        return res.end(nightCsv(vitals, h.events, sensorId, from, to));
      }
      const stats = nightStats(vitals, h.events, sensorId, from, to);
      const room = h.sensors.get(sensorId).room;
      const lang = LANGUAGES[url.searchParams.get("lang")] ? url.searchParams.get("lang") : "en";
      let summary = { text: basicSummary(stats, room), source: "basic", lang: "en" };
      if (url.searchParams.get("ai") === "1" && stats.samples > 0) {
        const key = [code, sensorId, from, to, lang].join("|");
        const hit = summaries.get(key);
        if (hit && now() - hit.at < SUMMARY_REUSE_MS) summary = hit.summary;
        else {
          const written = await writeSummary(summaryFacts(stats, room), lang, { client: aiClient });
          if (written) {
            summary = { text: written.text, source: written.model, lang };
            summaries.set(key, { at: now(), summary });
            if (summaries.size > 500) summaries.delete(summaries.keys().next().value);
          }
        }
      }
      return send(res, 200, { stats, summary });
    }

    if (req.method === "GET" && url.pathname === "/api/stream") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        // no-transform and x-accel-buffering stop proxies (Cloudflare
        // tunnels, nginx) from holding events back to compress or batch them.
        "cache-control": "no-store, no-transform",
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      // Some proxies buffer the first couple of KB of a response; a comment
      // of padding pushes the snapshot straight through.
      res.write(`:${" ".repeat(2048)}\n\n`);
      res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot(code))}\n\n`);
      h.clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => {
        clearInterval(ping);
        h.clients.delete(res);
      });
      return;
    }

    if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
    const body = await readJson(req);

    if (url.pathname === "/api/heartbeat") {
      const id = clean(body.sensorId);
      if (!id) return send(res, 400, { error: "missing sensorId" });
      const prev = h.sensors.get(id);
      const s = {
        sensorId: id,
        room: clean(body.room, 80) || prev?.room || "Room",
        presence: clean(body.presence, 16) || "unclear",
        bpm: typeof body.bpm === "number" && Number.isFinite(body.bpm) ? body.bpm : null,
        battery: typeof body.battery === "number" ? body.battery : null,
        charging: typeof body.charging === "boolean" ? body.charging : undefined,
        lastSeen: now(), // the server's clock, never the phone's
        online: true,
      };
      h.sensors.set(id, s);
      addVital(code, id, { at: s.lastSeen, presence: s.presence, bpm: s.bpm, room: s.room, ...(body.replay === true ? { replay: true } : {}) });
      if (prev && !prev.online) record(code, { id: randomUUID(), type: "online", at: now(), sensorId: id, room: s.room });
      broadcast(code, "sensor", s);
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/api/events") {
      const id = clean(body.sensorId);
      const events = Array.isArray(body.events) ? body.events.slice(0, 50) : [];
      if (!id) return send(res, 400, { error: "missing sensorId" });
      let accepted = 0;
      for (const e of events) {
        if (!e || !EVENT_TYPES.has(e.type) || typeof e.id !== "string") continue;
        const ev = {
          id: clean(e.id, 64),
          type: e.type,
          at: typeof e.at === "number" ? e.at : now(),
          receivedAt: now(),
          sensorId: id,
          room: clean(body.room, 80) || h.sensors.get(id)?.room || "Room",
        };
        if (typeof e.probability === "number") ev.probability = e.probability;
        if (typeof e.durationS === "number") ev.durationS = e.durationS;
        if (e.replay === true) ev.replay = true;
        if (record(code, ev)) accepted++;
      }
      // Duplicates count as delivered: the sensor retried something we have.
      return send(res, 200, { ok: true, accepted });
    }

    if (url.pathname === "/api/push/subscribe") {
      const sub = validSubscription(body.subscription);
      if (!sub) return send(res, 400, { error: "not a push subscription from a known push service" });
      let subs = subscriptions.get(code);
      if (!subs) subscriptions.set(code, (subs = new Map()));
      if (!subs.has(sub.endpoint) && subs.size >= MAX_PUSH_PER_HOUSEHOLD) return send(res, 409, { error: "too many phones subscribed" });
      subs.set(sub.endpoint, sub);
      savePush();
      if (body.test === true) notify(code, { id: randomUUID(), type: "test_alert", at: now(), sensorId: "push", room: "Sentinel" }, sub);
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/api/push/unsubscribe") {
      const removed = subscriptions.get(code)?.delete(clean(body.endpoint, 1024)) ?? false;
      if (removed) savePush();
      return send(res, 200, { ok: true, removed });
    }

    if (url.pathname === "/api/ack") {
      const eventId = clean(body.eventId);
      if (!h.events.some((e) => e.id === eventId)) return send(res, 404, { error: "unknown event" });
      const target = h.events.find((e) => e.id === eventId);
      record(code, { id: randomUUID(), type: "ack", at: now(), eventId, sensorId: target.sensorId, room: target.room, ackedBy: clean(body.by, 40) || "Family" });
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: "not found" });
  }

  function serveStatic(req, res, url) {
    if (!staticDir) return send(res, 404, { error: "no static files configured" });
    const root = resolve(staticDir);
    const rel = url.pathname === "/" ? "/index.html" : url.pathname === "/family" ? "/family.html"
      : url.pathname === "/dashboard" ? "/dashboard.html" : url.pathname;
    const file = normalize(join(root, decodeURIComponent(rel)));
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: "not found" });
    res.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      // Hashed assets are immutable; HTML and the model must revalidate.
      "cache-control": file.includes(`${join(root, "assets")}`) ? "public, max-age=31536000, immutable" : "no-cache",
      ...(file.endsWith("sw.js") ? { "service-worker-allowed": "/" } : {}),
    });
    res.end(readFileSync(file));
  }

  async function handler(req, res) {
    const url = new URL(req.url, "http://relay");
    metrics.requests++;
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type, x-household");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    try {
      if (url.pathname.startsWith("/api/")) return await api(req, res, url);
      return serveStatic(req, res, url);
    } catch (e) {
      send(res, e.status ?? 500, { error: e.status ? e.message : "server error" });
      if (!e.status) console.error(e);
    }
  }

  /** Resolves once every push in flight has been sent (for tests). */
  const flushPush = () => Promise.all([...pushing]);
  return { handler, tick, snapshot, households, health, flushPush, vapidPublicKey: vapid.publicKey };
}
