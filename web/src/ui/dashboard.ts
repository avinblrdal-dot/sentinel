// Relay status: is the backend healthy, and are alerts getting through?
// Reads /api/health every 5 s. Totals only, by design: this page needs no
// household code, so it must never show anything about a household.
import "./theme.css";
import { clear, h } from "./dom";

interface Health {
  uptimeS: number;
  households: number;
  sensors: number;
  sensorsOnline: number;
  liveFamilyConnections: number;
  pushSubscriptions: number;
  push: { delivered: number; failed: number; unsubscribed: number; deliveredShare: number | null };
  alerts: { fallAlerts24h: number; unanswered24h: number; breathingPauses24h: number; medianDelayMs: number | null; p95DelayMs: number | null; measured: number };
  heartbeatsPerHour: number[];
  eventsPerHour: number[];
  requests: number;
  memoryMb: number;
  aiSummaries: boolean;
}

const root = document.getElementById("app")!;
const REFRESH_MS = 5000;
let last: Health | null = null;
let error = "";
let updated = 0;

function uptime(s: number): string {
  const d = Math.floor(s / 86400);
  const hh = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${hh} h` : hh ? `${hh} h ${m} min` : `${m} min`;
}

const seconds = (ms: number | null) => (ms == null ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

function tile(label: string, value: string, note?: string): HTMLElement {
  return h("div", { class: "tile" },
    h("span", { class: "tile-label" }, label),
    h("span", { class: "tile-value" }, value),
    note ? h("span", { class: "tile-note" }, note) : null);
}

const SVG = "http://www.w3.org/2000/svg";
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, ...kids: (SVGElement | string)[]) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of kids) el.append(c);
  return el;
}

/** 24 hourly columns, oldest on the left. Each bar carries a hover tooltip. */
function hourlyChart(title: string, unit: string, values: number[]): HTMLElement {
  if (!values.some((v) => v > 0)) {
    return h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, title)),
      h("p", { class: "muted" }, "None in the last 24 hours."));
  }
  const W = 720, H = 160, top = 14, base = H - 26, slot = W / values.length;
  const max = Math.max(1, ...values);
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${title}: ${values.reduce((a, b) => a + b, 0)} in the last 24 hours`, class: "hourly" });
  chart.append(svg("line", { x1: 0, x2: W, y1: base, y2: base, class: "axis" }));
  values.forEach((v, i) => {
    const bw = Math.min(24, slot - 4);
    const x = i * slot + (slot - bw) / 2;
    const bh = v ? Math.max(2, ((base - top) * v) / max) : 0;
    const ago = values.length - 1 - i;
    const hit = svg("g", {},
      // Hit target the full column height, wider than the bar.
      svg("rect", { x: i * slot, y: top, width: slot, height: base - top, class: "hit" }),
      svg("title", {}, `${v} ${unit}${v === 1 ? "" : "s"}, ${ago === 0 ? "this hour" : `${ago} h ago`}`));
    if (bh) hit.prepend(svg("rect", { x, y: base - bh, width: bw, height: bh, rx: 4, class: "bar" }));
    chart.append(hit);
  });
  chart.append(
    svg("text", { x: 0, y: H - 6, class: "tick" }, "24 h ago"),
    svg("text", { x: W / 2, y: H - 6, class: "tick", "text-anchor": "middle" }, "12 h ago"),
    svg("text", { x: W, y: H - 6, class: "tick", "text-anchor": "end" }, "now"),
    svg("text", { x: 0, y: 10, class: "tick" }, `max ${max}`),
  );
  return h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, title)), chart);
}

function render() {
  clear(root);
  const main = h("main", { class: "wrap" });
  root.append(main);
  main.append(h("div", { class: "bar" },
    h("img", { src: `${import.meta.env.BASE_URL}logo.svg`, alt: "" }),
    h("span", { class: "room" }, "Sentinel relay"),
    h("span", { class: "spacer" }),
    h("span", {}, h("span", { class: `dot ${error ? "bad" : "ok"}` }), error ? "Unreachable" : "Running"),
  ));
  main.append(h("p", { class: "muted small" }, "Totals across every household on this relay. Nothing here identifies a household, a room, or a reading."));
  if (error) main.append(h("p", { class: "notice" }, `Couldn't reach the relay: ${error}`));
  const x = last;
  if (!x) return;
  const pushed = x.push.delivered + x.push.failed;
  main.append(h("div", { class: "tiles" },
    tile("Uptime", uptime(x.uptimeS)),
    tile("Sensors online", `${x.sensorsOnline} of ${x.sensors}`, `${x.households} household${x.households === 1 ? "" : "s"}`),
    tile("Family phones live", String(x.liveFamilyConnections), `${x.pushSubscriptions} with lock-screen alerts`),
    tile("Push delivered", x.push.deliveredShare == null ? "—" : `${Math.round(x.push.deliveredShare * 100)}%`, `${pushed} sent, ${x.push.unsubscribed} unsubscribed`),
    tile("Fall alert arrival", seconds(x.alerts.medianDelayMs), x.alerts.measured ? `median of ${x.alerts.measured}; 95% within ${seconds(x.alerts.p95DelayMs)}` : "no real alerts yet"),
    tile("Last 24 hours", `${x.alerts.fallAlerts24h} fall alert${x.alerts.fallAlerts24h === 1 ? "" : "s"}`, `${x.alerts.unanswered24h} unanswered, ${x.alerts.breathingPauses24h} breathing pauses`),
  ));
  main.append(hourlyChart("Heartbeats per hour", "heartbeat", x.heartbeatsPerHour));
  main.append(hourlyChart("Events per hour (not counting replays)", "event", x.eventsPerHour));
  main.append(h("p", { class: "muted small" },
    `${x.requests.toLocaleString()} requests served · ${x.memoryMb} MB memory · AI summaries ${x.aiSummaries ? "on" : "off"} · updated ${new Date(updated).toLocaleTimeString()}`));
}

async function refresh() {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    last = await res.json();
    error = "";
    updated = Date.now();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  render();
}

render();
void refresh();
window.setInterval(refresh, REFRESH_MS);
