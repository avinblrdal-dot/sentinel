// Sentinel relay. Sensors POST heartbeats and events; family phones hold an
// EventSource (Server-Sent Events) stream and receive updates the moment
// they arrive. Everything is scoped by a household code.
//
// The household code is a shared secret, not real authentication. That is
// fine for a family demo on a home network and is NOT fine for a deployed
// product; docs/DESIGN.md lists what would replace it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { randomUUID } from "node:crypto";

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

const clean = (v, max = 64) => (typeof v === "string" ? v.slice(0, max) : "");

export function createApp({ staticDir, dataDir, offlineAfterS = 120, escalateAfterS = 300, now = Date.now } = {}) {
  const households = new Map();
  const logFile = dataDir ? join(dataDir, "events.jsonl") : null;

  function house(code) {
    let h = households.get(code);
    if (!h) {
      h = { sensors: new Map(), events: [], ids: new Set(), clients: new Set() };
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
    broadcast(code, "event", event);
    return true;
  }

  function broadcast(code, kind, data) {
    const h = households.get(code);
    if (!h) return;
    const msg = `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of h.clients) res.write(msg);
  }

  // Reload history so a restart does not forget tonight's alerts.
  if (dataDir) {
    mkdirSync(dataDir, { recursive: true });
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

  async function api(req, res, url) {
    const code = clean(req.headers["x-household"] || url.searchParams.get("household"));
    if (!code) return send(res, 400, { error: "missing household code" });
    const h = house(code);

    if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, snapshot(code));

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
    const rel = url.pathname === "/" ? "/index.html" : url.pathname === "/family" ? "/family.html" : url.pathname;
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

  return { handler, tick, snapshot, households };
}
