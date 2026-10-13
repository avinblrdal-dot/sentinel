import { describe, expect, it } from "vitest";
import { RelayClient } from "../src/net/relay";
import { crc32 } from "../src/net/zip";
import { encodeWav } from "../src/net/wav";

function fakeNet() {
  let up = true;
  const posts: { path: string; body: any }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (!up) throw new Error("network down");
    posts.push({ path: new URL(url).pathname, body: JSON.parse(init.body as string) });
    return { ok: true } as Response;
  }) as unknown as typeof fetch;
  const timers: (() => void)[] = [];
  return {
    posts,
    timers,
    setUp: (v: boolean) => (up = v),
    opts: { base: "http://relay", household: "H", sensorId: "s1", room: "Bedroom", fetchImpl, setTimer: (fn: () => void) => timers.push(fn) },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("RelayClient", () => {
  it("delivers events immediately when online", async () => {
    const net = fakeNet();
    const c = new RelayClient(net.opts);
    c.send("fall_suspected", { probability: 0.9 });
    await tick();
    expect(net.posts).toHaveLength(1);
    expect(net.posts[0].body.events[0].type).toBe("fall_suspected");
    expect(c.queued).toBe(0);
  });

  it("queues while offline, persists, and retries until delivered", async () => {
    const net = fakeNet();
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    net.setUp(false);
    const c = new RelayClient({ ...net.opts, storage });
    c.send("fall_suspected");
    await tick();
    expect(c.status).toBe("retrying");
    expect(JSON.parse(store.get("sentinel.queue")!)).toHaveLength(1);

    // The page reloads while offline: a new client picks up the saved queue.
    const c2 = new RelayClient({ ...net.opts, storage });
    expect(c2.queued).toBe(1);

    net.setUp(true);
    net.timers.shift()!();
    await tick();
    expect(net.posts).toHaveLength(1);
    expect(c.status).toBe("ok");
  });

  it("keeps event ids stable across retries so the server can de-duplicate", async () => {
    const net = fakeNet();
    net.setUp(false);
    const c = new RelayClient(net.opts);
    const e = c.send("fall_suspected");
    await tick();
    net.setUp(true);
    net.timers.shift()!();
    await tick();
    expect(net.posts[0].body.events[0].id).toBe(e.id);
  });
});

describe("file formats", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("wav header is well formed and carries metadata", () => {
    const w = encodeWav(new Float32Array([0, 0.5, -0.5, 1, -1.2]), 48000, { label: "fall" });
    const v = new DataView(w.buffer);
    const s = (o: number) => String.fromCharCode(...w.subarray(o, o + 4));
    expect(s(0)).toBe("RIFF");
    expect(v.getUint32(4, true)).toBe(w.length - 8);
    expect(s(8)).toBe("WAVE");
    expect(v.getUint32(24, true)).toBe(48000);
    expect(s(36)).toBe("smta");
    const metaLen = v.getUint32(40, true);
    expect(JSON.parse(new TextDecoder().decode(w.subarray(44, 44 + metaLen)))).toEqual({ label: "fall" });
    const dataAt = 44 + metaLen + (metaLen % 2);
    expect(s(dataAt)).toBe("data");
    expect(v.getInt16(dataAt + 8 + 2 * 4, true)).toBe(-32767); // clipped
  });
});

describe("wav decode", () => {
  it("round-trips samples and metadata", async () => {
    const { decodeWav } = await import("../src/net/wav");
    const x = new Float32Array([0, 0.25, -0.5, 0.75]);
    const w = encodeWav(x, 44100, { label: "sit", synthetic: true });
    const d = decodeWav(w.buffer);
    expect(d.fs).toBe(44100);
    expect(d.meta).toEqual({ label: "sit", synthetic: true });
    d.samples.forEach((v, i) => expect(v).toBeCloseTo(x[i], 4));
  });
});
