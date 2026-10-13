// Start the relay. HTTPS if server/certs/{key,cert}.pem exist (phones need a
// secure page to use the microphone), otherwise plain HTTP for localhost.
import { existsSync, readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(join(here, "../config/sentinel.json"), "utf8"));
const app = createApp({
  staticDir: process.env.SENTINEL_STATIC ?? join(here, "../web/dist"),
  dataDir: process.env.SENTINEL_DATA ?? join(here, "data"),
  offlineAfterS: config.alerts.offline_after_s,
  escalateAfterS: config.alerts.escalate_after_s,
  // Push services ask for a contact in case the relay misbehaves.
  push: { subject: process.env.SENTINEL_PUSH_CONTACT ?? "mailto:sentinel@example.com" },
});
setInterval(app.tick, 10_000);

const key = join(here, "certs/key.pem");
const cert = join(here, "certs/cert.pem");
const tls = existsSync(key) && existsSync(cert);
const port = Number(process.env.PORT ?? (tls ? 8443 : 8080));
const server = tls
  ? createHttps({ key: readFileSync(key), cert: readFileSync(cert) }, app.handler)
  : createHttp(app.handler);

server.listen(port, "0.0.0.0", () => {
  const scheme = tls ? "https" : "http";
  const lan = Object.values(networkInterfaces()).flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
  console.log(`Sentinel relay on ${scheme}://localhost:${port}`);
  for (const ip of lan) console.log(`  sensor:  ${scheme}://${ip}:${port}/\n  family:  ${scheme}://${ip}:${port}/family`);
  if (!tls) console.log("  (no certs: phones on the network cannot use the microphone; run ./make-cert.sh)");
});
