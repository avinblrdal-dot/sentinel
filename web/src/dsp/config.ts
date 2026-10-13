// config/sentinel.json is the single source of truth, shared with Python.
import raw from "../../../config/sentinel.json";

export type SentinelConfig = typeof raw;
export const CONFIG: SentinelConfig = raw;
