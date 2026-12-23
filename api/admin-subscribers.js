// POST /api/admin-subscribers
//
// Admin-only: lists the people who currently have a paid subscription, from
// every billing source the app uses:
//   - Stripe subscriptions (the app's own Checkout)
//   - RevenueCat (hosted web paywall, Play Billing, App Store) when
//     REVENUECAT_PROJECT_ID and a v2 secret key are set in Vercel
//   - the subscribers table, filled in whenever /api/check-subscription
//     confirms an active subscription
//   - a RevenueCat v1 lookup for accounts / known subscribers that did not
//     show up above
// Needs SUPABASE_SERVICE_ROLE_KEY (same as /api/admin-users).
"use strict";

const { getStripeClient } = require("./_stripe");
const { revenueCatStatus } = require("./_entitlement");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hbesqtcjkcjmzowhgowe.supabase.co";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const RC_ORIGIN = "https://api.revenuecat.com";

// Subscription statuses that still mean the person is subscribed.
const LISTED_STATUSES = { active: 3, trialing: 2, past_due: 1 };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function svcGet(path) {
  const res = await fetch(SUPABASE_URL + path, {
    headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY }
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) {}
  return { ok: res.ok, data };
}

async function isAdmin(req, res) {
  const auth = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!auth) { res.status(401).json({ error: "Sign in as an admin first." }); return false; }
  const meRes = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: ANON_KEY, Authorization: "Bearer " + auth }
  });
  if (!meRes.ok) { res.status(401).json({ error: "Your session has expired. Sign in again." }); return false; }
  const me = await meRes.json().catch(() => null);
  if (!me || !me.id) { res.status(401).json({ error: "Sign in as an admin first." }); return false; }
  const callerRes = await svcGet("/rest/v1/accounts?select=is_admin&id=eq." + encodeURIComponent(me.id));
  const caller = Array.isArray(callerRes.data) ? callerRes.data[0] : null;
  if (!caller || !caller.is_admin) { res.status(403).json({ error: "Only an admin can see subscribers." }); return false; }
  return true;
}

async function stripeSubscribers() {
  const out = new Map();
  const stripe = getStripeClient();
  let startingAfter = null;
  for (let page = 0; page < 4; page++) {
    const params = { status: "all", limit: 100, expand: ["data.customer"] };
    if (startingAfter) params.starting_after = startingAfter;
    const list = await stripe.subscriptions.list(params);
    const data = list.data || [];
    for (const sub of data) {
      const rank = LISTED_STATUSES[sub.status];
      if (!rank) continue;
      const customer = sub.customer && typeof sub.customer === "object" ? sub.customer : null;
      const meta = sub.metadata || {};
      const email = String((customer && customer.email) || meta.email || meta.app_user_id || "").trim().toLowerCase();
      if (!email) continue;
      const prev = out.get(email);
      if (!prev || rank > LISTED_STATUSES[prev]) out.set(email, sub.status);
    }
    if (!list.has_more || !data.length) break;
    startingAfter = data[data.length - 1].id;
  }
  return out;
}

async function rcGet(url, key) {
  const res = await fetch(url, { headers: { Authorization: "Bearer " + key, Accept: "application/json" } });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) {}
  if (!res.ok) throw new Error((data && data.message) || ("HTTP " + res.status));
  return data;
}

async function revenueCatSubscribers() {
  const projectId = String(process.env.REVENUECAT_PROJECT_ID || "").trim();
  const key = String(process.env.REVENUECAT_V2_SECRET_API_KEY || process.env.REVENUECAT_SECRET_API_KEY || "").trim();
  if (!projectId || !key) return { configured: false, emails: new Map() };
  const out = new Map();
  const base = RC_ORIGIN + "/v2/projects/" + encodeURIComponent(projectId);
  const abs = function (p) { return String(p).startsWith("http") ? p : RC_ORIGIN + (String(p).startsWith("/v2/") ? "" : "/v2") + p; };
  const deadline = Date.now() + 2500;

  // 1. Collect customer ids (100 per page).
  const ids = [];
  let next = base + "/customers?limit=100";
  for (let page = 0; page < 10 && next && Date.now() < deadline; page++) {
    const data = await rcGet(next, key);
    for (const cust of (data && data.items) || []) {
      const id = String(cust && cust.id ? cust.id : "");
      if (id) ids.push(id);
    }
    next = data && data.next_page ? abs(data.next_page) : "";
  }

  // 2. Check each customer's subscriptions in small parallel batches, stopping
  //    at the time budget so the request stays fast.
  for (let i = 0; i < ids.length && Date.now() < deadline; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map(async function (id) {
      try {
        const subs = await rcGet(base + "/customers/" + encodeURIComponent(id) + "/subscriptions?limit=20", key);
        const active = ((subs && subs.items) || []).find(function (s) {
          return s && (s.gives_access === true || LISTED_STATUSES[s.status]);
        });
        if (!active) return;
        let email = EMAIL_PATTERN.test(id) ? id.toLowerCase() : "";
        if (!email) {
          const attrs = await rcGet(base + "/customers/" + encodeURIComponent(id) + "/attributes?limit=50", key).catch(function () { return null; });
          const hit = ((attrs && attrs.items) || []).find(function (a) { return a && /email/i.test(String(a.key || a.name || "")) && a.value; });
          if (hit) email = String(hit.value).trim().toLowerCase();
        }
        if (email) out.set(email, active.status || "active");
      } catch (e) {}
    }));
  }
  return { configured: true, emails: out, scanned: ids.length };
}
module.exports = async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ error: "Method not allowed." });
    }
    if (!SERVICE_KEY) {
      return res.status(500).json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set in Vercel. Add it to the project's environment variables, then redeploy." });
    }
    if (!(await isAdmin(req, res))) return;

    const subscribers = new Map(); // email -> { status, source }
    const sources = {
      stripe: { ok: true, count: 0, error: null },
      revenuecat: { configured: false, ok: true, count: 0, error: null },
      registry: { ok: true, count: 0, error: null }
    };

    try {
      const stripeMap = await stripeSubscribers();
      stripeMap.forEach(function (status, email) { subscribers.set(email, { status: status, source: "stripe" }); });
      sources.stripe.count = stripeMap.size;
    } catch (error) {
      sources.stripe.ok = false;
      sources.stripe.error = error && error.message ? error.message : String(error);
    }

    try {
      const rc = await revenueCatSubscribers();
      sources.revenuecat.configured = rc.configured;
      sources.revenuecat.scanned = rc.scanned || 0;
      rc.emails.forEach(function (status, email) {
        if (!subscribers.has(email)) subscribers.set(email, { status: status, source: "revenuecat" });
      });
      sources.revenuecat.count = rc.emails.size;
    } catch (error) {
      sources.revenuecat.configured = true;
      sources.revenuecat.ok = false;
      sources.revenuecat.error = error && error.message ? error.message : String(error);
    }

    // Registry: emails recorded by /api/check-subscription when it confirmed
    // an active subscription.
    try {
      const regRes = await svcGet("/rest/v1/subscribers?select=email,status,source");
      if (regRes.ok && Array.isArray(regRes.data)) {
        regRes.data.forEach(function (r) {
          if (!r || !r.email) return;
          const e = String(r.email).toLowerCase();
          if (!subscribers.has(e)) subscribers.set(e, { status: r.status || "active", source: r.source || "check" });
        });
        sources.registry.count = regRes.data.length;
      }
    } catch (e) {
      sources.registry.ok = false;
    }

    // RevenueCat v1 lookup for emails we already know (accounts and
    // subscribers given a company before) that did not show up above.
    const known = new Set();
    const accRes = await svcGet("/rest/v1/accounts?select=email");
    (Array.isArray(accRes.data) ? accRes.data : []).forEach(function (r) {
      if (r && r.email) known.add(String(r.email).toLowerCase());
    });
    const scRes = await svcGet("/rest/v1/subscriber_companies?select=email");
    (Array.isArray(scRes.data) ? scRes.data : []).forEach(function (r) {
      if (r && r.email) known.add(String(r.email).toLowerCase());
    });
    const check = Array.from(known).filter(function (e) { return !subscribers.has(e); }).slice(0, 24);
    for (let i = 0; i < check.length; i += 6) {
      const batch = check.slice(i, i + 6);
      const results = await Promise.all(batch.map(function (email) { return revenueCatStatus(email); }));
      results.forEach(function (rc, idx) {
        if (rc && rc.active) subscribers.set(batch[idx], { status: "active", source: "revenuecat" });
      });
    }

    const list = Array.from(subscribers.entries())
      .map(function (e) { return { email: e[0], status: e[1].status, source: e[1].source }; })
      .sort(function (a, b) { return a.email.localeCompare(b.email); });

    return res.status(200).json({ subscribers: list, sources: sources });
  } catch (err) {
    return res.status(500).json({ error: "Server error: " + (err && err.message ? err.message : String(err)) });
  }
};
