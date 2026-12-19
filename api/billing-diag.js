// TEMPORARY diagnostic endpoint: reports what Stripe and RevenueCat know
// about a subscriber email so a locked paying user can be debugged.
"use strict";

const { getStripeClient, isValidEmail } = require("./_stripe");

function mask(email) {
  if (!email || typeof email !== "string") return null;
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  return (user.slice(0, 2) || "*") + "***@" + domain;
}

async function stripeDiag(email) {
  try {
    const stripe = getStripeClient();
    const found = [];
    for (const candidate of [...new Set([email, email.toLowerCase()])]) {
      const customers = await stripe.customers.list({ email: candidate, limit: 5 });
      for (const c of customers.data) {
        if (!found.some((f) => f.id === c.id)) found.push(c);
      }
    }
    const detail = [];
    for (const c of found) {
      const subs = await stripe.subscriptions.list({ customer: c.id, status: "all", limit: 10 });
      const sessions = await stripe.checkout.sessions.list({ customer: c.id, limit: 5 }).catch(() => ({ data: [] }));
      detail.push({
        id: c.id,
        created: new Date(c.created * 1000).toISOString(),
        subscriptions: subs.data.map((s) => ({ status: s.status, created: new Date(s.created * 1000).toISOString(), trial_end: s.trial_end, current_period_end: s.current_period_end })),
        checkout_sessions: sessions.data.map((s) => ({ status: s.status, mode: s.mode, created: new Date(s.created * 1000).toISOString() })),
      });
    }
    const recent = await stripe.customers.list({ limit: 15 });
    return {
      customersFound: detail,
      recentCustomers: recent.data.map((c) => ({ email: mask(c.email), created: new Date(c.created * 1000).toISOString() })),
    };
  } catch (error) {
    return { error: String(error?.message || error), type: error?.type || null };
  }
}

async function rcDiag(email) {
  const key = process.env.REVENUECAT_SECRET_API_KEY || process.env.REVENUECAT_SECRET_KEY;
  if (!key) return { error: "no RevenueCat secret key configured" };
  try {
    const res = await fetch("https://api.revenuecat.com/v1/subscribers/" + encodeURIComponent(email.toLowerCase()), {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
    });
    const body = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(body); } catch { /* ignore */ }
    const sub = parsed?.subscriber;
    return {
      httpStatus: res.status,
      subscriberFound: !!sub,
      entitlements: sub?.entitlements || null,
      subscriptions: sub?.subscriptions ? Object.keys(sub.subscriptions) : null,
      managementUrlPresent: !!sub?.management_url,
      firstSeen: sub?.first_seen || null,
      lastSeen: sub?.last_seen || null,
      rawError: sub ? undefined : body.slice(0, 300),
    };
  } catch (error) {
    return { error: String(error?.message || error) };
  }
}

module.exports = async function handler(req, res) {
  const email = typeof req.query?.email === "string" ? req.query.email.trim() : (typeof req.body?.email === "string" ? req.body.email.trim() : "");
  if (!isValidEmail(email)) return res.status(400).json({ error: "email query param required" });
  const [stripe, revenueCat] = await Promise.all([stripeDiag(email), rcDiag(email)]);
  return res.status(200).json({ email: mask(email), stripe, revenueCat });
};
