import { describe, expect, it } from "vitest";
import { FFT } from "../src/dsp/fft";

function naiveDft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  const or = new Float64Array(n);
  const oi = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      const a = (-2 * Math.PI * k * t) / n;
      or[k] += re[t] * Math.cos(a) - im[t] * Math.sin(a);
      oi[k] += re[t] * Math.sin(a) + im[t] * Math.cos(a);
    }
  }
  return [or, oi];
}

function rand(n: number, seed: number) {
  let s = seed;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out[i] = s / 2147483648 - 0.5;
  }
  return out;
}

describe("FFT", () => {
  it.each([1, 2, 8, 64, 256])("matches a naive DFT at n=%i", (n) => {
    const re = rand(n, n);
    const im = rand(n, n + 1);
    const [er, ei] = naiveDft(re, im);
    new FFT(n).forward(re, im);
    for (let k = 0; k < n; k++) {
      expect(re[k]).toBeCloseTo(er[k], 9);
      expect(im[k]).toBeCloseTo(ei[k], 9);
    }
  });

  it("round-trips at n=2048", () => {
    const re = rand(2048, 7);
    const im = rand(2048, 8);
    const r0 = Float64Array.from(re);
    const i0 = Float64Array.from(im);
    const f = new FFT(2048);
    f.forward(re, im);
    f.inverse(re, im);
    for (let i = 0; i < 2048; i++) {
      expect(re[i]).toBeCloseTo(r0[i], 12);
      expect(im[i]).toBeCloseTo(i0[i], 12);
    }
  });

  it("rejects non powers of two", () => {
    expect(() => new FFT(562)).toThrow();
  });
});
