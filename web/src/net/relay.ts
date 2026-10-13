// Sensor -> relay server: heartbeats and events.
//
// Events are the thing that must not be lost. Each gets a unique id (the
// server de-duplicates on it), goes into a queue persisted to localStorage,
// and is retried with exponential backoff until the server acknowledges it.
// A fall detected while Wi-Fi is down is delivered when it comes back.

export interface RelayEvent {
  id: string;
  type: string;
  at: number; // epoch ms
  [k: string]: unknown;
}

export interface Heartbeat {
  presence: string;
  bpm: number | null;
  motionDb: number;
  battery?: number | null;
}

export interface RelayOptions {
  base: string;
  household: string;
  sensorId: string;
  room: string;
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

export type LinkStatus = "ok" | "retrying" | "offline";

const QUEUE_KEY = "sentinel.queue";

export class RelayClient {
  private queue: RelayEvent[] = [];
  private backoffMs = 1000;
  private flushing = false;
  private retryPending = false;
  status: LinkStatus = "ok";
  private listeners: ((s: LinkStatus, queued: number) => void)[] = [];
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;

  constructor(private readonly o: RelayOptions) {
    this.fetchImpl = o.fetchImpl ?? ((...a) => fetch(...a));
    this.now = o.now ?? Date.now;
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    try {
      const saved = o.storage?.getItem(QUEUE_KEY);
      if (saved) this.queue = JSON.parse(saved);
    } catch {
      this.queue = [];
    }
  }

  onStatus(cb: (s: LinkStatus, queued: number) => void) {
    this.listeners.push(cb);
  }

  get queued(): number {
    return this.queue.length;
  }

  private setStatus(s: LinkStatus) {
    this.status = s;
    for (const cb of this.listeners) cb(s, this.queue.length);
  }

  private persist() {
    try {
      this.o.storage?.setItem(QUEUE_KEY, JSON.stringify(this.queue));
    } catch {
      // Storage full or unavailable: the in-memory queue still retries.
    }
  }

  private async post(path: string, body: unknown): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.o.base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-household": this.o.household },
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async heartbeat(h: Heartbeat): Promise<boolean> {
    const ok = await this.post("/api/heartbeat", { sensorId: this.o.sensorId, room: this.o.room, at: this.now(), ...h });
    if (ok && this.queue.length) void this.flush();
    if (!ok && this.status === "ok") this.setStatus("offline");
    if (ok && this.status === "offline" && !this.queue.length) this.setStatus("ok");
    return ok;
  }

  send(type: string, payload: Record<string, unknown> = {}): RelayEvent {
    const e: RelayEvent = { ...payload, id: newId(), type, at: this.now() };
    this.queue.push(e);
    this.persist();
    void this.flush();
    return e;
  }

  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length) {
        const ok = await this.post("/api/events", { sensorId: this.o.sensorId, room: this.o.room, events: this.queue });
        if (!ok) {
          this.setStatus("retrying");
          this.scheduleRetry();
          return;
        }
        this.queue = [];
        this.persist();
        this.backoffMs = 1000;
      }
      this.setStatus("ok");
    } finally {
      this.flushing = false;
    }
  }

  private scheduleRetry() {
    if (this.retryPending) return;
    this.retryPending = true;
    const wait = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 60_000);
    this.setTimer(() => {
      this.retryPending = false;
      void this.flush();
    }, wait);
  }
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
