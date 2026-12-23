// POST /api/admin-subscribers
//
// Admin-only: lists the people who currently have a paid subscription, from
// both billing sources (Stripe subscriptions, plus RevenueCat for accounts
// and known subscribers that did not match a Stripe subscription). The
// Account screen merges this with the signed-up accounts into one list.
// Needs SUPABASE_SERVICE_ROLE_KEY (same as /api/admin-users).
"use strict";

const { getStripeClient } = require("./_stripe");
const { revenueCatStatus } = require("./_entitlement");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hbesqtcjkcjmzowhgowe.supabase.co";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// Subscription statuses that still mean the person is subscribed.
const LISTED_STATUSES = { active: 3, trialing: 2, past_due: 1 };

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
  for (let page = 0; page < 10; page++) {
    const params = { status: "all", limit: 100, expand: ["data.customer"] };
    if (startingAfter) params.starting_after = startingAfter;
    const list = await stripe.subscriptions.list(params);
    const data = list.data || [];
    for (const sub of data) {
      const rank = LISTED_STATUSES[sub.status];
      if (!rank) continue;
      const customer = sub.customer && typeof sub.customer === "object" ? sub.customer : null;
      const email = String((customer && customer.email) || (sub.metadata && sub.metadata.email) || "").trim().toLowerCase();
      if (!email) continue;
      const prev = out.get(email);
      if (!prev || rank > LISTED_STATUSES[prev]) out.set(email, sub.status);
    }
    if (!list.has_more || !data.length) break;
    startingAfter = data[data.length - 1].id;
  }
  return out;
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
    let stripeError = null;
    try {
      const stripeMap = await stripeSubscribers();
      stripeMap.forEach(function (status, email) { subscribers.set(email, { status: status, source: "stripe" }); });
    } catch (error) {
      stripeError = error && error.message ? error.message : String(error);
    }

    // RevenueCat: only checked for emails we already know (accounts and
    // subscribers assigned a company before), so the list stays small.
    const known = new Set();
    const accRes = await svcGet("/rest/v1/accounts?select=email");
    (Array.isArray(accRes.data) ? accRes.data : []).forEach(function (r) {
      if (r && r.email) known.add(String(r.email).toLowerCase());
    });
    const scRes = await svcGet("/rest/v1/subscriber_companies?select=email");
    (Array.isArray(scRes.data) ? scRes.data : []).forEach(function (r) {
      if (r && r.email) known.add(String(r.email).toLowerCase());
    });
    const check = Array.from(known).filter(function (e) { return !subscribers.has(e); });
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

    return res.status(200).json({ subscribers: list, stripeError: stripeError });
  } catch (err) {
    return res.status(500).json({ error: "Server error: " + (err && err.message ? err.message : String(err)) });
  }
};
