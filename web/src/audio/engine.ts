// Browser audio: loop the transmit frame out of the speaker and stream raw
// microphone samples into the pipeline.
//
// The single most important line in this file is the getUserMedia
// constraint block. Browsers default to echo cancellation, noise suppression
// and automatic gain control, all of which are designed to remove exactly
// the signal we transmit. We turn them off and then *check* what the browser
// actually applied, because some platforms quietly ignore the request.
import type { SentinelConfig } from "../dsp/config";
import { derive } from "../dsp/derived";
import { txFrame } from "../dsp/waveform";

export interface CaptureReport {
  sampleRate: number;
  deviceLabel: string;
  echoCancellation: boolean | undefined;
  noiseSuppression: boolean | undefined;
  autoGainControl: boolean | undefined;
  /** Every processing stage we could confirm is off. */
  rawConfirmed: boolean;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private tx: AudioBufferSourceNode | null = null;
  private txGain: GainNode | null = null;
  private node: AudioWorkletNode | null = null;
  /** Transmit level relative to full scale, dB. Lowered if Sentinel is audible. */
  private levelDb = 0;

  /** Must be called from a user gesture (a tap) on iOS. */
  async start(cfg: SentinelConfig, onSamples: (x: Float32Array) => void, opts: { transmit?: boolean; levelDb?: number } = {}): Promise<CaptureReport> {
    this.levelDb = opts.levelDb ?? 0;
    // Safari 16.4+: declare that we play and record at the same time.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) {
      try {
        session.type = "play-and-record";
      } catch {
        // Older Safari: no Audio Session API.
      }
    }
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    } catch {
      ctx = new AudioContext({ latencyHint: "interactive" });
    }
    this.ctx = ctx;
    await ctx.resume();

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        sampleRate: ctx.sampleRate,
      },
      video: false,
    });
    const track = this.stream.getAudioTracks()[0];
    const settings = track.getSettings();

    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}capture-worklet.js`);
    const node = new AudioWorkletNode(ctx, "sentinel-capture", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onSamples(e.data);
    const src = ctx.createMediaStreamSource(this.stream);
    src.connect(node);
    // Some browsers only run a worklet that is connected to the destination.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink).connect(ctx.destination);
    this.node = node;

    if (opts.transmit !== false) this.startTransmit(cfg);

    const off = (v: unknown) => (v === undefined ? undefined : Boolean(v));
    const report: CaptureReport = {
      sampleRate: ctx.sampleRate,
      deviceLabel: track.label,
      echoCancellation: off(settings.echoCancellation),
      noiseSuppression: off(settings.noiseSuppression),
      autoGainControl: off(settings.autoGainControl),
      rawConfirmed: settings.echoCancellation === false && settings.noiseSuppression === false && settings.autoGainControl === false,
    };
    return report;
  }

  /**
   * Change the transmitted signal (e.g. to a fallback band) while keeping
   * the microphone and AudioContext running. Restarting the context outside
   * a tap would leave it suspended on iOS.
   */
  setTransmit(cfg: SentinelConfig) {
    this.tx?.stop();
    this.tx?.disconnect();
    this.startTransmit(cfg);
  }

  /** Change the transmit level without restarting anything. */
  setLevel(db: number) {
    this.levelDb = db;
    if (this.txGain && this.ctx) this.txGain.gain.setTargetAtTime(10 ** (db / 20), this.ctx.currentTime, 0.05);
  }

  private startTransmit(cfg: SentinelConfig) {
    const ctx = this.ctx!;
    const d = derive(cfg, ctx.sampleRate);
    const { frame } = txFrame(cfg, d);
    const buf = ctx.createBuffer(1, d.n, ctx.sampleRate);
    buf.copyToChannel(Float32Array.from(frame), 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    this.txGain = ctx.createGain();
    this.txGain.gain.value = 10 ** (this.levelDb / 20);
    src.connect(this.txGain).connect(ctx.destination);
    src.start();
    this.tx = src;
  }

  /** Short audible chime, used for the fall countdown and recording cues. */
  chime(freq = 880, ms = 160, level = 0.25) {
    const ctx = this.ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t = ctx.currentTime;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.01);
    g.gain.linearRampToValueAtTime(0, t + ms / 1000);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + ms / 1000 + 0.02);
  }

  async stop() {
    this.tx?.stop();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close();
    this.ctx = null;
    this.tx = null;
    this.node = null;
    this.stream = null;
  }
}
