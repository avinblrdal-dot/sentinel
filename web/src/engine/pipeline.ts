// Streaming Sentinel pipeline: raw microphone samples in, room state and
// events out. Pure TypeScript with no browser APIs, so it runs identically in
// the app and in the Node test suite (test/pipeline.test.ts drives it with
// simulated sonar audio).
//
// Timing, in samples since start (n = 2048, hop = 512 at 48 kHz):
//   * every n samples        -> one range profile (23.4 per second)
//   * every hop samples      -> one Doppler hop (93.75 per second)
//   * every update_s second  -> breathing re-estimate over the last window_s
import type { SentinelConfig } from "../dsp/config";
import { derive, type Derived } from "../dsp/derived";
import { DopplerProcessor, type HopMotion } from "../dsp/doppler";
import { EventSegmenter, type EventSpan } from "../dsp/events";
import { eventFeatures, FEATURE_NAMES, sceneChangeDb, sceneWindow } from "../dsp/features";
import { predictProba, type SentinelModel } from "../dsp/model";
import { eventWindow, predictNetwork, windowSpec, type SentinelNetwork, type Window } from "../dsp/nn";
import { DirectPathFinder, RangeProcessor } from "../dsp/ranging";
import {
  BandEnergy, displacement, estimateRate, movingRms, PauseDetector, presenceDb,
} from "../dsp/respiration";

export type Presence = "calibrating" | "empty" | "resting" | "moving" | "unclear";

export interface Breathing {
  bpm: number;
  confidence: number;
  presenceDb: number;
  rangeM: number;
  detected: boolean;
  calibrated: boolean;
  /** Most recent window of chest displacement: mm if calibrated, else unitless. */
  trace: Float64Array;
  amplitude: number;
}

export interface RoomState {
  t: number;
  presence: Presence;
  breathing: Breathing | null;
  motionDb: number;
  pauseSince: number | null;
}

/** Which model made the call: the neural network if loaded, else logistic regression. */
export type DecidedBy = "neural network" | "logistic regression";

export type SentinelEvent =
  | { type: "activity"; t: number; label: string; probabilities: Record<string, number>; features: Record<string, number>; decidedBy?: DecidedBy; secondOpinion?: Record<string, number> }
  | { type: "fall_suspected"; t: number; probability: number; probabilities: Record<string, number>; features: Record<string, number>; decidedBy: DecidedBy; secondOpinion?: Record<string, number> }
  | { type: "breathing_pause"; t: number; startS: number; endS: number; durationS: number };

class ComplexRing {
  readonly re: Float64Array;
  readonly im: Float64Array;
  count = 0;
  constructor(readonly lags: number, readonly capacity: number) {
    this.re = new Float64Array(lags * capacity);
    this.im = new Float64Array(lags * capacity);
  }
  push(lagIndex: number, slot: number, re: number, im: number) {
    const i = lagIndex * this.capacity + slot;
    this.re[i] = re;
    this.im[i] = im;
  }
  /** Copy the last `t` samples of one lag, oldest first. */
  read(lagIndex: number, t: number, outRe: Float64Array, outIm: Float64Array) {
    const base = lagIndex * this.capacity;
    const head = this.count % this.capacity;
    for (let i = 0; i < t; i++) {
      const slot = (head - t + i + this.capacity) % this.capacity;
      outRe[i] = this.re[base + slot];
      outIm[i] = this.im[base + slot];
    }
  }
}

export class SentinelPipeline {
  readonly d: Derived;
  private readonly cfg: SentinelConfig;
  private readonly range: RangeProcessor;
  private readonly doppler: DopplerProcessor;
  private readonly segmenter: EventSegmenter;
  private readonly pauses: PauseDetector;
  private model: SentinelModel | null;
  private network: SentinelNetwork | null;
  private readonly nnWindow: Window;

  // Sample ring: holds the last 2n samples, which covers both a full frame
  // and a full Doppler window ending at any hop.
  private readonly ring: Float64Array;
  private samples = 0;
  private readonly frameBuf: Float64Array;

  private calibration: DirectPathFinder;
  private readonly calibrationFrames: number;
  directLag: number | null = null;
  private readonly history: ComplexRing;
  private readonly window: number;
  private readonly updateFrames: number;
  private framesSinceUpdate = 0;
  private bandEnergy: BandEnergy | null = null;
  private chosen = -1;
  private chosenScore = 0;
  private dispBuf: Float64Array;
  private zr: Float64Array;
  private zi: Float64Array;

  // Echo magnitude at each body lag, per frame, with the frame's end sample:
  // what scene_change_db compares before and after an event. Long enough to
  // reach from before the longest event to the end of its post window.
  private readonly sceneMag: Float64Array;
  private readonly sceneEnd: Float64Array;
  private sceneCount = 0;

  // Doppler history for features: plain arrays trimmed from the front.
  private hopBase = 0;
  private hops = 0;
  private readonly hist = { energyDb: [] as number[], vPos: [] as number[], vNeg: [] as number[], eApproach: [] as number[], eRecede: [] as number[] };
  private readonly keepHops: number;
  private pending: EventSpan[] = [];
  private readonly postHops: number;
  private lastMotionHop = -Infinity;

  private breathing: Breathing | null = null;
  private stateListeners: ((s: RoomState) => void)[] = [];
  private eventListeners: ((e: SentinelEvent) => void)[] = [];
  private hopListeners: ((energyDb: number) => void)[] = [];

  constructor(cfg: SentinelConfig, fs: number, model: SentinelModel | null = null, network: SentinelNetwork | null = null) {
    this.cfg = cfg;
    this.d = derive(cfg, fs);
    this.model = model;
    this.network = network;
    this.nnWindow = windowSpec(cfg, this.d.hopRate);
    const d = this.d;
    this.range = new RangeProcessor(cfg, d);
    this.doppler = new DopplerProcessor(cfg, d);
    this.segmenter = new EventSegmenter(cfg, d.hopRate);
    const r = cfg.respiration;
    this.pauses = new PauseDetector(cfg, 1 / r.update_s);
    this.ring = new Float64Array(2 * d.n);
    this.frameBuf = new Float64Array(d.n);
    this.calibration = new DirectPathFinder(d.n);
    this.calibrationFrames = Math.max(1, Math.round(cfg.ranging.calibration_s * d.frameRate));
    this.window = Math.trunc(r.window_s * d.frameRate);
    this.updateFrames = Math.max(1, Math.round(r.update_s * d.frameRate));
    this.history = new ComplexRing(d.lags.length, this.window);
    this.dispBuf = new Float64Array(this.window);
    this.zr = new Float64Array(this.window);
    this.zi = new Float64Array(this.window);
    const ev = cfg.events;
    this.postHops = Math.round(ev.post_s * d.hopRate);
    this.keepHops = Math.round((ev.max_len_s + ev.post_s + 4) * d.hopRate);
    const sceneFrames = Math.ceil((ev.scene_gap_s + ev.scene_before_s + ev.max_len_s + ev.post_s + 1) * d.frameRate);
    this.sceneMag = new Float64Array(sceneFrames * d.lags.length);
    this.sceneEnd = new Float64Array(sceneFrames);
  }

  setModel(model: SentinelModel | null) {
    this.model = model;
  }

  setNetwork(network: SentinelNetwork | null) {
    this.network = network;
  }

  onState(cb: (s: RoomState) => void): () => void {
    this.stateListeners.push(cb);
    return () => (this.stateListeners = this.stateListeners.filter((x) => x !== cb));
  }

  /** Called on every Doppler hop (~94/s) with motion energy, for live meters. */
  onHop(cb: (energyDb: number) => void): () => void {
    this.hopListeners.push(cb);
    return () => (this.hopListeners = this.hopListeners.filter((x) => x !== cb));
  }

  onEvent(cb: (e: SentinelEvent) => void): () => void {
    this.eventListeners.push(cb);
    return () => (this.eventListeners = this.eventListeners.filter((x) => x !== cb));
  }

  get seconds(): number {
    return this.samples / this.d.fs;
  }

  /** Feed microphone samples of any length. */
  push(chunk: ArrayLike<number>): void {
    const { n, hop } = this.d;
    for (let i = 0; i < chunk.length; i++) {
      this.ring[this.samples % this.ring.length] = chunk[i];
      this.samples++;
      if (this.samples % n === 0) this.processFrame();
      if (this.samples >= n && (this.samples - n) % hop === 0) this.processHop();
    }
  }

  private copyLast(len: number, out: Float64Array) {
    const cap = this.ring.length;
    for (let i = 0; i < len; i++) out[i] = this.ring[(this.samples - len + i + cap) % cap];
  }

  // ---- ranging and breathing -------------------------------------------

  private processFrame() {
    const d = this.d;
    this.copyLast(d.n, this.frameBuf);
    const p = this.range.profile(this.frameBuf);
    if (this.directLag === null) {
      this.calibration.add(p);
      if (this.calibration.frames >= this.calibrationFrames) {
        this.directLag = this.calibration.lag();
      }
      this.emitState();
      return;
    }
    const slot = this.history.count % this.history.capacity;
    const sceneSlot = this.sceneCount++ % this.sceneEnd.length;
    this.sceneEnd[sceneSlot] = this.samples;
    for (let j = 0; j < d.lags.length; j++) {
      const idx = (this.directLag + d.lags[j]) % d.n;
      this.history.push(j, slot, p.re[idx], p.im[idx]);
      this.sceneMag[sceneSlot * d.lags.length + j] = Math.hypot(p.re[idx], p.im[idx]);
    }
    this.history.count++;
    this.framesSinceUpdate++;
    if (this.framesSinceUpdate >= this.updateFrames) {
      this.framesSinceUpdate = 0;
      this.updateBreathing();
      this.emitState();
    }
  }

  private updateBreathing() {
    const d = this.d;
    const r = this.cfg.respiration;
    const minFrames = Math.trunc(8 * d.frameRate);
    const t = Math.min(this.history.count, this.window);
    if (t < minFrames) return;
    if (!this.bandEnergy || this.bandEnergy.t !== t) {
      this.bandEnergy = new BandEnergy(t, d.frameRate, r.min_bpm, r.max_bpm);
    }
    const zr = this.zr.subarray(0, t);
    const zi = this.zi.subarray(0, t);
    const lags = d.lags.length;
    const inBand = new Float64Array(lags);
    const score = new Float64Array(lags);
    let best = 0;
    for (let j = 0; j < lags; j++) {
      this.history.read(j, t, zr, zi);
      const [e, total] = this.bandEnergy.compute(zr, zi);
      inBand[j] = e;
      score[j] = (e * e) / total;
      if (score[j] > score[best]) best = j;
    }
    // Hysteresis: only move to a new range if it is clearly better, so the
    // trace does not jump between two similar bins every second.
    if (this.chosen < 0 || score[best] > r.switch_ratio * score[this.chosen]) this.chosen = best;
    this.chosenScore = score[this.chosen];

    this.history.read(this.chosen, t, zr, zi);
    const { disp, calibrated } = displacement(zr, zi, d, this.cfg.speed_of_sound_mps);
    const { bpm, confidence } = estimateRate(disp, d.frameRate, r.min_bpm, r.max_bpm, r.rate_nfft, r.peak_halfwidth_hz);
    const pdb = presenceDb(inBand, this.chosen);
    const detected = pdb >= r.min_presence_db && confidence >= r.min_confidence;
    const amp = movingRms(disp, Math.trunc(r.amp_window_s * d.frameRate));
    const amplitude = amp[amp.length - 1];

    // Valid for pause detection = someone is there and not moving. Not
    // `detected`, which requires a confident rate a pause itself destroys.
    const present = pdb >= r.min_presence_db;
    const pause = this.pauses.update(amplitude, present && !this.isMoving(), this.seconds);
    if (pause) {
      this.emit({ type: "breathing_pause", t: this.seconds, startS: pause.startS, endS: pause.endS, durationS: pause.endS - pause.startS });
    }
    const trace = calibrated ? disp.map((v) => v * 1000) : disp;
    this.breathing = {
      bpm, confidence, presenceDb: pdb, detected, calibrated, amplitude, trace,
      rangeM: d.lags[this.chosen] * d.metersPerLag,
    };
    this.dispBuf = disp;
  }

  // ---- motion and falls ------------------------------------------------

  private processHop() {
    const d = this.d;
    this.copyLast(d.n, this.frameBuf);
    const m: HopMotion = this.doppler.update(this.doppler.bandPower(this.frameBuf));
    const h = this.hops++;
    this.hist.energyDb.push(m.energyDb);
    this.hist.vPos.push(m.vPos);
    this.hist.vNeg.push(m.vNeg);
    this.hist.eApproach.push(m.eApproach);
    this.hist.eRecede.push(m.eRecede);
    if (m.energyDb > this.cfg.events.off_db) this.lastMotionHop = h;
    for (const cb of this.hopListeners) cb(m.energyDb);

    const span = this.segmenter.update(h, m.energyDb);
    if (span) this.pending.push(span);
    this.pending = this.pending.filter((s) => {
      if (h < s.end + this.postHops) return true;
      this.classify(s);
      return false;
    });

    // Trim history we can no longer need, keeping index math simple. The
    // network looks back nnWindow.pre hops before an event starts.
    const excess = this.hist.energyDb.length - this.keepHops;
    const oldestNeeded = Math.min(
      this.segmenter.start ?? Infinity,
      ...this.pending.map((s) => s.start),
    ) - this.nnWindow.pre - 2 - this.hopBase;
    const drop = Math.min(excess, Math.max(0, oldestNeeded));
    if (drop > 256) {
      for (const k of Object.keys(this.hist) as (keyof typeof this.hist)[]) this.hist[k].splice(0, drop);
      this.hopBase += drop;
    }
  }

  private isMoving(): boolean {
    return this.hops - this.lastMotionHop < this.d.hopRate * 1.0;
  }

  /** scene_change_db for an event; mirrors span_scene_db in dataset.py. */
  private sceneDb(span: EventSpan): number {
    const d = this.d;
    const lags = d.lags.length;
    const start = d.n + span.start * d.hop;
    const decide = d.n + (span.end + this.postHops) * d.hop;
    const before = new Float64Array(lags);
    const after = new Float64Array(lags);
    let nb = 0;
    let na = 0;
    const filled = Math.min(this.sceneCount, this.sceneEnd.length);
    for (let k = 0; k < filled; k++) {
      const w = sceneWindow(this.sceneEnd[k], start, decide, d.fs, this.cfg);
      if (!w) continue;
      const acc = w === "before" ? before : after;
      for (let j = 0; j < lags; j++) acc[j] += this.sceneMag[k * lags + j];
      if (w === "before") nb++;
      else na++;
    }
    if (nb === 0 || na === 0) return sceneChangeDb(null, null);
    for (let j = 0; j < lags; j++) {
      before[j] /= nb;
      after[j] /= na;
    }
    return sceneChangeDb(before, after);
  }

  private classify(span: EventSpan) {
    const rel = { start: span.start - this.hopBase, end: span.end - this.hopBase, active: span.active };
    const series = { ...this.hist, hopRate: this.d.hopRate };
    const sceneDb = this.sceneDb(span);
    const x = eventFeatures(series, rel, this.cfg, sceneDb);
    const features = Object.fromEntries(FEATURE_NAMES.map((n, i) => [n, x[i]]));
    const t = span.start / this.d.hopRate;
    const named = (classes: string[], p: ArrayLike<number>) => Object.fromEntries(classes.map((c, i) => [c, p[i]]));
    const lr = this.model ? named(this.model.classes, predictProba(this.model, x)) : null;
    let nn: Record<string, number> | null = null;
    if (this.network) {
      // Everything the app has at this moment: up to and including this hop.
      const available = this.hist.energyDb.length;
      const input = eventWindow(this.hist, rel.start, available, this.cfg, this.nnWindow);
      nn = named(this.network.classes, predictNetwork(this.network, input, sceneDb));
    }
    // The network decides when it's loaded: in the stress test it caught
    // more slow and partial falls with no more false alarms. Logistic
    // regression is the fallback, and a second opinion shown on screen.
    const probabilities = nn ?? lr;
    if (!probabilities) {
      this.emit({ type: "activity", t, label: "unclassified", probabilities: {}, features });
      return;
    }
    const decidedBy: DecidedBy = nn ? "neural network" : "logistic regression";
    const threshold = nn ? this.network!.fall_threshold : this.model!.fall_threshold;
    const secondOpinion = nn && lr ? lr : undefined;
    const fallP = probabilities.fall ?? 0;
    const still = features.post_stillness;
    if (fallP >= threshold && still >= this.cfg.alerts.min_post_stillness) {
      this.emit({ type: "fall_suspected", t, probability: fallP, probabilities, features, decidedBy, secondOpinion });
    } else {
      const label = Object.entries(probabilities).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      this.emit({ type: "activity", t, label, probabilities, features, decidedBy, secondOpinion });
    }
  }

  // ---- state -----------------------------------------------------------

  presence(): Presence {
    if (this.directLag === null) return "calibrating";
    if (this.isMoving()) return "moving";
    const b = this.breathing;
    if (b?.detected) return "resting";
    if (b && b.presenceDb < this.cfg.respiration.min_presence_db) return "empty";
    return "unclear";
  }

  state(): RoomState {
    const last = this.hist.energyDb.length ? this.hist.energyDb[this.hist.energyDb.length - 1] : -60;
    const since = this.pauses.inEvent ? this.pauses.pauseStartedAt() : null;
    return { t: this.seconds, presence: this.presence(), breathing: this.breathing, motionDb: last, pauseSince: since };
  }

  private emitState() {
    if (this.stateListeners.length === 0) return;
    const s = this.state();
    for (const cb of this.stateListeners) cb(s);
  }

  private emit(e: SentinelEvent) {
    for (const cb of this.eventListeners) cb(e);
  }

  /** The chosen bin's score, for diagnostics. */
  get rangeScore(): number {
    return this.chosenScore;
  }

  /** Latest displacement window in meters (or unitless), for diagnostics. */
  get displacementWindow(): Float64Array {
    return this.dispBuf;
  }
}
