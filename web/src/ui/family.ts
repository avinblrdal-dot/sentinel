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

const settings = store("sentinel.family", { household: "", name: "", largeText: false });
const root = document.getElementById("app")!;
const state = { sensors: new Map<string, Sensor>(), events: [] as FeedEvent[], connected: false, sound: false, polling: false };
let source: EventSource | null = null;
let pollTimer = 0;
const POLL_MS = 3000;
/** How long to wait for the live stream before falling back to polling. */
const STREAM_GRACE_MS = 5000;
let alarm: AudioContext | null = null;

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

  const log = h("ul", { class: "log" });
  const shown = state.events.slice(0, 25);
  if (!shown.length) log.append(h("li", {}, h("span", { class: "when" }, ""), h("span", { class: "muted" }, "Nothing has happened yet.")));
  for (const e of shown) {
    const urgent = e.type === "fall_alert" || e.type === "offline" || e.type === "unanswered";
    log.append(h("li", {}, h("span", { class: "when" }, clock(e.at)), h("span", { class: urgent ? "alerted" : "" }, `${eventText(e)} · ${e.room}${e.replay ? " (replay)" : ""}`)));
  }
  main.append(h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, "Recent")), log));
  main.append(h("div", { class: "row" },
    h("button", { type: "button", onclick: () => { settings.set({ ...settings.get(), household: "" }); source?.close(); window.clearInterval(pollTimer); state.sensors.clear(); state.events = []; render(); } }, "Change household"),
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
