// The family view: what a relative keeps open on their own phone.
import "./theme.css";
import { ago, clear, clock, h, store } from "./dom";

interface Sensor {
  sensorId: string;
  room: string;
  presence: string;
  bpm: number | null;
  battery: number | null;
  charging?: boolean;
  lastSeen: number;
  online: boolean;
}

interface FeedEvent {
  id: string;
  type: string;
  at: number;
  room: string;
  sensorId: string;
  ackedBy?: string;
  eventId?: string;
  durationS?: number;
  probability?: number;
  replay?: boolean;
}

const settings = store("sentinel.family", {
  household: "", name: "", largeText: false,
  /** Morning summary: language, AI on or off (off by default), and which window. */
  lang: "en" as "en" | "hi" | "kn",
  aiSummary: false,
  window: "night" as "night" | "12h",
});
const root = document.getElementById("app")!;
const state = { sensors: new Map<string, Sensor>(), events: [] as FeedEvent[], connected: false, sound: false, polling: false };
let source: EventSource | null = null;
let pollTimer = 0;
const POLL_MS = 3000;
/** How long to wait for the live stream before falling back to polling. */
const STREAM_GRACE_MS = 5000;
let alarm: AudioContext | null = null;

// ---- alerts with the page closed (Web Push; see server/push.mjs) ----------

type PushStatus = "checking" | "unsupported" | "needs-install" | "denied" | "off" | "on" | "busy";
let push: { status: PushStatus; error: string } = { status: "checking", error: "" };

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function pushSupported(): boolean {
  return window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function api(path: string, body: unknown) {
  return fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-household": settings.get().household },
    body: JSON.stringify(body),
  });
}

async function relayKey(): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(`/api/push/key?household=${encodeURIComponent(settings.get().household)}`, { cache: "no-store" });
  const { publicKey } = await res.json();
  const b = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => a !== null && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

/** Work out the current state, and re-register an existing subscription. */
async function checkPush() {
  if (!pushSupported()) {
    push = { status: isIos && !standalone ? "needs-install" : "unsupported", error: "" };
    return render();
  }
  if (Notification.permission === "denied") {
    push = { status: "denied", error: "" };
    return render();
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && settings.get().household) {
      const key = await relayKey();
      // If the relay's keys changed (its data folder was reset), the old
      // subscription is dead: replace it rather than fail silently.
      if (!sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe();
        push = { status: "off", error: "" };
        return void enablePush(false);
      }
      // Idempotent, and repairs a relay that lost its list.
      await api("/api/push/subscribe", { subscription: sub.toJSON() });
    }
    push = { status: sub ? "on" : "off", error: "" };
  } catch (e) {
    push = { status: "off", error: e instanceof Error ? e.message : String(e) };
  }
  render();
}

async function enablePush(test = true) {
  push = { status: "busy", error: "" };
  render();
  try {
    if ((await Notification.requestPermission()) !== "granted") {
      push = { status: "denied", error: "" };
      return render();
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: await relayKey() });
    const res = await api("/api/push/subscribe", { subscription: sub.toJSON(), test });
    if (!res.ok) throw new Error((await res.json()).error ?? `relay said ${res.status}`);
    push = { status: "on", error: "" };
  } catch (e) {
    push = { status: "off", error: e instanceof Error ? e.message : String(e) };
  }
  render();
}

async function disablePush() {
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) {
      await api("/api/push/unsubscribe", { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
  } finally {
    push = { status: "off", error: "" };
    render();
  }
}

async function testPush() {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) await api("/api/push/subscribe", { subscription: sub.toJSON(), test: true });
}

function pushPanel(): HTMLElement | null {
  const say: Record<PushStatus, () => HTMLElement | null> = {
    checking: () => null,
    busy: () => h("p", { class: "notice" }, "Setting up phone alerts…"),
    on: () => h("p", { class: "notice" }, "Phone alerts are on: a fall alert reaches this phone even with this page closed. ",
      h("button", { type: "button", onclick: () => void testPush() }, "Send a test"), " ",
      h("button", { type: "button", onclick: () => void disablePush() }, "Turn off")),
    off: () => h("p", { class: "notice" }, "Get fall alerts even when this page is closed. ",
      h("button", { class: "primary", type: "button", onclick: () => void enablePush() }, "Turn on phone alerts")),
    "needs-install": () => h("p", { class: "notice" }, "On iPhone, alerts with the page closed need Sentinel on your Home Screen: tap Share, then Add to Home Screen, and open Sentinel Family from there. Until then, keep this page open."),
    denied: () => h("p", { class: "notice" }, "Notifications are blocked for this site. Allow them in your browser's site settings to get alerts with this page closed."),
    unsupported: () => h("p", { class: "notice" }, "This browser can't show alerts with the page closed. Keep this page open, or use Chrome or Safari."),
  };
  const panel = say[push.status]();
  if (panel && push.error) panel.append(h("span", { class: "small" }, ` (${push.error})`));
  return panel;
}

// ---- last night: summary, numbers, and CSV (server/night.mjs, summary.mjs) ----

interface NightStats {
  samples: number;
  replay: boolean;
  minutesMonitored: number;
  minutesResting: number;
  breathing: { typicalBpm: number | null };
  pauses: { count: number; longestS: number };
  falls: { alerts: number; cancelledInRoom: number; unanswered: number };
  wentOffline: number;
}

interface Night {
  stats?: NightStats;
  summary?: { text: string; source: string; lang: string };
  error?: string;
  fetchedAt: number;
  key: string;
}

const nights = new Map<string, Night>();
const NIGHT_REFRESH_MS = 10 * 60_000;
const LANG_NAMES = { en: "English", hi: "हिन्दी", kn: "ಕನ್ನಡ" } as const;

/** "7.5 h", or "12 min" under an hour. Mirrors duration() in server/summary.mjs. */
const span = (minutes: number) => (minutes < 59.5 ? `${Math.round(minutes)} min` : `${Math.round(minutes / 6) / 10} h`);

/** Last night (8 pm to 10 am, local time), or the last 12 hours for demos. */
function nightWindow(now = Date.now()): { from: number; to: number } {
  if (settings.get().window === "12h") return { from: now - 12 * 3600_000, to: now };
  const end = new Date(now);
  end.setHours(10, 0, 0, 0);
  const start = new Date(end);
  start.setDate(start.getDate() - 1);
  start.setHours(20, 0, 0, 0);
  return { from: start.getTime(), to: Math.min(now, end.getTime()) };
}

function nightQuery(sensorId: string): string {
  const s = settings.get();
  const { from, to } = nightWindow();
  const q = new URLSearchParams({ household: s.household, sensor: sensorId, from: String(from), to: String(to), lang: s.lang });
  if (s.aiSummary) q.set("ai", "1");
  return q.toString();
}

async function loadNight(sensorId: string, force = false) {
  const s = settings.get();
  const key = `${s.lang}|${s.aiSummary}|${s.window}`;
  const have = nights.get(sensorId);
  if (!force && have && have.key === key && Date.now() - have.fetchedAt < NIGHT_REFRESH_MS) return;
  nights.set(sensorId, { ...have, fetchedAt: Date.now(), key });
  try {
    const res = await fetch(`/api/night?${nightQuery(sensorId)}`, { cache: "no-store" });
    const body = await res.json();
    nights.set(sensorId, res.ok ? { ...body, fetchedAt: Date.now(), key } : { error: body.error ?? `HTTP ${res.status}`, fetchedAt: Date.now(), key });
  } catch (e) {
    nights.set(sensorId, { error: e instanceof Error ? e.message : String(e), fetchedAt: Date.now(), key });
  }
  render();
}

function changeNightSetting(patch: Partial<ReturnType<typeof settings.get>>) {
  settings.set({ ...settings.get(), ...patch });
  for (const id of state.sensors.keys()) void loadNight(id, true);
  render();
}

function nightPanel(x: Sensor): HTMLElement {
  const n = nights.get(x.sensorId);
  const s = settings.get();
  const st = n?.stats;
  const facts = st && st.samples > 0
    ? [
      `watched ${span(st.minutesMonitored)}`,
      `resting ${span(st.minutesResting)}`,
      st.breathing.typicalBpm ? `about ${Math.round(st.breathing.typicalBpm)} breaths/min` : null,
      `${st.pauses.count} breathing pause${st.pauses.count === 1 ? "" : "s"}`,
      `${st.falls.alerts} fall alert${st.falls.alerts === 1 ? "" : "s"}`,
    ].filter(Boolean).join(" · ")
    : null;
  const byAi = n?.summary && n.summary.source !== "basic";
  return h("div", { class: "panel" },
    h("div", { class: "panel-head" }, h("span", {}, `${s.window === "12h" ? "Last 12 hours" : "Last night"} · ${x.room || "Room"}`)),
    n?.error ? h("p", { class: "muted" }, `Couldn't load the summary: ${n.error}`)
      : !n?.summary ? h("p", { class: "muted" }, "Loading…")
        : h("p", { class: "night-note", lang: n.summary.lang }, n.summary.text),
    facts ? h("p", { class: "muted small" }, facts) : null,
    n?.summary ? h("p", { class: "muted small" }, byAi
      ? `Written by Claude (${n.summary.source}), an AI model, from the numbers above. Not medical advice.`
      : "Basic summary from the numbers above. Not medical advice.") : null,
    h("div", { class: "row" },
      h("select", { "aria-label": "Summary language", onchange: (e: Event) => changeNightSetting({ lang: (e.target as HTMLSelectElement).value as "en" | "hi" | "kn" }) },
        ...(Object.entries(LANG_NAMES) as [keyof typeof LANG_NAMES, string][]).map(([code, name]) => h("option", { value: code, selected: code === s.lang }, name))),
      h("select", { "aria-label": "Time window", onchange: (e: Event) => changeNightSetting({ window: (e.target as HTMLSelectElement).value as "night" | "12h" }) },
        h("option", { value: "night", selected: s.window === "night" }, "Last night"),
        h("option", { value: "12h", selected: s.window === "12h" }, "Last 12 hours")),
      h("a", { class: "button", href: `/api/night.csv?${nightQuery(x.sensorId)}`, download: "" }, "Download data (CSV)"),
    ),
    h("label", { class: "check" },
      h("input", { type: "checkbox", checked: s.aiSummary, onchange: (e: Event) => changeNightSetting({ aiSummary: (e.target as HTMLInputElement).checked }) }),
      " Write the summary with AI. This sends last night's numbers and the room's name (never audio) to Anthropic's Claude.",
    ),
    n?.summary?.source === "basic" && st && st.samples > 0 && (s.aiSummary || s.lang !== "en")
      ? h("p", { class: "muted small" }, s.aiSummary
        ? "AI summaries aren't turned on for this relay, so this is the basic summary, in English."
        : `The basic summary is in English. Turn on AI to get it in ${LANG_NAMES[s.lang]}.`)
      : null,
  );
}

const WORDS: Record<string, string> = {
  resting: "Resting", moving: "Moving", empty: "Room empty", unclear: "Still", calibrating: "Starting up",
};

function eventText(e: FeedEvent): string {
  switch (e.type) {
    case "fall_alert": return "Possible fall";
    case "fall_cancelled": return "Possible fall, cancelled from the room";
    case "fall_resolved": return "Said they are okay";
    case "breathing_pause": return `Breathing paused ${Math.round(e.durationS ?? 0)} s`;
    case "offline": return "Sensor went offline";
    case "online": return "Sensor back online";
    case "test_alert": return "Test alert";
    case "ack": return `${e.ackedBy || "Someone"} is handling it`;
    case "unanswered": return "No one has responded to the fall alert";
    default: return e.type;
  }
}

/**
 * Alerts still needing someone: a fall (or test) alert with no "I'm handling
 * it" acknowledgement and no later "I'm okay" from the same room.
 */
function openAlerts(): FeedEvent[] {
  return state.events.filter((e) => {
    if (e.type !== "fall_alert" && e.type !== "test_alert") return false;
    const acked = state.events.some((x) => x.type === "ack" && x.eventId === e.id);
    const resolved = state.events.some((x) => x.type === "fall_resolved" && x.sensorId === e.sensorId && x.at > e.at);
    return !acked && !resolved;
  });
}

const escalated = (alert: FeedEvent) => state.events.some((x) => x.type === "unanswered" && x.eventId === alert.id);

function ring() {
  if (!state.sound || !alarm) return;
  const t = alarm.currentTime;
  for (let i = 0; i < 6; i++) {
    const o = alarm.createOscillator();
    const g = alarm.createGain();
    o.frequency.value = i % 2 ? 660 : 880;
    g.gain.setValueAtTime(0.3, t + i * 0.35);
    g.gain.setValueAtTime(0, t + i * 0.35 + 0.28);
    o.connect(g).connect(alarm.destination);
    o.start(t + i * 0.35);
    o.stop(t + i * 0.35 + 0.3);
  }
}

function onEvent(e: FeedEvent) {
  if (state.events.some((x) => x.id === e.id)) return;
  state.events.unshift(e);
  state.events.length = Math.min(state.events.length, 200);
  if (e.type === "fall_alert" || e.type === "test_alert" || e.type === "unanswered") ring();
}

/**
 * Live updates use Server-Sent Events. Some networks and proxies (including
 * free Cloudflare quick tunnels) hold the stream back, so if no snapshot
 * arrives within a few seconds we switch to asking every 3 seconds. Alerts
 * still arrive; they are just up to 3 seconds later.
 */
function connect() {
  source?.close();
  window.clearInterval(pollTimer);
  state.polling = false;
  const { household } = settings.get();
  if (!household) return;
  let gotSnapshot = false;
  source = new EventSource(`/api/stream?household=${encodeURIComponent(household)}`);
  source.addEventListener("error", () => { state.connected = false; render(); });
  source.addEventListener("snapshot", (m) => {
    gotSnapshot = true;
    state.connected = true;
    const snap = JSON.parse((m as MessageEvent).data) as { sensors: Sensor[]; events: FeedEvent[] };
    state.sensors = new Map(snap.sensors.map((x) => [x.sensorId, x]));
    state.events = snap.events;
    render();
  });
  source.addEventListener("sensor", (m) => {
    const x = JSON.parse((m as MessageEvent).data) as Sensor;
    state.sensors.set(x.sensorId, x);
    render();
  });
  source.addEventListener("event", (m) => {
    onEvent(JSON.parse((m as MessageEvent).data) as FeedEvent);
    render();
  });
  window.setTimeout(() => {
    if (gotSnapshot) return;
    source?.close();
    source = null;
    startPolling(household);
  }, STREAM_GRACE_MS);
}

function startPolling(household: string) {
  state.polling = true;
  let first = true;
  const poll = async () => {
    try {
      const res = await fetch(`/api/state?household=${encodeURIComponent(household)}`, { cache: "no-store" });
      const snap = (await res.json()) as { sensors: Sensor[]; events: FeedEvent[] };
      state.connected = true;
      state.sensors = new Map(snap.sensors.map((x) => [x.sensorId, x]));
      if (first) {
        state.events = snap.events;
        first = false;
      } else {
        // Oldest first, so the newest ends up on top.
        for (const e of [...snap.events].reverse()) onEvent(e);
      }
    } catch {
      state.connected = false;
    }
    render();
  };
  void poll();
  pollTimer = window.setInterval(poll, POLL_MS);
}

async function acknowledge(e: FeedEvent) {
  const { household, name } = settings.get();
  await fetch("/api/ack", {
    method: "POST",
    headers: { "content-type": "application/json", "x-household": household },
    body: JSON.stringify({ eventId: e.id, sensorId: e.sensorId, by: name || "Family" }),
  });
}

function render() {
  clear(root);
  const s = settings.get();
  document.documentElement.classList.toggle("large", s.largeText);
  const main = h("main", { class: "wrap" });
  root.append(main);

  main.append(h("div", { class: "bar" },
    h("img", { src: `${import.meta.env.BASE_URL}logo.svg`, alt: "" }),
    h("span", { class: "room" }, "Sentinel Family"),
    h("span", { class: "spacer" }),
    h("span", {}, h("span", { class: `dot ${state.connected ? "ok" : "bad"}` }), !state.connected ? "Not connected" : state.polling ? "Live (every 3 s)" : "Live"),
  ));

  if (!s.household) {
    const code = h("input", { placeholder: "Same code as the sensor", autocomplete: "off" });
    const name = h("input", { placeholder: "Shown when you respond to an alert", autocomplete: "off" });
    main.append(
      h("div", { style: "text-align:center" }, h("img", { src: `${import.meta.env.BASE_URL}logo.svg`, alt: "", style: "width:140px" })),
      h("h1", {}, "Sentinel Family"),
      h("p", { class: "sub" }, "See how the people you care about are doing, and get an alert if a sensor thinks someone fell."),
      h("label", { class: "field" }, h("span", {}, "Household code"), code),
      h("label", { class: "field" }, h("span", {}, "Your name"), name),
      h("div", { class: "row" }, h("button", { class: "primary big", type: "button", onclick: () => {
        settings.set({ ...settings.get(), household: code.value.trim(), name: name.value.trim() });
        connect();
        void checkPush();
        render();
      } }, "Connect")),
    );
    return;
  }

  for (const a of openAlerts()) {
    main.append(h("section", { class: "banner", role: "alert" },
      h("div", { class: "say" }, `${a.type === "test_alert" ? "Test alert" : "Possible fall"} in ${a.room}${a.replay ? " (replay)" : ""}`),
      h("p", {}, a.type === "test_alert" ? `${clock(a.at)}. Sent from the sensor to check that alerts reach you.`
        : `${clock(a.at)}, ${ago(a.at)}. Nobody tapped "I'm okay" on the sensor during the countdown.`),
      escalated(a) ? h("p", {}, h("strong", {}, "No one in the family has responded yet. If you can't reach them, call 911.")) : null,
      h("div", { class: "row" }, h("button", { type: "button", onclick: () => void acknowledge(a) }, "I'm handling it")),
    ));
  }

  if (!state.sound) {
    main.append(h("p", { class: "notice" },
      "Alert sound is off. ",
      h("button", { type: "button", onclick: () => { alarm = new AudioContext(); void alarm.resume(); state.sound = true; render(); } }, "Turn on alert sound"),
    ));
  }

  const pp = pushPanel();
  if (pp) main.append(pp);

  const rooms = h("div", { class: "rooms" });
  const now = Date.now();
  const sensors = [...state.sensors.values()].sort((a, b) => a.room.localeCompare(b.room));
  if (!sensors.length) rooms.append(h("p", { class: "muted" }, "No sensors have checked in with this code yet."));
  for (const x of sensors) {
    const word = x.online ? WORDS[x.presence] ?? x.presence : "Offline";
    const detail = x.online && x.presence === "resting" && x.bpm ? `, ${Math.round(x.bpm)} breaths/min` : "";
    const power = x.battery == null ? "" : ` · battery ${Math.round(x.battery * 100)}%`;
    // An unplugged sensor dies overnight without anyone noticing; say so.
    const warn = !x.online
      ? "This sensor stopped checking in. Its phone may be off, unplugged, or out of Wi-Fi."
      : x.charging === false ? "The sensor phone is not charging. Plug it in so it lasts the night." : null;
    rooms.append(h("div", { class: `roomcard${x.online ? "" : " offline"}` },
      h("span", { class: "name" }, x.room || "Unnamed room"),
      h("span", { class: "state" }, h("span", { class: `dot ${x.online ? "ok" : "warn"}` }), word + detail),
      h("span", { class: "seen" }, `Last check-in ${ago(x.lastSeen, now)}${power}`),
      warn ? h("span", { class: "warn" }, warn) : null,
    ));
  }
  main.append(h("h2", { style: "margin-top:16px" }, "Rooms"), rooms);
  for (const x of sensors) {
    void loadNight(x.sensorId);
    main.append(nightPanel(x));
  }

  const log = h("ul", { class: "log" });
  const shown = state.events.slice(0, 25);
  if (!shown.length) log.append(h("li", {}, h("span", { class: "when" }, ""), h("span", { class: "muted" }, "Nothing has happened yet.")));
  for (const e of shown) {
    const urgent = e.type === "fall_alert" || e.type === "offline" || e.type === "unanswered";
    log.append(h("li", {}, h("span", { class: "when" }, clock(e.at)), h("span", { class: urgent ? "alerted" : "" }, `${eventText(e)} · ${e.room}${e.replay ? " (replay)" : ""}`)));
  }
  main.append(h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, "Recent")), log));
  main.append(h("div", { class: "row" },
    h("button", { type: "button", onclick: () => { if (push.status === "on") void disablePush(); settings.set({ ...settings.get(), household: "" }); source?.close(); window.clearInterval(pollTimer); state.sensors.clear(); state.events = []; render(); } }, "Change household"),
    h("button", { type: "button", onclick: () => { settings.set({ ...settings.get(), largeText: !settings.get().largeText }); render(); } }, settings.get().largeText ? "Normal text" : "Larger text"),
  ));
}

window.setInterval(render, 15_000);
connect();
render();


// Installable and usable offline once loaded (see public/sw.js). Service
// workers need a secure page; localhost counts as secure.
if ("serviceWorker" in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("service worker:", e));
}
void checkPush();
