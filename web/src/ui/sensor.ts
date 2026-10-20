// The sensor app: the phone on the shelf.
import "./theme.css";
import { AudioEngine, type CaptureReport } from "../audio/engine";
import { bandTest, rawPathTest, type BandResult, type RawResult } from "../audio/diagnostics";
import { KeepAwake } from "../audio/wakelock";
import { CONFIG } from "../dsp/config";
import { BAND_ORDER, withBand, type BandName } from "../dsp/bands";
import { validateModel, type SentinelModel } from "../dsp/model";
import { validateNetwork, type SentinelNetwork } from "../dsp/nn";
import { newCheckState, nextCheckStep, type CheckState } from "../engine/autocheck";
import { settledReading, updateCalibration, type RoomCalibration } from "../engine/calibration";
import { SentinelPipeline, type RoomState, type SentinelEvent } from "../engine/pipeline";
import { newId, RelayClient, type LinkStatus } from "../net/relay";
import { clearTakes, listTakes, saveTake } from "../net/takes";
import { decodeWav, encodeWav } from "../net/wav";
import { zip } from "../net/zip";
import { clear, clock, h, store } from "./dom";
import { drawStrip, drawTrace } from "./trace";

const APP_VERSION = "0.1.0";

const LABELS: Record<string, string> = {
  fall: "Fall onto mat",
  sit: "Sit down",
  stand: "Stand up",
  lie: "Lie down",
  walk: "Walk past",
  other: "Other motion",
};
const SAID: Record<string, string> = {
  fall: "possible fall", sit: "sat down", stand: "stood up", lie: "lay down",
  walk: "walked", other: "moved", unclassified: "moved",
};

const settings = store("sentinel.settings", {
  room: "",
  household: "",
  relay: location.origin,
  sensorId: newId(),
  person: "P1",
  placement: "shelfA",
  largeText: false,
  band: "standard" as BandName,
  /** Transmit level, dB; lowered automatically if this phone is audible. */
  levelDb: 0,
  calibration: null as null | RoomCalibration,
});

/**
 * The config this phone actually runs with: the shared defaults plus this
 * room's calibration. The pipeline reads thresholds from it on every update,
 * so recalibrating takes effect immediately.
 */
let deviceCfg: typeof CONFIG = withBand(CONFIG, settings.get().band);
function applyCalibration() {
  const c = settings.get().calibration;
  deviceCfg.respiration.min_presence_db = c ? c.minPresenceDb : CONFIG.respiration.min_presence_db;
}
function applyBand(band: BandName) {
  settings.set({ ...settings.get(), band });
  const cal = deviceCfg.respiration.min_presence_db;
  deviceCfg = withBand(CONFIG, band);
  deviceCfg.respiration.min_presence_db = cal;
}
applyCalibration();

type Tab = "monitor" | "check" | "record" | "info";

const app = {
  tab: "monitor" as Tab,
  engine: null as AudioEngine | null,
  report: null as CaptureReport | null,
  pipeline: null as SentinelPipeline | null,
  relay: null as RelayClient | null,
  link: { status: "ok" as LinkStatus, queued: 0 },
  model: null as SentinelModel | null,
  network: null as SentinelNetwork | null,
  awake: new KeepAwake(),
  state: null as RoomState | null,
  log: [] as { at: number; text: string; alert?: boolean }[],
  motion: [] as number[],
  raw: new Float32Array(48000 * 7),
  rawPos: 0,
  rawFilled: 0,
  recording: null as null | { label: string; samples: Float32Array; pos: number; cueAt: number; cued: boolean; pacedBpm?: number },
  falling: null as null | { left: number; timer: number; event: Extract<SentinelEvent, { type: "fall_suspected" }>; sent: boolean },
  dimmed: false,
  check: null as null | { band: BandResult; raw: RawResult },
  error: "",
  /** Set while a recording is being replayed through the pipeline instead of the live mic. */
  replay: null as null | { name: string; synthetic: boolean; timer: number },
  /** A timed measurement in progress on the Check screen. */
  measuring: null as null | { kind: "empty" | "occupied" | "coverage"; until: number; samples: number[] },
  coverage: null as null | { fraction: number },
  calibrationNote: "",
};

/** True while the pipeline is running, live or from a replay. */
const running = () => app.engine !== null || app.replay !== null;

const root = document.getElementById("app")!;

// ---- audio flow ---------------------------------------------------------

function onSamples(x: Float32Array) {
  // Keep the last few seconds of raw audio for the phone check.
  for (let i = 0; i < x.length; i++) {
    app.raw[app.rawPos] = x[i];
    app.rawPos = (app.rawPos + 1) % app.raw.length;
  }
  app.rawFilled = Math.min(app.rawFilled + x.length, app.raw.length);
  const rec = app.recording;
  if (rec) {
    const take = Math.min(x.length, rec.samples.length - rec.pos);
    rec.samples.set(x.subarray(0, take), rec.pos);
    rec.pos += take;
    if (!rec.cued && rec.pos >= rec.cueAt) {
      rec.cued = true;
      app.engine?.chime(1046, 180);
    }
    if (rec.pos >= rec.samples.length) void finishTake();
  }
  app.pipeline?.push(x);
}

function lastRaw(seconds: number): Float32Array {
  const fs = app.report?.sampleRate ?? 48000;
  const n = Math.min(Math.round(seconds * fs), app.rawFilled);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = app.raw[(app.rawPos - n + i + app.raw.length) % app.raw.length];
  return out;
}

async function loadModel(): Promise<SentinelModel | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}model.json`, { cache: "no-cache" });
    return validateModel(await res.json());
  } catch (e) {
    console.warn("no fall model:", e);
    return null;
  }
}

/** The neural network. Optional: without it, logistic regression decides. */
async function loadNetwork(): Promise<SentinelNetwork | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}nn.json`, { cache: "no-cache" });
    return validateNetwork(await res.json());
  } catch (e) {
    console.warn("no neural network, using logistic regression:", e);
    return null;
  }
}

async function loadModels() {
  [app.model, app.network] = await Promise.all([loadModel(), loadNetwork()]);
}

async function start() {
  if (!window.isSecureContext) {
    app.error = "The microphone needs a secure page. Open this app over https:// (see the README), not http://.";
    render();
    return;
  }
  try {
    await loadModels();
    const engine = new AudioEngine();
    app.report = await engine.start(deviceCfg, onSamples, { levelDb: settings.get().levelDb ?? 0 });
    app.engine = engine;
    app.raw = new Float32Array(Math.round(app.report.sampleRate * 7));
    wire(app.report.sampleRate);
    await app.awake.enable();
    app.error = "";
    note("Sentinel started");
    // Check the phone by itself once there is enough audio: band first,
    // then whether it can be heard.
    checkState = null;
    scheduleAutoCheck();
  } catch (e) {
    app.error = e instanceof Error && e.name === "NotAllowedError"
      ? "Microphone permission was denied. Sentinel cannot work without it."
      : `Could not start audio: ${e instanceof Error ? e.message : String(e)}`;
    await app.engine?.stop();
    app.engine = null;
  }
  render();
}

function wire(fs: number) {
  const s = settings.get();
  rebuildPipeline(fs);
  app.relay = new RelayClient({ base: s.relay.replace(/\/$/, ""), household: s.household, sensorId: s.sensorId, room: s.room, storage: localStorage });
  app.relay.onStatus((status, queued) => {
    app.link = { status, queued };
    paintBar();
  });
  startHeartbeat();
}

function rebuildPipeline(fs: number) {
  const pipe = new SentinelPipeline(deviceCfg, fs, app.model, app.network);
  pipe.onState((st) => {
    app.state = st;
    const m = app.measuring;
    if (m && m.kind !== "coverage" && st.breathing) m.samples.push(st.breathing.presenceDb);
    if (app.tab === "monitor") paintMonitor();
  });
  pipe.onHop((e) => {
    app.motion.push(e);
    if (app.motion.length > 940) app.motion.splice(0, app.motion.length - 940);
    const m = app.measuring;
    if (m && m.kind === "coverage") m.samples.push(e);
  });
  pipe.onEvent(onPipelineEvent);
  app.pipeline = pipe;
  app.motion = [];
}

/**
 * Feed a recorded WAV through the same pipeline at real-time speed. Used to
 * debug real takes, to rehearse the UI, and so a reviewer without a phone
 * setup can see the app run on real (or clearly labeled simulated) audio.
 */
async function replay(bytes: ArrayBuffer, name: string) {
  await stop();
  const s = settings.get();
  settings.set({ ...s, room: s.room || "Replay" });
  const wav = decodeWav(bytes);
  await loadModels();
  wire(wav.fs);
  const chunk = 512;
  let pos = 0;
  const perTick = Math.round((wav.fs / chunk) * 0.05) * chunk; // 50 ms of audio per tick
  const timer = window.setInterval(() => {
    const end = Math.min(pos + perTick, wav.samples.length);
    for (; pos < end; pos += chunk) app.pipeline?.push(wav.samples.subarray(pos, Math.min(pos + chunk, end)));
    if (pos >= wav.samples.length) {
      window.clearInterval(timer);
      note("replay finished");
    }
  }, 50);
  app.replay = { name, synthetic: Boolean(wav.meta?.synthetic), timer };
  showSplash = false;
  note(`replaying ${name}`);
  render();
}

function runCheck() {
  if (!app.report) return null;
  const samples = lastRaw(6);
  app.check = { band: bandTest(samples, app.report.sampleRate, deviceCfg), raw: rawPathTest(samples, app.report.sampleRate, deviceCfg) };
  return app.check;
}

let checkState: CheckState | null = null;

/**
 * Check the phone by itself a few seconds after starting, and keep checking
 * after each change it makes. The decisions are in engine/autocheck.ts.
 */
function scheduleAutoCheck() {
  const s = settings.get();
  checkState ??= newCheckState(s.band, s.levelDb ?? 0);
  window.setTimeout(() => {
    if (!app.engine || !app.report || !checkState || app.rawFilled < app.report.sampleRate * 6) return;
    const c = runCheck();
    if (!c) return;
    if (c.band.quiet) note("the phone's sound is very quiet: turn the volume all the way up", true);
    const was = settings.get().band;
    const step = nextCheckStep(checkState, c.band);
    switch (step.kind) {
      case "band":
        note(`signal ${c.band.verdict === "fail" ? "not usable" : "weak"} on the ${was} band, trying the ${step.band} band`);
        switchBand(step.band);
        scheduleAutoCheck();
        break;
      case "settle":
        if (step.band !== was) switchBand(step.band);
        if (c.band.verdict === "fail" && checkState.scores.get(step.band)! <= 6) note("phone check failed on every band: see Check phone", true);
        break;
      case "level":
        setLevel(step.levelDb);
        note(step.reason === "audible"
          ? `this phone was making a faint audible sound, so Sentinel turned itself down to ${step.levelDb} dB`
          : `turning down made the signal too weak, so the sound is back at ${step.levelDb} dB. Someone with sharp hearing may hear this phone faintly`);
        scheduleAutoCheck();
        break;
      case "done":
        break;
    }
    render();
  }, 8000);
}

/** Change the transmit level while running; the next check measures it. */
function setLevel(db: number) {
  settings.set({ ...settings.get(), levelDb: db });
  app.engine?.setLevel(db);
  app.raw.fill(0);
  app.rawFilled = 0;
}

/** Change band while running: new transmit signal, fresh pipeline. */
function switchBand(band: BandName) {
  applyBand(band);
  app.engine?.setTransmit(deviceCfg);
  if (app.report) {
    rebuildPipeline(app.report.sampleRate);
    app.raw.fill(0);
    app.rawFilled = 0;
  }
}

async function stop() {
  if (app.replay) window.clearInterval(app.replay.timer);
  app.replay = null;
  window.clearInterval(heartbeatTimer);
  await app.engine?.stop();
  await app.awake.disable();
  app.engine = null;
  app.pipeline = null;
  app.state = null;
  render();
}

// ---- events and alerts --------------------------------------------------

function note(text: string, alert = false) {
  app.log.unshift({ at: Date.now(), text, alert });
  app.log.length = Math.min(app.log.length, 30);
  if (app.tab === "monitor") paintLog();
}

function onPipelineEvent(e: SentinelEvent) {
  if (app.recording) return; // training falls must not raise real alerts
  if (e.type === "fall_suspected") {
    if (!app.falling) beginCountdown(e);
  } else if (e.type === "breathing_pause") {
    note(`breathing paused for ${Math.round(e.durationS)} s`);
    app.relay?.send("breathing_pause", { durationS: e.durationS, replay: app.replay !== null });
  } else if (e.type === "activity") {
    note(SAID[e.label] ?? "moved");
  }
  if (e.type === "activity" || e.type === "fall_suspected") lastDecision = e;
}

/** The last classified event, for the About screen's "how it decided" panel. */
let lastDecision: Extract<SentinelEvent, { type: "activity" | "fall_suspected" }> | null = null;

function beginCountdown(e: Extract<SentinelEvent, { type: "fall_suspected" }>) {
  const left = CONFIG.alerts.cancel_window_s;
  app.falling = { left, event: e, sent: false, timer: 0 };
  app.engine?.chime(880, 300, 0.4);
  app.falling.timer = window.setInterval(() => {
    const f = app.falling;
    if (!f || f.sent) return;
    f.left -= 1;
    if (f.left % 2 === 0) app.engine?.chime(880, 200, 0.4);
    if (f.left <= 0) {
      f.sent = true;
      window.clearInterval(f.timer);
      app.relay?.send("fall_alert", { probability: f.event.probability, features: f.event.features, replay: app.replay !== null });
      note("possible fall: family alerted", true);
    }
    paintOverlay();
  }, 1000);
  paintOverlay();
}

function cancelFall() {
  const f = app.falling;
  if (!f) return;
  window.clearInterval(f.timer);
  if (f.sent) {
    app.relay?.send("fall_resolved", {});
    note("person reported they are okay");
  } else {
    app.relay?.send("fall_cancelled", { probability: f.event.probability, features: f.event.features });
    note("possible fall: cancelled by tap");
  }
  app.falling = null;
  paintOverlay();
}

let heartbeatTimer = 0;
function startHeartbeat() {
  const beat = async () => {
    const st = app.state;
    let battery: number | null = null;
    let charging: boolean | null = null;
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    if (nav.getBattery) {
      try {
        const b = await nav.getBattery();
        battery = b.level;
        charging = b.charging;
      } catch {
        // not available
      }
    }
    await app.relay?.heartbeat({
      presence: st?.presence ?? "calibrating",
      bpm: st?.breathing?.detected ? Math.round(st.breathing.bpm * 10) / 10 : null,
      motionDb: st?.motionDb ?? -60,
      // Replayed recordings must never count as a real night.
      replay: app.replay !== null,
      battery,
      ...(charging === null ? {} : { charging }),
    } as never);
  };
  void beat();
  heartbeatTimer = window.setInterval(beat, CONFIG.alerts.heartbeat_s * 1000);
}

// ---- data collection ----------------------------------------------------

let recordLabel = "fall";

function startTake() {
  if (!app.report || app.recording) return;
  const fs = app.report.sampleRate;
  app.recording = { label: recordLabel, samples: new Float32Array(Math.round(9 * fs)), pos: 0, cueAt: Math.round(2.5 * fs), cued: false };
  app.engine?.chime(660, 120);
  render();
}

/**
 * Breathing accuracy test: 60 s of breathing in time with an on-screen
 * pacer at a known rate. The pacer is the ground truth that
 * python/scripts/validate_breathing.py scores the estimate against.
 */
const PACED_S = 60;
let pacedBpm = 12;

function startPacedTake() {
  if (!app.report || app.recording) return;
  const fs = app.report.sampleRate;
  app.recording = { label: "paced", samples: new Float32Array(Math.round(PACED_S * fs)), pos: 0, cueAt: 0, cued: true, pacedBpm };
  app.engine?.chime(660, 120);
  paintPacer();
}

function paintPacer() {
  document.querySelector(".overlay.pace")?.remove();
  const rec = app.recording;
  if (!rec || rec.pacedBpm === undefined) return;
  const period = 60 / rec.pacedBpm;
  const word = h("div", { class: "say" }, "Breathe in");
  const left = h("p", { class: "num" });
  const ring = h("div", { class: "pacer", style: `animation-duration:${period / 2}s` });
  const ov = h("div", { class: "overlay pace" }, ring, word, left, h("p", { class: "muted small" }, `${rec.pacedBpm} breaths a minute. Breathe in as the circle grows, out as it shrinks.`));
  document.body.append(ov);
  const t0 = performance.now();
  const timer = window.setInterval(() => {
    if (!app.recording) {
      window.clearInterval(timer);
      ov.remove();
      return;
    }
    const t = (performance.now() - t0) / 1000;
    word.textContent = t % period < period / 2 ? "Breathe in" : "Breathe out";
    left.textContent = `${Math.max(0, Math.ceil(PACED_S - t))} s left`;
  }, 100);
}

async function finishTake() {
  const rec = app.recording;
  if (!rec || !app.report) return;
  app.recording = null;
  const s = settings.get();
  const kind = rec.pacedBpm !== undefined ? `paced_${rec.pacedBpm}bpm` : rec.label;
  const existing = (await listTakes()).filter((t) => t.name.startsWith(`${s.person}_${s.placement}_${kind}_`)).length;
  const name = `${s.person}_${s.placement}_${kind}_${String(existing + 1).padStart(3, "0")}`;
  const meta = {
    label: rec.label, person: s.person, placement: s.placement, device: navigator.userAgent,
    fs: app.report.sampleRate, config_version: CONFIG.version, cue_s: rec.pacedBpm !== undefined ? 0 : 2.5, app_version: APP_VERSION,
    raw_confirmed: app.report.rawConfirmed, recorded_at: new Date().toISOString(),
    band: settings.get().band,
    ...(rec.pacedBpm !== undefined ? { paced_bpm: rec.pacedBpm } : {}),
  };
  await saveTake({ name, wav: encodeWav(rec.samples, app.report.sampleRate, meta), label: rec.label, createdAt: Date.now() });
  app.engine?.chime(523, 120);
  render();
}

async function exportTakes() {
  const takes = await listTakes();
  if (!takes.length) return;
  const blob = zip(takes.map((t) => ({ name: `${t.name}.wav`, data: t.wav })));
  const a = h("a", { href: URL.createObjectURL(blob), download: `sentinel-takes-${new Date().toISOString().slice(0, 10)}.zip` });
  document.body.append(a);
  a.click();
  a.remove();
}

// ---- rendering ----------------------------------------------------------

function describe(st: RoomState | null): { say: string; sub: string } {
  if (!running()) return { say: "Not watching.", sub: "Tap Start to begin." };
  if (!st || st.presence === "calibrating") return { say: "Getting a sense of the room.", sub: "Keep still for a few seconds." };
  const b = st.breathing;
  if (st.pauseSince !== null) return { say: "No breathing detected.", sub: `For ${Math.round(st.t - st.pauseSince)} seconds.` };
  switch (st.presence) {
    case "moving": return { say: "Someone is moving.", sub: "Watching for falls." };
    case "resting": return { say: "Resting.", sub: `Breathing ${Math.round(b!.bpm)} times a minute, about ${b!.rangeM.toFixed(1)} m away.` };
    case "empty": return { say: "The room is empty.", sub: "Or no one is in view of the phone." };
    default: return { say: "Still.", sub: b ? "Breathing is not clear from here." : "Listening." };
  }
}

const els: Record<string, HTMLElement | HTMLCanvasElement> = {};

function paintBar() {
  const bar = els.bar;
  if (!bar) return;
  clear(bar);
  const s = settings.get();
  const { status, queued } = app.link;
  const dot = !running() ? "" : status === "ok" ? "ok" : status === "retrying" ? "warn" : "bad";
  const linkText = !running() ? "Off" : status === "ok" ? "Linked" : queued ? `Offline (${queued} waiting)` : "Offline";
  bar.append(
    h("img", { src: `${import.meta.env.BASE_URL}logo.svg`, alt: "" }),
    h("span", { class: "room" }, s.room || "Sentinel"),
    h("span", { class: "spacer" }),
    h("span", {}, h("span", { class: `dot ${dot}` }), linkText),
    h("span", { class: "num clock" }, clock(Date.now())),
  );
}

function paintMonitor() {
  const { say, sub } = describe(app.state);
  if (els.say) els.say.textContent = say;
  if (els.sub) els.sub.textContent = sub;
  const b = app.state?.breathing ?? null;
  if (els.trace && app.pipeline) {
    drawTrace(els.trace as HTMLCanvasElement, b?.trace ?? null, app.pipeline.d.frameRate, b?.calibrated ?? false, app.state?.pauseSince != null);
  }
  if (els.traceHead) {
    els.traceHead.textContent = b ? `${b.detected ? Math.round(b.bpm) + "/min" : "—"} · ${(b.confidence * 100).toFixed(0)}% sure` : "";
  }
  if (app.dimmed && els.dimSay) els.dimSay.textContent = say;
}

function paintLog() {
  const ul = els.log;
  if (!ul) return;
  clear(ul);
  if (!app.log.length) ul.append(h("li", {}, h("span", { class: "when" }, ""), h("span", { class: "muted" }, "Nothing yet.")));
  for (const item of app.log.slice(0, 8)) {
    ul.append(h("li", {}, h("span", { class: "when" }, clock(item.at)), h("span", { class: item.alert ? "alerted" : "" }, item.text)));
  }
}

function paintOverlay() {
  document.querySelector(".overlay")?.remove();
  const f = app.falling;
  if (f) {
    const ov = h("div", { class: "overlay fall", role: "alertdialog", "aria-live": "assertive", onclick: cancelFall },
      h("div", { class: "say" }, f.sent ? "Help has been called." : "Did you fall?"),
      f.sent ? h("p", {}, "Your family was sent an alert.") : h("div", { class: "count", "aria-label": `${f.left} seconds` }, f.left),
      h("p", {}, f.sent ? "" : "If you are okay, tap anywhere on the screen."),
      h("button", { type: "button" }, f.sent ? "I'm okay now" : "I'm okay"),
    );
    document.body.append(ov);
    return;
  }
  if (app.dimmed) {
    const say = h("div", { class: "say" }, describe(app.state).say);
    els.dimSay = say;
    document.body.append(h("div", { class: "overlay dim", onclick: () => { app.dimmed = false; paintOverlay(); } },
      say, h("p", { class: "small" }, "Sentinel is watching. Tap to wake the screen.")));
  }
}

let showSplash = true;

/** First screen, with the doodles scattered around it. */
function splash(): HTMLElement {
  const doodle = (x: string, y: string, kind: "+" | "dot") =>
    kind === "+" ? h("span", { class: "doodle", style: `left:${x};top:${y}`, "aria-hidden": "true" }, "+")
      : h("span", { class: "doodle dot", style: `left:${x};top:${y}`, "aria-hidden": "true" });
  return h("div", { class: "splash" },
    doodle("8%", "8%", "+"), doodle("86%", "13%", "dot"), doodle("11%", "40%", "dot"),
    doodle("87%", "45%", "+"), doodle("9%", "90%", "+"), doodle("85%", "94%", "dot"),
    h("img", { src: `${import.meta.env.BASE_URL}logo.svg`, alt: "" }),
    h("h1", {}, "Sentinel"),
    h("p", { class: "tag" }, "Keep the people you love safe with Sentinel!"),
    h("div", { class: "row" }, h("button", { class: "primary big", type: "button", onclick: () => { showSplash = false; render(); } }, "Get Started")),
  );
}

function monitorScreen(): HTMLElement {
  if (!running()) {
    const s = settings.get();
    const room = h("input", { value: s.room, placeholder: "Grandma's bedroom", autocomplete: "off" });
    const household = h("input", { value: s.household, placeholder: "Shared with the family view", autocomplete: "off" });
    const relay = h("input", { value: s.relay, inputmode: "url", autocomplete: "off" });
    const save = () => settings.set({ ...settings.get(), room: room.value.trim(), household: household.value.trim(), relay: relay.value.trim() });
    if (showSplash) return splash();
    return h("div", {},
      h("h2", {}, "Set up your sensor"),
      h("p", { class: "sub" }, "Sentinel uses sound too high for people to hear. No camera, nothing to wear, and nothing it hears leaves the phone."),
      h("label", { class: "field" }, h("span", {}, "Room"), room),
      h("label", { class: "field" }, h("span", {}, "Household code"), household),
      h("label", { class: "field" }, h("span", {}, "Relay address"), relay),
      h("h2", { style: "margin-top:32px" }, "Before you start"),
      h("ol", { class: "steps" },
        h("li", {}, h("strong", {}, "Put the phone high up"), ", on a shelf or dresser about 1.5 m off the floor, facing the bed and the open floor."),
        h("li", {}, h("strong", {}, "Plug it in."), " It runs all night."),
        h("li", {}, h("strong", {}, "Turn the volume up."), " The signal is silent to people but needs the speaker."),
        h("li", {}, h("strong", {}, "Leave this page open."), " The screen can be dimmed."),
      ),
      app.error ? h("p", { class: "notice", role: "alert" }, app.error) : null,
      h("div", { class: "row" }, h("button", { class: "primary big", type: "button", onclick: () => { save(); void start(); } }, "Start watching")),
      h("details", { style: "margin-top:32px" },
        h("summary", { class: "muted" }, "Replay a recording instead"),
        h("p", { class: "muted small" }, "Runs a saved WAV through the same pipeline at real-time speed. Use it to debug a take or to see the app without a phone setup."),
        h("input", { type: "file", accept: ".wav,audio/wav", onchange: async (ev: Event) => {
          const f = (ev.target as HTMLInputElement).files?.[0];
          if (f) { save(); await replay(await f.arrayBuffer(), f.name); }
        } }),
      ),
    );
  }
  els.say = h("div", { class: "say", "aria-live": "polite" });
  els.sub = h("p", { class: "sub" });
  els.trace = h("canvas", { class: "trace", "aria-label": "Breathing trace for the last 24 seconds" });
  els.traceHead = h("span", { class: "num" });
  const strip = h("canvas", { class: "strip", "aria-hidden": "true" });
  els.log = h("ul", { class: "log" });
  const warn = app.report && !app.report.rawConfirmed
    ? h("p", { class: "notice" }, "This browser did not confirm that its audio processing is off. Run Check phone before relying on it.")
    : null;
  const decider = app.network ?? app.model;
  const synthetic = decider?.training?.synthetic
    ? h("p", { class: "notice" }, "The fall model was trained on simulated data only and has not been validated on real falls.")
    : !decider ? h("p", { class: "notice" }, "No fall model loaded. Motion is tracked but not classified.") : null;
  const checkFailed = app.check && (app.check.band.verdict === "fail" || app.check.raw.verdict === "fail")
    ? h("p", { class: "notice" }, "This phone did not pass its own check, so it may not be able to sense the room. Open Check phone.")
    : null;
  const uncalibrated = app.engine && !settings.get().calibration
    ? h("p", { class: "notice" }, "This room has not been calibrated yet. Open Check phone and run the two-step room calibration.")
    : null;
  const replaying = app.replay
    ? h("p", { class: "notice" }, `Replaying ${app.replay.name}, not live.${app.replay.synthetic ? " This recording is simulated." : ""}`)
    : null;
  const node = h("div", {},
    replaying, els.say, els.sub, checkFailed, warn, uncalibrated, synthetic,
    h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, "Breathing"), els.traceHead), els.trace),
    h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, "Movement")), strip),
    h("div", { class: "panel" }, h("div", { class: "panel-head" }, h("span", {}, "Tonight")), els.log),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => { app.dimmed = true; paintOverlay(); } }, "Dim screen"),
      h("button", { type: "button", onclick: () => void stop() }, "Stop"),
    ),
  );
  const loop = () => {
    if (!strip.isConnected) return;
    drawStrip(strip, app.motion, CONFIG.events.on_db);
    window.setTimeout(() => requestAnimationFrame(loop), 100);
  };
  requestAnimationFrame(loop);
  queueMicrotask(() => {
    paintMonitor();
    paintLog();
  });
  return node;
}

const MEASURE_S = { empty: 35, occupied: 35, coverage: 15 } as const;

function measure(kind: "empty" | "occupied" | "coverage") {
  if (!app.pipeline || app.measuring) return;
  app.measuring = { kind, until: Date.now() + MEASURE_S[kind] * 1000, samples: [] };
  app.engine?.chime(660, 120);
  const tick = window.setInterval(() => {
    const m = app.measuring;
    if (!m) return window.clearInterval(tick);
    if (Date.now() < m.until) {
      if (app.tab === "check") render();
      return;
    }
    window.clearInterval(tick);
    app.measuring = null;
    app.engine?.chime(523, 120);
    finishMeasurement(m);
    render();
  }, 1000);
  render();
}

function finishMeasurement(m: { kind: "empty" | "occupied" | "coverage"; samples: number[] }) {
  if (m.kind === "coverage") {
    const on = m.samples.filter((e) => e > CONFIG.events.on_db).length;
    app.coverage = { fraction: m.samples.length ? on / m.samples.length : 0 };
    return;
  }
  const value = settledReading(m.samples);
  if (value === null) {
    app.calibrationNote = "Not enough data yet. Wait until the Monitor shows a reading, then try again.";
    return;
  }
  const s = settings.get();
  const { calibration: next, message } = updateCalibration(s.calibration, m.kind, value, CONFIG.respiration.min_presence_db, Date.now());
  app.calibrationNote = message;
  settings.set({ ...s, calibration: next });
  applyCalibration();
}

const khz = (hz: number) => +(hz / 1000).toFixed(1);

function checkScreen(): HTMLElement {
  const r = app.report;
  const fmt = (v: boolean | undefined) => (v === undefined ? "unknown" : v ? "ON" : "off");
  const verdictWord = { pass: "Good", marginal: "Weak", fail: "Not usable" } as const;
  const run = () => {
    if (!app.report) return;
    const samples = lastRaw(6);
    app.check = { band: bandTest(samples, app.report.sampleRate, deviceCfg), raw: rawPathTest(samples, app.report.sampleRate, deviceCfg) };
    render();
  };
  const c = app.check;
  const band = settings.get().band;
  return h("div", {},
    h("h2", {}, "Check this phone"),
    h("p", { class: "muted" }, "Run this on every phone before you rely on it. It uses the last six seconds of sound, so keep the room quiet and still."),
    !app.engine ? h("p", { class: "notice" }, "Start watching first, then come back here.") : null,
    r ? h("div", { class: "panel" },
      h("div", { class: "panel-head" }, h("span", {}, "Microphone path")),
      h("div", { class: "result" },
        h("span", {}, "Sample rate"), h("span", { class: "num" }, `${r.sampleRate} Hz`),
        h("span", {}, "Echo cancellation"), h("span", { class: "num" }, fmt(r.echoCancellation)),
        h("span", {}, "Noise suppression"), h("span", { class: "num" }, fmt(r.noiseSuppression)),
        h("span", {}, "Automatic gain"), h("span", { class: "num" }, fmt(r.autoGainControl)),
        h("span", {}, "Screen kept awake"), h("span", { class: "num" }, app.awake.held ? "yes" : app.awake.supported ? "no" : "unsupported"),
      )) : null,
    c ? h("div", { class: "panel" },
      h("div", { class: "panel-head" }, h("span", {}, "Results")),
      h("div", { class: "result" },
        h("span", {}, `Chirp signal (${khz(deviceCfg.chirp.f_start_hz)}-${khz(deviceCfg.chirp.f_stop_hz)} kHz)`), h("span", { class: `num verdict-${c.band.verdict}` }, `${c.band.chirpSnrDb.toFixed(1)} dB`),
        h("span", {}, `Tone (${khz(deviceCfg.tone.f_hz)} kHz)`), h("span", { class: `num verdict-${c.band.verdict}` }, `${c.band.toneSnrDb.toFixed(1)} dB`),
        h("span", {}, "Speaker and microphone"), h("span", { class: `verdict-${c.band.verdict}` }, verdictWord[c.band.verdict]),
        h("span", {}, "Level stays steady"), h("span", { class: `verdict-${c.raw.verdict}` }, c.raw.verdict === "pass" ? "Yes" : `No (drift ${c.raw.drift.toFixed(2)})`),
        h("span", {}, "Signal level"), h("span", { class: `num ${c.band.quiet ? "verdict-fail" : ""}` }, `${c.band.levelDbfs.toFixed(0)} dBFS`),
        h("span", {}, "Audible sound vs. room"), h("span", { class: `num verdict-${c.band.audible ? "marginal" : "pass"}` }, c.band.audibleDb <= -30 ? "none found" : `${c.band.audibleDb.toFixed(0)} dB`),
        h("span", {}, "Sound level"), h("span", { class: "num" }, `${settings.get().levelDb ?? 0} dB`),
      ),
      c.band.audible ? h("p", { class: "notice" }, "This phone's speaker is adding a faint sound people might hear. Sentinel turns itself down when it finds this. If it is still there, try the other band, or another phone.") : null,
      c.band.quiet ? h("p", { class: "notice" }, "The sound is very quiet. Turn the volume all the way up. On some iPhones, Safari plays sound from the small earpiece speaker while the microphone is on; if the check still fails, use an Android phone.") : null,
      ) : null,
    h("div", { class: "panel" },
      h("div", { class: "panel-head" }, h("span", {}, "Frequency band")),
      h("p", { class: "muted small" }, deviceCfg.bands[band].note),
      h("div", { class: "labels", role: "group", "aria-label": "Frequency band" },
        ...BAND_ORDER.map((b) => h("button", { type: "button", "aria-pressed": b === band, disabled: !app.engine, onclick: () => { switchBand(b); app.check = null; note(`switched to the ${b} band`); render(); } },
          `${b === "standard" ? "Standard" : "Low"} ${CONFIG.bands[b].chirp.f_start_hz / 1000}–${CONFIG.bands[b].tone.f_hz / 1000} kHz`)),
      ),
    ),
    h("div", { class: "row" },
      h("button", { class: "primary", type: "button", disabled: !app.engine, onclick: run }, "Run check"),
      (settings.get().levelDb ?? 0) !== 0
        ? h("button", { type: "button", disabled: !app.engine, onclick: () => { setLevel(0); app.check = null; note("sound level reset to full"); render(); } }, "Reset sound level")
        : null),
    calibrationPanel(),
    coveragePanel(),
  );
}

function countdownLabel(kind: "empty" | "occupied" | "coverage", idle: string): string {
  const m = app.measuring;
  if (!m || m.kind !== kind) return idle;
  return `Measuring… ${Math.max(0, Math.ceil((m.until - Date.now()) / 1000))} s`;
}

function calibrationPanel(): HTMLElement {
  const c = settings.get().calibration;
  const busy = !app.pipeline || app.measuring !== null;
  return h("div", { class: "panel" },
    h("div", { class: "panel-head" }, h("span", {}, "Calibrate this room")),
    h("p", { class: "muted small" }, "Every room and phone is different. This teaches Sentinel what this room sounds like empty and with someone resting in it. Each step takes 35 seconds."),
    h("ol", { class: "steps" },
      h("li", {}, h("strong", {}, "Empty room."), " Press the button, then leave the room or step out of the phone's view until the low chime."),
      h("li", {}, h("strong", {}, "Person resting."), " Lie or sit where the person sleeps and breathe normally until the low chime."),
    ),
    h("div", { class: "row" },
      h("button", { type: "button", disabled: busy, onclick: () => measure("empty") }, countdownLabel("empty", "1. Measure empty room")),
      h("button", { type: "button", disabled: busy, onclick: () => measure("occupied") }, countdownLabel("occupied", "2. Measure person resting")),
    ),
    app.calibrationNote ? h("p", { class: "notice" }, app.calibrationNote) : null,
    h("div", { class: "result" },
      h("span", {}, "Empty room"), h("span", { class: "num" }, c && Number.isFinite(c.emptyDb) ? `${c.emptyDb.toFixed(1)} dB` : "—"),
      h("span", {}, "Person resting"), h("span", { class: "num" }, c && Number.isFinite(c.occupiedDb) ? `${c.occupiedDb.toFixed(1)} dB` : "—"),
      h("span", {}, "Threshold in use"), h("span", { class: "num" }, `${deviceCfg.respiration.min_presence_db.toFixed(1)} dB${c && c.minPresenceDb !== CONFIG.respiration.min_presence_db ? "" : " (default)"}`),
    ),
  );
}

function coveragePanel(): HTMLElement {
  const cov = app.coverage;
  const verdict = !cov ? null : cov.fraction >= 0.6 ? ["pass", "Good: the phone saw most of your walk."]
    : cov.fraction >= 0.3 ? ["marginal", "Partial: move the phone higher or more central, then test again."]
    : ["fail", "Poor: the phone barely saw you. Move it before relying on it."];
  return h("div", { class: "panel" },
    h("div", { class: "panel-head" }, h("span", {}, "Check where it can see")),
    h("p", { class: "muted small" }, "Press the button, then walk slowly through every part of the room where someone could fall, including beside the bed and the path to the door, for 15 seconds."),
    h("div", { class: "row" },
      h("button", { type: "button", disabled: !app.pipeline || app.measuring !== null, onclick: () => measure("coverage") }, countdownLabel("coverage", "Walk the room")),
    ),
    cov && verdict ? h("div", { class: "result" },
      h("span", {}, "Motion seen"), h("span", { class: `num verdict-${verdict[0]}` }, `${Math.round(cov.fraction * 100)}% of the walk`),
    ) : null,
    verdict ? h("p", { class: `verdict-${verdict[0]}` }, verdict[1]) : null,
  );
}

function recordScreen(): HTMLElement {
  const s = settings.get();
  const person = h("input", { value: s.person, autocomplete: "off" });
  const placement = h("input", { value: s.placement, autocomplete: "off" });
  const save = () => settings.set({ ...settings.get(), person: person.value.trim() || "P1", placement: placement.value.trim() || "shelfA" });
  person.addEventListener("change", save);
  placement.addEventListener("change", save);
  const labels = h("div", { class: "labels", role: "group", "aria-label": "Activity to record" });
  const total = h("p", { class: "muted small" });
  void listTakes().then((takes) => {
    for (const [key, text] of Object.entries(LABELS)) {
      const n = takes.filter((t) => t.label === key).length;
      labels.append(h("button", { type: "button", "aria-pressed": key === recordLabel, onclick: () => { recordLabel = key; render(); } }, text, h("span", { class: "count" }, n)));
    }
    const paced = takes.filter((t) => t.label === "paced").length;
    total.textContent = `${takes.length} take${takes.length === 1 ? "" : "s"} stored on this phone (${paced} breathing tests).`;
  });
  const rec = app.recording;
  return h("div", {},
    h("h2", {}, "Record training data"),
    h("p", { class: "muted" }, "Each take is 9 seconds. Stay still, do the movement when you hear the high chime, then stay still until the low chime."),
    h("p", { class: "notice" }, "Falls only onto a gym crash mat, with a spotter, and only by people who want to. Nobody falls onto a floor."),
    h("label", { class: "field" }, h("span", {}, "Person code (no names)"), person),
    h("label", { class: "field" }, h("span", {}, "Phone placement"), placement),
    labels,
    h("div", { class: "row" },
      h("button", { class: "primary", type: "button", disabled: !app.engine || !!rec, onclick: () => { save(); startTake(); } }, rec ? `Recording ${LABELS[rec.label]}…` : "Record take"),
      h("button", { type: "button", onclick: () => void exportTakes() }, "Export all (.zip)"),
      h("button", { type: "button", onclick: async () => { if (confirm("Delete every stored take on this phone?")) { await clearTakes(); render(); } } }, "Delete takes"),
    ),
    total,
    !app.engine ? h("p", { class: "notice" }, "Start watching first; recording uses the same audio path.") : null,
    h("div", { class: "panel" },
      h("div", { class: "panel-head" }, h("span", {}, "Breathing accuracy test")),
      h("p", { class: "muted small" }, `Lie or sit where the person sleeps and breathe along with a pacer for ${PACED_S} seconds. Because the pacer's rate is known, this measures how accurate Sentinel's breathing rate really is. Record each rate at least twice per person.`),
      h("div", { class: "labels", role: "group", "aria-label": "Pacing rate" },
        ...[8, 12, 16, 20].map((bpm) => h("button", { type: "button", "aria-pressed": bpm === pacedBpm, onclick: () => { pacedBpm = bpm; render(); } }, `${bpm} / min`)),
      ),
      h("div", { class: "row" }, h("button", { class: "primary", type: "button", disabled: !app.engine || !!rec, onclick: () => { save(); startPacedTake(); } }, "Start paced breathing")),
    ),
  );
}

/** How the two models scored the last movement: shows the network at work. */
function decisionPanel(): HTMLElement | null {
  const e = lastDecision;
  if (!e) return null;
  const pct = (v?: number) => (v == null ? "—" : `${(v * 100).toFixed(0)}%`);
  const top = (p: Record<string, number>) => Object.entries(p).sort((a, b) => b[1] - a[1])[0];
  const [label, p] = top(e.probabilities);
  return h("div", { class: "panel" },
    h("div", { class: "panel-head" }, h("span", {}, "Last movement")),
    h("div", { class: "result" },
      h("span", {}, "Decided by"), h("span", { class: "num" }, e.decidedBy ?? "—"),
      h("span", {}, "Its answer"), h("span", { class: "num" }, `${label} (${pct(p)})`),
      h("span", {}, "Chance it was a fall"), h("span", { class: "num" }, pct(e.probabilities.fall)),
      e.secondOpinion ? h("span", {}, "Backup model says fall") : null,
      e.secondOpinion ? h("span", { class: "num" }, pct(e.secondOpinion.fall)) : null,
      h("span", {}, "Top speed"), h("span", { class: "num" }, `${e.features.peak_speed.toFixed(1)} m/s`),
    ),
  );
}

function infoScreen(): HTMLElement {
  const m = app.model;
  const rep = m?.training?.report as { fall_sensitivity?: number; fall_specificity?: number; scheme?: string; n?: number } | undefined;
  return h("div", {},
    h("h2", {}, "About this sensor"),
    h("div", { class: "panel" },
      h("div", { class: "result" },
        h("span", {}, "App version"), h("span", { class: "num" }, APP_VERSION),
        h("span", {}, "Signal config"), h("span", { class: "num" }, `v${CONFIG.version}`),
        h("span", {}, "Fall model"), h("span", { class: "num" }, app.network ? `neural network, ${app.network.n_weights.toLocaleString()} weights` : m ? "logistic regression" : "none"),
        h("span", {}, "Backup model"), h("span", { class: "num" }, app.network && m ? "logistic regression, 11 features" : "—"),
        h("span", {}, "Trained on"), h("span", { class: "num" }, (app.network ?? m)?.training?.synthetic ? "simulated data" : (app.network ?? m) ? "real recordings" : "—"),
        h("span", {}, "Trained"), h("span", { class: "num" }, m?.training?.trained_at?.slice(0, 10) ?? "—"),
        h("span", {}, "Falls caught (cross-val)"), h("span", { class: "num" }, rep?.fall_sensitivity != null ? `${(rep.fall_sensitivity * 100).toFixed(0)}%` : "—"),
        h("span", {}, "Non-falls ignored"), h("span", { class: "num" }, rep?.fall_specificity != null ? `${(rep.fall_specificity * 100).toFixed(0)}%` : "—"),
      ),
      rep?.scheme ? h("p", { class: "muted small" }, `${rep.n} takes, ${rep.scheme}.`) : null,
    ),
    decisionPanel(),
    h("p", { class: "notice" }, "Sentinel is a student research project, not a medical device. It does not diagnose sleep apnea and it can miss a fall. Do not rely on it in place of a medical alert service."),
    h("div", { class: "row" },
      h("button", { type: "button", disabled: !app.relay, onclick: () => { app.relay?.send("test_alert", {}); note("test alert sent to family"); } }, "Send a test alert"),
      h("button", { type: "button", "aria-pressed": settings.get().largeText, onclick: () => {
        settings.set({ ...settings.get(), largeText: !settings.get().largeText });
        applyTextSize();
        render();
      } }, settings.get().largeText ? "Normal text" : "Larger text"),
      h("button", { type: "button", disabled: !settings.get().calibration, onclick: () => {
        settings.set({ ...settings.get(), calibration: null });
        applyCalibration();
        app.calibrationNote = "";
        render();
      } }, "Forget room calibration"),
    ),
  );
}

function applyTextSize() {
  document.documentElement.classList.toggle("large", settings.get().largeText);
}

function render() {
  clear(root);
  for (const k of Object.keys(els)) delete els[k];
  const bar = h("div", { class: "bar" });
  els.bar = bar;
  const onSplash = app.tab === "monitor" && !running() && showSplash;
  const body = { monitor: monitorScreen, check: checkScreen, record: recordScreen, info: infoScreen }[app.tab]();
  const tab = (id: Tab, text: string) => h("button", { type: "button", "aria-current": app.tab === id ? "page" : undefined, onclick: () => { app.tab = id; render(); } }, text);
  root.append(h("main", { class: "wrap" }, onSplash ? null : bar, body));
  if (!onSplash) {
    root.append(h("nav", { class: "tabs", "aria-label": "Sections" }, tab("monitor", "Monitor"), tab("check", "Check phone"), tab("record", "Record"), tab("info", "About")));
  }
  paintBar();
  paintOverlay();
}

window.setInterval(paintBar, 30_000);
applyTextSize();
render();

const replayUrl = new URLSearchParams(location.search).get("replay");
if (replayUrl && new URL(replayUrl, location.href).origin === location.origin) {
  void fetch(replayUrl).then((r) => r.arrayBuffer()).then((b) => replay(b, replayUrl.split("/").pop() ?? "recording"));
}


// Installable and usable offline once loaded (see public/sw.js). Service
// workers need a secure page; localhost counts as secure.
if ("serviceWorker" in navigator && window.isSecureContext) {
  void navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("service worker:", e));
}
