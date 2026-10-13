import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp, pushMessage } from "../app.mjs";
import { deriveKeys, encryptPayload, isPushEndpoint, loadVapidKeys, vapidAuthorization, validSubscription } from "../push.mjs";

const b64 = (s) => Buffer.from(s, "base64url");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();

// The worked example in RFC 8291, section 5 and appendix A.
const RFC = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublicStart: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  ecdhSecret: "kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs",
  prkKey: "Snr3JMxaHVDXHWJn5wdC52WjpCtd2EIEGBykDcZW32k",
  ikm: "S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg",
  prk: "09_eUZGrsvxChDCGRCdkLiDXrReGOEVeSCdCcPBSJSc",
  cek: "oIhVW04MRdy2XN9CiKLxTg",
  nonce: "4h_95klXJ5E_qnoN",
};

/** A family phone: a key pair and auth secret, and the ability to decrypt. */
function phone(privateKey, auth = "BTBZMqHH6r4Tts7J_aSIgg") {
  const ecdh = createECDH("prime256v1");
  if (privateKey) ecdh.setPrivateKey(privateKey);
  else ecdh.generateKeys();
  const uaPublic = ecdh.getPublicKey();
  const authSecret = b64(auth);
  return {
    keys: { p256dh: uaPublic.toString("base64url"), auth },
    /** The receiving side of RFC 8291, written independently of push.mjs. */
    decrypt(body) {
      const salt = body.subarray(0, 16);
      const idLen = body[20];
      const asPublic = body.subarray(21, 21 + idLen);
      const ct = body.subarray(21 + idLen);
      const secret = ecdh.computeSecret(asPublic);
      const ikm = hmac(hmac(authSecret, secret), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
      const prk = hmac(salt, ikm);
      const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "latin1")).subarray(0, 16);
      const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "latin1")).subarray(0, 12);
      const d = createDecipheriv("aes-128-gcm", cek, nonce);
      d.setAuthTag(ct.subarray(ct.length - 16));
      const record = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
      assert.equal(record[record.length - 1], 2, "last-record delimiter");
      return record.subarray(0, record.length - 1);
    },
  };
}

describe("web push", () => {
  it("derives the same keys as the RFC 8291 example", () => {
    const ua = phone(b64(RFC.uaPrivate), RFC.auth);
    const k = deriveKeys({ uaPublic: b64(ua.keys.p256dh), authSecret: b64(RFC.auth), asPrivate: b64(RFC.asPrivate), salt: b64(RFC.salt) });
    assert.ok(k.asPublic.toString("base64url").startsWith(RFC.asPublicStart));
    for (const name of ["ecdhSecret", "prkKey", "ikm", "prk", "cek", "nonce"]) {
      assert.equal(k[name].toString("base64url"), RFC[name], name);
    }
  });

  it("encrypts so that only the phone can read it", () => {
    const ua = phone(b64(RFC.uaPrivate), RFC.auth);
    const body = encryptPayload(b64(RFC.plaintext), ua.keys, { asPrivate: b64(RFC.asPrivate), salt: b64(RFC.salt) });
    assert.equal(body.subarray(0, 16).toString("base64url"), RFC.salt);
    assert.equal(body.readUInt32BE(16), 4096);
    assert.equal(ua.decrypt(body).toString(), "When I grow up, I want to be a watermelon");
    // A different phone cannot.
    const other = phone();
    assert.throws(() => other.decrypt(body));
    // Fresh key and salt every message: the same text never looks the same.
    const a = encryptPayload(Buffer.from("x"), ua.keys);
    const b = encryptPayload(Buffer.from("x"), ua.keys);
    assert.notDeepEqual(a, b);
    assert.equal(ua.decrypt(a).toString(), "x");
  });

  it("only delivers to real push services", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/QH8", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=1"]) {
      assert.ok(isPushEndpoint(ok), ok);
    }
    for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://127.0.0.1/x", "https://localhost/x", "https://fcm.googleapis.com:8443/x", "https://evilpush.apple.com.example/x", "not a url"]) {
      assert.ok(!isPushEndpoint(bad), bad);
    }
    const keys = phone().keys;
    assert.ok(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }));
    assert.equal(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { ...keys, auth: "AAAA" } }), null);
  });

  it("signs a VAPID token the push service can verify", () => {
    const vapid = loadVapidKeys(null);
    const now = 1_700_000_000_000;
    const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", vapid, "mailto:a@b.c", now);
    const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(key, vapid.publicKey);
    const [h, c, sig] = token.split(".");
    const claims = JSON.parse(b64(c).toString());
    assert.equal(claims.aud, "https://fcm.googleapis.com");
    assert.equal(claims.sub, "mailto:a@b.c");
    assert.ok(claims.exp > now / 1000 && claims.exp <= now / 1000 + 24 * 3600);
    const pub = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64(key).subarray(1, 33).toString("base64url"), y: b64(key).subarray(33).toString("base64url") }, format: "jwk" });
    assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: "ieee-p1363" }, b64(sig)));
  });

  it("writes notifications people can act on", () => {
    assert.match(pushMessage({ type: "fall_alert", room: "Grandma's room", sensorId: "s" }).title, /Possible fall: Grandma's room/);
    assert.equal(pushMessage({ type: "fall_alert", room: "R", sensorId: "s" }).urgent, true);
    assert.match(pushMessage({ type: "unanswered", room: "R", sensorId: "s" }).body, /911/);
    assert.match(pushMessage({ type: "fall_alert", room: "R", sensorId: "s", replay: true }).title, /^\[Replay\]/);
    // The "okay" message replaces the alert on the lock screen.
    assert.equal(pushMessage({ type: "fall_resolved", sensorId: "s" }).tag, pushMessage({ type: "fall_alert", sensorId: "s" }).tag);
    assert.equal(pushMessage({ type: "ack", sensorId: "s" }), null);
  });
});

describe("relay push delivery", () => {
  let server;
  let base;
  let app;
  let sent = [];
  let status = 201;
  const dataDir = mkdtempSync(join(tmpdir(), "sentinel-push-"));
  const fakeFetch = async (url, init) => {
    sent.push({ url, init });
    return { status };
  };
  const family = phone();
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/family-1", keys: family.keys };

  before(async () => {
    app = createApp({ dataDir, push: { fetchImpl: fakeFetch, subject: "mailto:t@example.com" } });
    server = createServer(app.handler);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  const post = (path, body) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-household": "P1" }, body: JSON.stringify(body) });
  const decoded = (i) => JSON.parse(family.decrypt(Buffer.from(sent[i].init.body)).toString());

  it("hands out the relay's public key", async () => {
    const r = await fetch(`${base}/api/push/key?household=P1`).then((x) => x.json());
    assert.equal(r.publicKey, app.vapidPublicKey);
    assert.equal(b64(r.publicKey).length, 65);
  });

  it("refuses a subscription that points anywhere but a push service", async () => {
    const r = await post("/api/push/subscribe", { subscription: { ...subscription, endpoint: "https://169.254.169.254/latest" } });
    assert.equal(r.status, 400);
  });

  it("subscribes and sends a test notification to that phone only", async () => {
    sent = [];
    assert.equal((await post("/api/push/subscribe", { subscription, test: true })).status, 200);
    await app.flushPush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, subscription.endpoint);
    assert.equal(sent[0].init.headers["Content-Encoding"], "aes128gcm");
    assert.match(sent[0].init.headers.Authorization, /^vapid t=/);
    assert.equal(decoded(0).type, "test_alert");
  });

  it("pushes a fall alert, urgently and readable only by the phone", async () => {
    sent = [];
    await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [{ id: "f-1", type: "fall_alert", at: 5, probability: 0.9 }] });
    await app.flushPush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].init.headers.Urgency, "high");
    const m = decoded(0);
    assert.equal(m.title, "Possible fall: Bedroom");
    assert.equal(m.eventId, "f-1");
    assert.ok(!Buffer.from(sent[0].init.body).includes("Bedroom"), "room name is not sent in the clear");
  });

  it("does not push acknowledgements", async () => {
    sent = [];
    await post("/api/ack", { eventId: "f-1", by: "Mom" });
    await app.flushPush();
    assert.equal(sent.length, 0);
  });

  it("remembers subscriptions across a restart", async () => {
    const again = createApp({ dataDir, push: { fetchImpl: fakeFetch } });
    assert.equal(again.vapidPublicKey, app.vapidPublicKey, "same keys, or every phone would have to resubscribe");
    const srv = createServer(again.handler);
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    sent = [];
    await fetch(`http://127.0.0.1:${srv.address().port}/api/events`, {
      method: "POST", headers: { "content-type": "application/json", "x-household": "P1" },
      body: JSON.stringify({ sensorId: "s1", room: "Bedroom", events: [{ id: "f-2", type: "fall_alert", at: 8 }] }),
    });
    await again.flushPush();
    srv.close();
    assert.equal(sent.length, 1);
    assert.equal(decoded(0).eventId, "f-2");
  });

  it("forgets a phone the push service says is gone", async () => {
    status = 410;
    sent = [];
    await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [{ id: "t-1", type: "test_alert", at: 6 }] });
    await app.flushPush();
    assert.equal(sent.length, 1);
    status = 201;
    sent = [];
    await post("/api/events", { sensorId: "s1", room: "Bedroom", events: [{ id: "t-2", type: "test_alert", at: 7 }] });
    await app.flushPush();
    assert.equal(sent.length, 0);
  });
});
