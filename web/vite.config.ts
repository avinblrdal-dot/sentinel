import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  server: {
    // config/sentinel.json lives one level up and is shared with Python.
    fs: { allow: [".."] },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        sensor: resolve(import.meta.dirname, "index.html"),
        family: resolve(import.meta.dirname, "family.html"),
      },
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
