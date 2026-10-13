// Named frequency bands from config/sentinel.json. Mirrors
// python/sentinel/config.py:Config.with_band.
import type { SentinelConfig } from "./config";

export type BandName = keyof SentinelConfig["bands"];

export const BAND_ORDER: BandName[] = ["standard", "low"];

export function withBand(cfg: SentinelConfig, name: BandName): SentinelConfig {
  const band = cfg.bands[name];
  if (!band) throw new Error(`unknown band ${String(name)}`);
  const out: SentinelConfig = structuredClone(cfg);
  out.chirp = { ...out.chirp, ...band.chirp };
  out.tone = { ...out.tone, ...band.tone };
  return out;
}
