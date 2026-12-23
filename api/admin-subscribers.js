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
// RevenueCat's customer list is paged (100 per page, with each customer's
// active entitlements and email attribute inline). Call again with
// { cursor } until next_cursor comes back empty.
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

// Save who is subscribed so the admin list loads from Supabase next time
// instead of scanning every billing source again. Only the subscriber fields
// are written; company, position, group and notification settings stay.
async function rememberSubscribers(list) {
  const now = new Date().toISOString();
  const rows = [];
  (list || []).forEach(function (s) {
    if (!s || !s.email) return;
    rows.push({
      email: String(s.email).toLowerCase(),
      sub_status: s.status || "active",
      sub_source: s.source || null,
      no_email: !!s.no_email,
      last_seen: now
    });
  });
  if (!rows.length) return;
  try {
    await fetch(SUPABASE_URL + "/rest/v1/subscriber_companies?on_conflict=email", {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: "Bearer " + SERVICE_KEY,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify(rows)
    });
  } catch (e) {}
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

// Reads RevenueCat customers from the cursor forward. A customer counts as a
// subscriber when they have a live entitlement, or (when their product is not
// attached to an entitlement) when one of their subscriptions still gives
// access. Only email-identified customers get that extra subscription check.
async function revenueCatPage(cursor, deadline) {
  const projectId = String(process.env.REVENUECAT_PROJECT_ID || "").trim();
  const key = String(process.env.REVENUECAT_V2_SECRET_API_KEY || process.env.REVENUECAT_SECRET_API_KEY || "").trim();
  if (!projectId || !key) return { configured: false, emails: new Map(), scanned: 0, next: "" };
  const out = new Map();
  const base = RC_ORIGIN + "/v2/projects/" + encodeURIComponent(projectId);
  const abs = function (p) { return String(p).startsWith("http") ? p : RC_ORIGIN + (String(p).startsWith("/v2/") ? "" : "/v2") + p; };
  const emailOf = function (cust) {
    const attrItems = cust && cust.attributes && Array.isArray(cust.attributes.items) ? cust.attributes.items : [];
    const hit = attrItems.find(function (a) { return a && /email/i.test(String(a.name || a.key || "")) && a.value; });
    if (hit) return String(hit.value).trim().toLowerCase();
    const id = String((cust && cust.id) || "");
    return EMAIL_PATTERN.test(id) ? id.trim().toLowerCase() : "";
  };

  let pageUrl = base + "/customers?limit=100";
  let pending = [];
  if (cursor) {
    if (cursor.charAt(0) === "{") {
      try {
        const c = JSON.parse(cursor);
        pageUrl = c && c.p ? abs(c.p) : "";
        pending = c && Array.isArray(c.q) ? c.q : [];
      } catch (e) { pageUrl = ""; }
    } else {
      pageUrl = abs(cursor);
    }
  }

  let scanned = 0;
  let pages = 0;
  const pageDeadline = deadline - 3000;
  while (pageUrl && Date.now() < pageDeadline && pages < 40) {
    const data = await rcGet(pageUrl, key);
    pages++;
    for (const cust of (data && data.items) || []) {
      scanned++;
      if (!cust) continue;
      const entItems = cust.active_entitlements && Array.isArray(cust.active_entitlements.items) ? cust.active_entitlements.items : [];
      const live = entItems.find(function (e) { return e && (!e.expires_at || e.expires_at > Date.now()); });
      const email = emailOf(cust);
      if (live) {
        const rowKey = email || String(cust.id || "");
        if (rowKey) out.set(rowKey, { status: "active", no_email: !email });
      } else if (email) {
        pending.push({ id: String(cust.id || ""), email: email });
      }
    }
    pageUrl = data && data.next_page ? abs(data.next_page) : "";
  }

  let i = 0;
  while (i < pending.length && Date.now() < deadline) {
    const batch = pending.slice(i, i + 6);
    i += batch.length;
    const results = await Promise.all(batch.map(function (c) {
      return rcGet(base + "/customers/" + encodeURIComponent(c.id) + "/subscriptions", key)
        .then(function (d) { return { c: c, d: d }; })
        .catch(function () { return null; });
    }));
    results.forEach(function (r) {
      if (!r || !r.c) return;
      const items = (r.d && r.d.items) || [];
      const active = items.find(function (s) { return s && (s.gives_access === true || LISTED_STATUSES[s.status]); });
      if (!active) return;
      if (!out.has(r.c.email)) out.set(r.c.email, { status: active.status || "active", no_email: false });
    });
  }

  const leftover = pending.slice(i);
  const next = pageUrl || leftover.length ? JSON.stringify({ p: pageUrl, q: leftover }) : "";
  return { configured: true, emails: out, scanned: scanned, next: next };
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

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const cursor = typeof body.cursor === "string" ? body.cursor : "";

    const subscribers = new Map(); // email -> { status, source }
    const sources = {
      stripe: { ok: true, count: 0, error: null },
      revenuecat: { configured: false, ok: true, count: 0, error: null, scanned: 0, no_email: 0 },
      registry: { ok: true, count: 0, error: null }
    };
    let nextCursor = "";

    if (!cursor) {
      try {
        const stripeMap = await stripeSubscribers();
        stripeMap.forEach(function (status, email) { subscribers.set(email, { status: status, source: "stripe" }); });
        sources.stripe.count = stripeMap.size;
      } catch (error) {
        sources.stripe.ok = false;
        sources.stripe.error = error && error.message ? error.message : String(error);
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
    }

    try {
      const rc = await revenueCatPage(cursor, Date.now() + 6000);
      sources.revenuecat.configured = rc.configured;
      sources.revenuecat.scanned = rc.scanned || 0;
      let noEmail = 0;
      rc.emails.forEach(function (info, key) {
        if (info && info.no_email) noEmail++;
        if (!subscribers.has(key)) {
          subscribers.set(key, { status: (info && info.status) || "active", source: "revenuecat", no_email: !!(info && info.no_email) });
        }
      });
      sources.revenuecat.count = rc.emails.size;
      sources.revenuecat.no_email = noEmail;
      nextCursor = rc.next || "";
    } catch (error) {
      sources.revenuecat.configured = true;
      sources.revenuecat.ok = false;
      sources.revenuecat.error = error && error.message ? error.message : String(error);
    }

    const list = Array.from(subscribers.entries())
      .map(function (e) { return { email: e[0], status: e[1].status, source: e[1].source, no_email: !!e[1].no_email }; })
      .sort(function (a, b) { return a.email.localeCompare(b.email); });

    await rememberSubscribers(list);

    return res.status(200).json({ subscribers: list, sources: sources, next_cursor: nextCursor });
  } catch (err) {
    return res.status(500).json({ error: "Server error: " + (err && err.message ? err.message : String(err)) });
  }
};
