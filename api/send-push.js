// POST /api/send-push
//
// Sends a phone notification (web push) when a closure is posted or when a
// closure is assigned to a tech. The phone shows the notification and sets the
// app icon badge to the number of unread alerts for that person.
//
//   { type: "closure", closure_id }
//   { type: "assignment", closure_id, account_id }
//
// Needs in the Vercel project's environment variables:
//   SUPABASE_SERVICE_ROLE_KEY (already used by the admin endpoints)
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  (see docs/phone-alerts.md)
"use strict";

const webpush = require("web-push");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hbesqtcjkcjmzowhgowe.supabase.co";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "https://railroad-crossings-app.vercel.app";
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

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return; }
  if (!SERVICE_KEY || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    res.status(500).json({ error: "Phone alerts are not set up yet. Add SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in Vercel." });
    return;
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) { res.status(401).json({ error: "Sign in first." }); return; }

  const meRes = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { apikey: ANON_KEY, Authorization: "Bearer " + token } });
  if (!meRes.ok) { res.status(401).json({ error: "Sign in first." }); return; }
  const me = await meRes.json();
  const meId = me && me.id;
  if (!meId) { res.status(401).json({ error: "Sign in first." }); return; }

  const meAcctRes = await svc("accounts?id=eq." + encodeURIComponent(meId) + "&select=id,email,is_admin,status,account_type,company,company_lead");
  const meAcct = Array.isArray(meAcctRes.data) ? meAcctRes.data[0] : null;
  const isPoster = !!(meAcct && (meAcct.is_admin || (meAcct.status === "approved" && ["contractor", "agency", "supervisor"].indexOf(meAcct.account_type) !== -1)));
  if (!isPoster && !(meAcct && meAcct.company_lead)) { res.status(403).json({ error: "Not allowed." }); return; }

  const body = req.body || {};
  const type = body.type === "assignment" ? "assignment" : "closure";
  const closureId = String(body.closure_id || "");
  if (!closureId) { res.status(400).json({ error: "closure_id is required." }); return; }

  const cRes = await svc("planned_closures?id=eq." + encodeURIComponent(closureId) + "&select=id,dot_number,road_name,closure_start,closure_end,assigned_to,posted_by");
  const closure = Array.isArray(cRes.data) ? cRes.data[0] : null;
  if (!closure) { res.status(404).json({ error: "Closure not found." }); return; }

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
  } else {
    const aRes = await svc("accounts?notify_closures=eq.true&status=eq.approved&select=id,email&limit=200");
    targets = (Array.isArray(aRes.data) ? aRes.data : []).filter((a) => a.id !== meId);
  }
  if (!targets.length) { res.status(200).json({ sent: 0, removed: 0, targets: 0 }); return; }

  const ids = targets.map((t) => encodeURIComponent(t.id)).join(",");
  const subRes = await svc("push_subscriptions?account_id=in.(" + ids + ")&select=id,account_id,endpoint,p256dh,auth");
  const subs = Array.isArray(subRes.data) ? subRes.data : [];

  let sent = 0;
  let removed = 0;
  const counts = {};
  for (const sub of subs) {
    if (counts[sub.account_id] === undefined) counts[sub.account_id] = await unreadCount(sub.account_id);
    const payload = {
      title: type === "assignment" ? "Closure assigned to you" : "Road closure posted",
      body: closureText(closure),
      url: OPEN_URL,
      tag: "closure-" + closure.id,
      badgeCount: counts[sub.account_id]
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
  res.status(200).json({ sent, removed, targets: targets.length });
};
