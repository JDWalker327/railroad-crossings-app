#!/usr/bin/env node
/* Turns on the Push Notifications capability for the app's bundle ID in
   Apple's developer portal (App Store Connect API), so the provisioning
   profile created during the build includes aps-environment.

   Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8_B64, BUNDLE_ID */
const crypto = require("crypto");

const KEY_ID = process.env.ASC_KEY_ID || "";
const ISSUER_ID = process.env.ASC_ISSUER_ID || "";
const KEY_B64 = process.env.ASC_KEY_P8_B64 || "";
const BUNDLE_ID = process.env.BUNDLE_ID || "com.johnwalker.railroadcrossings";

function jwt() {
  const key = crypto.createPrivateKey(Buffer.from(KEY_B64, "base64").toString("utf8"));
  const h = Buffer.from(JSON.stringify({ alg: "ES256", kid: KEY_ID, typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({ iss: ISSUER_ID, iat: now, exp: now + 900, aud: "appstoreconnect-v1" })).toString("base64url");
  const sig = crypto.sign("sha256", Buffer.from(h + "." + p), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return h + "." + p + "." + sig;
}

async function call(method, path, body) {
  const res = await fetch("https://api.appstoreconnect.apple.com" + path, {
    method,
    headers: { Authorization: "Bearer " + jwt(), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) {}
  return { ok: res.ok, status: res.status, data, text };
}

async function main() {
  if (!KEY_ID || !ISSUER_ID || !KEY_B64) {
    console.log("App Store Connect secrets missing - skipping the push capability step");
    return;
  }
  const list = await call("GET", "/v1/bundleIds?filter[identifier]=" + encodeURIComponent(BUNDLE_ID));
  const bid = list.data && list.data.data && list.data.data[0];
  if (!bid) {
    console.error("Bundle ID not found on the Apple developer account: " + BUNDLE_ID);
    process.exit(1);
  }
  const caps = await call("GET", "/v1/bundleIds/" + bid.id + "/bundleIdCapabilities?limit=200");
  const have = (caps.data && caps.data.data ? caps.data.data : []).some(
    (c) => c.attributes && c.attributes.capabilityType === "PUSH_NOTIFICATIONS"
  );
  if (have) {
    console.log("Push Notifications capability is already on for " + BUNDLE_ID);
    return;
  }
  const res = await call("POST", "/v1/bundleIdCapabilities", {
    data: {
      type: "bundleIdCapabilities",
      attributes: { capabilityType: "PUSH_NOTIFICATIONS" },
      relationships: { bundleId: { data: { type: "bundleIds", id: bid.id } } }
    }
  });
  if (!res.ok) {
    console.error("Could not enable Push Notifications: " + res.status + " " + res.text.slice(0, 300));
    process.exit(1);
  }
  console.log("Push Notifications capability enabled for " + BUNDLE_ID);
}

main().catch((e) => { console.error(e); process.exit(1); });
