// 16-bit PCM WAV with the take's metadata embedded as a custom "smta" chunk
// (JSON). One self-describing file per take, so a phone can export a whole
// collection session without losing which label belongs to which audio.
// python/sentinel/dataset.py reads the chunk when no sidecar JSON exists.

export function encodeWav(samples: Float32Array, fs: number, meta: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const metaPad = metaBytes.length % 2; // RIFF chunks are word aligned
  const dataBytes = samples.length * 2;
  const size = 12 + 24 + (8 + metaBytes.length + metaPad) + (8 + dataBytes);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let o = 0;
  const str = (s: string) => {
    for (let i = 0; i < s.length; i++) out[o++] = s.charCodeAt(i);
  };
  const u32 = (x: number) => {
    v.setUint32(o, x, true);
    o += 4;
  };
  const u16 = (x: number) => {
    v.setUint16(o, x, true);
    o += 2;
  };
  str("RIFF");
  u32(size - 8);
  str("WAVE");
  str("fmt ");
  u32(16);
  u16(1); // PCM
  u16(1); // mono
  u32(fs);
  u32(fs * 2);
  u16(2);
  u16(16);
  str("smta");
  u32(metaBytes.length);
  out.set(metaBytes, o);
  o += metaBytes.length + metaPad;
  str("data");
  u32(dataBytes);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, Math.round(s * 32767), true);
    o += 2;
  }
  return out;
}

export interface DecodedWav {
  fs: number;
  samples: Float32Array;
  meta: Record<string, unknown> | null;
}

/** Read a PCM16 or float32 WAV (first channel), including our "smta" chunk. */
export function decodeWav(bytes: ArrayBuffer): DecodedWav {
  const v = new DataView(bytes);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("not a WAV file");
  let o = 12;
  let fs = 0;
  let format = 0;
  let channels = 1;
  let bits = 16;
  let meta: Record<string, unknown> | null = null;
  let samples: Float32Array | null = null;
  while (o + 8 <= bytes.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === "fmt ") {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      fs = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
    } else if (id === "smta") {
      meta = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, body, size)));
    } else if (id === "data") {
      const step = (bits / 8) * channels;
      const n = Math.floor(Math.min(size, bytes.byteLength - body) / step);
      samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const at = body + i * step;
        if (format === 1 && bits === 16) samples[i] = v.getInt16(at, true) / 32768;
        else if (format === 3 && bits === 32) samples[i] = v.getFloat32(at, true);
        else throw new Error(`unsupported WAV format ${format}/${bits}-bit`);
      }
    }
    o = body + size + (size & 1);
  }
  if (!fs || !samples) throw new Error("WAV is missing fmt or data");
  return { fs, samples, meta };
}
