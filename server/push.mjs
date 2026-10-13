// Web Push: alerts that reach a family phone even when the family page is
// closed. Three standards, all implemented with Node's built-in crypto:
//
//   RFC 8030  delivery: POST the message to the subscription's endpoint, a
//             URL run by the browser's push service (Google, Apple, Mozilla,
//             Microsoft). Free, and no account with any of them is needed.
//   RFC 8291  encryption: the push service only relays ciphertext. Only the
//             family phone, which holds the private key, can read the alert.
//   RFC 8292  VAPID: the relay signs each request with its own key pair, so
//             the push service knows every message came from the same server
//             that the phone subscribed to.
//
// The test (test/push.test.mjs) checks the key derivation against the worked
// example in RFC 8291 and decrypts what encryptPayload produces.
import {
  createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
const bytes = (s) => Buffer.from(s, "utf8");

/** Push services the relay will deliver to. Anything else is refused, so a
 *  subscription can't make the relay POST to an arbitrary address. */
export const PUSH_HOSTS = [
  "fcm.googleapis.com", "updates.push.services.mozilla.com", ".push.apple.com", ".notify.windows.com",
];

export function isPushEndpoint(endpoint) {
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port) return false;
  return PUSH_HOSTS.some((h) => (h.startsWith(".") ? u.hostname.endsWith(h) : u.hostname === h));
}

/** A browser subscription with sane keys, or null. */
export function validSubscription(sub) {
  if (!sub || typeof sub.endpoint !== "string" || sub.endpoint.length > 1024 || !isPushEndpoint(sub.endpoint)) return null;
  const p256dh = typeof sub.keys?.p256dh === "string" ? Buffer.from(sub.keys.p256dh, "base64url") : null;
  const auth = typeof sub.keys?.auth === "string" ? Buffer.from(sub.keys.auth, "base64url") : null;
  if (!p256dh || p256dh.length !== 65 || p256dh[0] !== 4 || !auth || auth.length !== 16) return null;
  return { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
}

/**
 * RFC 8291 section 3.4: from the phone's public key and auth secret plus our
 * one-time key pair and salt, derive the content key and nonce.
 */
export function deriveKeys({ uaPublic, authSecret, asPrivate, salt }) {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(asPrivate);
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  // HKDF-Extract then -Expand to one block, written out as the RFC does.
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([bytes("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([bytes("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([bytes("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);
  return { asPublic, ecdhSecret, prkKey, ikm, prk, cek, nonce };
}

const RECORD_SIZE = 4096;

/**
 * Encrypt one message as a single aes128gcm record (RFC 8188):
 *   salt(16) | record size(4) | key id length(1) | our public key(65) | ciphertext+tag
 * `opts` fixes the one-time key and salt, for tests only.
 */
export function encryptPayload(plaintext, keys, opts = {}) {
  const uaPublic = Buffer.from(keys.p256dh, "base64url");
  const authSecret = Buffer.from(keys.auth, "base64url");
  let asPrivate = opts.asPrivate;
  if (!asPrivate) {
    const e = createECDH("prime256v1");
    e.generateKeys();
    asPrivate = e.getPrivateKey();
  }
  const salt = opts.salt ?? randomBytes(16);
  const { asPublic, cek, nonce } = deriveKeys({ uaPublic, authSecret, asPrivate, salt });
  // 0x02 marks the last (and only) record.
  const record = Buffer.concat([Buffer.from(plaintext), Buffer.from([2])]);
  if (record.length + 16 > RECORD_SIZE) throw new Error("push payload too large");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

/** The relay's VAPID key pair, created once and kept in `file` if given. */
export function loadVapidKeys(file) {
  if (file && existsSync(file)) {
    const { privateJwk } = JSON.parse(readFileSync(file, "utf8"));
    return vapidFromJwk(privateJwk);
  }
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  if (file) writeFileSync(file, JSON.stringify({ privateJwk: jwk }), { mode: 0o600 });
  return vapidFromJwk(jwk);
}

function vapidFromJwk(jwk) {
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
  return { publicKey: raw.toString("base64url"), privateKey: createPrivateKey({ key: jwk, format: "jwk" }) };
}

/** RFC 8292 Authorization header: a short-lived ES256 token for one push service. */
export function vapidAuthorization(endpoint, vapid, subject, nowMs = Date.now()) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: subject };
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc(claims)}`;
  // JWS wants the raw 64-byte r||s signature, not DER.
  const sig = sign("sha256", Buffer.from(unsigned), { key: vapid.privateKey, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${sig.toString("base64url")}, k=${vapid.publicKey}`;
}

/** Deliver one message. Resolves to the push service's HTTP status. */
export async function sendPush(sub, message, vapid, { subject, fetchImpl = globalThis.fetch, ttlS = 3600, urgency = "high", now = Date.now } = {}) {
  const res = await fetchImpl(sub.endpoint, {
    method: "POST",
    headers: {
      TTL: String(ttlS),
      Urgency: urgency,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      Authorization: vapidAuthorization(sub.endpoint, vapid, subject, now()),
    },
    body: encryptPayload(Buffer.from(JSON.stringify(message)), sub.keys),
  });
  return res.status;
}
