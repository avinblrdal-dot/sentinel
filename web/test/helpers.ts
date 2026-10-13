import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect } from "vitest";

export function fixture<T = any>(name: string): T {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));
}

/** Relative-or-absolute closeness, reporting the worst index on failure. */
export function expectClose(got: ArrayLike<number>, want: ArrayLike<number>, rel = 1e-8, abs = 1e-12) {
  expect(got.length).toBe(want.length);
  let worst = -1;
  let worstErr = 0;
  for (let i = 0; i < want.length; i++) {
    const err = Math.abs(got[i] - want[i]);
    const tol = Math.max(abs, rel * Math.abs(want[i]));
    if (err > tol && err / tol > worstErr) {
      worstErr = err / tol;
      worst = i;
    }
  }
  if (worst >= 0) {
    throw new Error(`mismatch at ${worst}: got ${got[worst]}, want ${want[worst]} (${worstErr.toFixed(1)}x tolerance)`);
  }
}
