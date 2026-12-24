// POST /api/send-push
//
// Sends phone notifications when a closure is posted or assigned:
//   - web push (Android Chrome, iPhone home-screen web app) via push.js
//   - APNs (iPhone app) via the device token saved by push-native.js
// The phone also shows a number badge on the app icon = unread alerts.
//
//   { type: "closure", closure_id }
//   { type: "assignment", closure_id, account_id }
//   { type: "badge" }                      -> only updates the caller's icon badge
//
// Vercel environment variables:
//   SUPABASE_SERVICE_ROLE_KEY (already used by the admin endpoints)
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY                    (web push)
//   APNS_KEY_P8 (base64 .p8), APNS_KEY_ID, APNS_TEAM_ID    (iPhone app)
//   APNS_BUNDLE_ID (optional), APNS_SANDBOX=true (optional)
"use strict";

const crypto = require("crypto");
const http2 = require("http2");
const webpush = require("web-push");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hbesqtcjkcjmzowhgowe.supabase.co";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "https://railroad-crossings-app.vercel.app";
const APNS_KEY_P8 = process.env.APNS_KEY_P8 || "";
const APNS_KEY_ID = process.env.APNS_KEY_ID || "";
const APNS_TEAM_ID = process.env.APNS_TEAM_ID || "";
const APNS_BUNDLE_ID = process.env.APNS_BUNDLE_ID || "com.johnwalker.railroadcrossings";
const APNS_SANDBOX = process.env.APNS_SANDBOX === "true";
const OPEN_URL = "./?pc=1";

async function svc(path, opts = {}) {
  const headers = { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json" };
  if (opts.prefer) headers.Prefer = opts.prefer;
  const res = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    method: opts.method || "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) {}
  return { ok: res.ok, status: res.status, data };
}

function companyKey(v) {
  return String(v || "").toLowerCase().replace(/\s+/g, " ").trim()
    .replace(/[\s,.]+(llc|inc|incorporated|co|company|corp|corporation|ltd|limited)\.?$/, "").trim();
}

function shortDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
}

function closureText(c) {
  const road = (c.road_name && String(c.road_name).trim()) || ("DOT #" + c.dot_number);
  const parts = [road + " (DOT #" + c.dot_number + ")"];
  if (c.closure_start) parts.push("closes " + shortDate(c.closure_start));
  return parts.join(" \u00b7 ");
}

async function unreadCount(accountId) {
  const r = await svc("closure_alerts?account_id=eq." + encodeURIComponent(accountId) + "&read_at=is.null&select=id&limit=99");
  return Array.isArray(r.data) ? r.data.length : 0;
}

/* ---------- APNs (iPhone app) ---------- */

function apnsKey() {
  if (!APNS_KEY_P8 || !APNS_KEY_ID || !APNS_TEAM_ID) return null;
  let pem = String(APNS_KEY_P8).trim();
  if (pem.indexOf("BEGIN") === -1) pem = Buffer.from(pem, "base64").toString("utf8");
  pem = pem.replace(/\\n/g, "\n");
  try { return crypto.createPrivateKey(pem); } catch (e) { return null; }
}

function apnsJwt(key) {
  const h = Buffer.from(JSON.stringify({ alg: "ES256", kid: APNS_KEY_ID })).toString("base64url");
  const p = Buffer.from(JSON.stringify({ iss: APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) })).toString("base64url");
  const sig = crypto.sign("sha256", Buffer.from(h + "." + p), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return h + "." + p + "." + sig;
}

function apnsSession() {
  const host = APNS_SANDBOX ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  return new Promise((resolve, reject) => {
    const session = http2.connect(host);
    session.once("connect", () => resolve(session));
    session.once("error", reject);
  });
}

function sendApns(session, jwt, deviceToken, payload, background) {
  return new Promise((resolve) => {
    let status = 0;
    let body = "";
    let req;
    try {
      req = session.request({
        ":method": "POST",
        ":path": "/3/device/" + deviceToken,
        "authorization": "bearer " + jwt,
        "apns-topic": APNS_BUNDLE_ID,
        "apns-push-type": background ? "background" : "alert",
        "apns-priority": background ? "5" : "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 43200),
        "content-type": "application/json"
      });
    } catch (e) {
      resolve({ status: 0, body: String(e && e.message) });
      return;
    }
    req.on("response", (headers) => { status = Number(headers[":status"]) || 0; });
    req.setEncoding("utf8");
    req.on("data", (d) => { body += d; });
    req.on("end", () => resolve({ status, body }));
    req.on("error", (err) => resolve({ status: 0, body: String(err && err.message) }));
    req.end(JSON.stringify(payload));
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return; }
  if (!SERVICE_KEY) { res.status(500).json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set in Vercel." }); return; }

  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) { res.status(401).json({ error: "Sign in first." }); return; }

  const meRes = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { apikey: ANON_KEY, Authorization: "Bearer " + token } });
  if (!meRes.ok) { res.status(401).json({ error: "Sign in first." }); return; }
  const me = await meRes.json();
  const meId = me && me.id;
  if (!meId) { res.status(401).json({ error: "Sign in first." }); return; }

  const body = req.body || {};
  const type = ["assignment", "badge"].indexOf(body.type) !== -1 ? body.type : "closure";
  const isBadge = type === "badge";

  const meAcctRes = await svc("accounts?id=eq." + encodeURIComponent(meId) + "&select=id,email,is_admin,status,account_type,company,company_lead");
  const meAcct = Array.isArray(meAcctRes.data) ? meAcctRes.data[0] : null;
  const isPoster = !!(meAcct && (meAcct.is_admin || (meAcct.status === "approved" && ["contractor", "agency", "supervisor"].indexOf(meAcct.account_type) !== -1)));
  if (!isBadge && !isPoster && !(meAcct && meAcct.company_lead)) { res.status(403).json({ error: "Not allowed." }); return; }

  let closure = null;
  if (!isBadge) {
    const closureId = String(body.closure_id || "");
    if (!closureId) { res.status(400).json({ error: "closure_id is required." }); return; }
    const cRes = await svc("planned_closures?id=eq." + encodeURIComponent(closureId) + "&select=id,dot_number,road_name,closure_start,closure_end,assigned_to,posted_by");
    closure = Array.isArray(cRes.data) ? cRes.data[0] : null;
    if (!closure) { res.status(404).json({ error: "Closure not found." }); return; }
  }

  let targets = [];
  if (type === "assignment") {
    const aid = String(body.account_id || "");
    if (!aid) { res.status(400).json({ error: "account_id is required." }); return; }
    const tRes = await svc("accounts?id=eq." + encodeURIComponent(aid) + "&select=id,email,company,status");
    const t = Array.isArray(tRes.data) ? tRes.data[0] : null;
    if (!t) { res.status(404).json({ error: "Person not found." }); return; }
    if (!isPoster && companyKey(t.company) !== companyKey(meAcct.company)) {
      res.status(403).json({ error: "You can only assign people at your company." });
      return;
    }
    targets = [t];
  } else if (isBadge) {
    targets = [{ id: meId }];
  } else {
    const aRes = await svc("accounts?notify_closures=eq.true&status=eq.approved&select=id,email&limit=200");
    targets = (Array.isArray(aRes.data) ? aRes.data : []).filter((a) => a.id !== meId);
  }
  if (!targets.length) { res.status(200).json({ sent: 0, apns: 0, removed: 0, targets: 0 }); return; }

  const ids = targets.map((t) => encodeURIComponent(t.id)).join(",");
  const counts = {};
  async function badgeFor(accountId) {
    if (counts[accountId] === undefined) counts[accountId] = await unreadCount(accountId);
    return counts[accountId];
  }

  const title = type === "assignment" ? "Closure assigned to you" : "Road closure posted";
  const text = closure ? closureText(closure) : "";

  /* ---------- web push ---------- */
  let sent = 0;
  let removed = 0;
  if (!isBadge && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    const subRes = await svc("push_subscriptions?account_id=in.(" + ids + ")&select=id,account_id,endpoint,p256dh,auth");
    const subs = Array.isArray(subRes.data) ? subRes.data : [];
    for (const sub of subs) {
      const payload = {
        title,
        body: text,
        url: OPEN_URL,
        tag: "closure-" + closure.id,
        badgeCount: await badgeFor(sub.account_id)
      };
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: 43200 }
        );
        sent++;
      } catch (err) {
        const code = err && err.statusCode;
        if (code === 404 || code === 410) {
          await svc("push_subscriptions?id=eq." + encodeURIComponent(sub.id), { method: "DELETE", prefer: "return=minimal" });
          removed++;
        }
      }
    }
  }

  /* ---------- APNs (iPhone app) ---------- */
  let apnsSent = 0;
  let apnsRemoved = 0;
  const key = apnsKey();
  if (key) {
    const devRes = await svc("device_tokens?account_id=in.(" + ids + ")&select=id,account_id,token,platform");
    const devices = Array.isArray(devRes.data) ? devRes.data : [];
    if (devices.length) {
      const jwt = apnsJwt(key);
      let session = null;
      try { session = await apnsSession(); } catch (e) { session = null; }
      if (session) {
        for (const dev of devices) {
          const badge = await badgeFor(dev.account_id);
          const aps = isBadge
            ? { badge }
            : { alert: { title, body: text }, badge, sound: "default" };
          const payload = isBadge ? { aps } : { aps, url: OPEN_URL };
          const r = await sendApns(session, jwt, dev.token, payload, isBadge);
          if (r.status === 200) apnsSent++;
          else if (r.status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(r.body || "")) {
            await svc("device_tokens?id=eq." + encodeURIComponent(dev.id), { method: "DELETE", prefer: "return=minimal" });
            apnsRemoved++;
          }
        }
        try { session.close(); } catch (e) {}
      }
    }
  }

  res.status(200).json({ sent, apns: apnsSent, removed: removed + apnsRemoved, targets: targets.length, apnsConfigured: !!key });
};
