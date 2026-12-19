// POST /api/check-subscription
//
// Server-side entitlement check by email. Consults BOTH billing sources:
//   - RevenueCat (hosted web checkout / Play / App Store), using the project
//     secret key so it works even when the client SDK key is wrong or missing
//   - Stripe (the app's own Stripe Checkout subscriptions)
// Returns { active, source, status }.
"use strict";

const { getStripeClient, isValidEmail } = require("./_stripe");

const ACTIVE_STATUSES = new Set(["active", "trialing"]);
const RC_V1 = "https://api.revenuecat.com/v1";

async function stripeStatus(email) {
  try {
    const stripe = getStripeClient();
    let customer = null;
    for (const candidate of [...new Set([email, email.toLowerCase()])]) {
      const customers = await stripe.customers.list({ email: candidate, limit: 1 });
      if (customers.data[0]) { customer = customers.data[0]; break; }
    }
    if (!customer) return { active: false, status: null };
    const subs = await stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 10 });
    const active = subs.data.find((s) => ACTIVE_STATUSES.has(s.status));
    return { active: !!active, status: active ? active.status : (subs.data[0]?.status || null) };
  } catch (error) {
    console.error("Stripe subscription lookup failed:", error?.message || error);
    return { active: false, status: null, error: true };
  }
}

async function revenueCatStatus(email) {
  const key = process.env.REVENUECAT_SECRET_API_KEY || process.env.REVENUECAT_SECRET_KEY;
  if (!key) return { active: false, entitlement: null, error: true };
  try {
    const res = await fetch(`${RC_V1}/subscribers/${encodeURIComponent(email.toLowerCase())}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    });
    if (!res.ok) {
      console.error("RevenueCat subscriber lookup failed:", res.status);
      return { active: false, entitlement: null, error: true };
    }
    const data = await res.json().catch(() => null);
    const entitlements = data?.subscriber?.entitlements || {};
    for (const [name, info] of Object.entries(entitlements)) {
      const expires = info?.expires_date;
      if (!expires || new Date(expires).getTime() > Date.now()) {
        return { active: true, entitlement: name, billingIssue: false };
      }
    }
    const subs = data?.subscriber?.subscriptions || {};
    const billingIssue = Object.values(subs).some((s) => !!s?.billing_issues_detected_at);
    return { active: false, entitlement: null, billingIssue };
  } catch (error) {
    console.error("RevenueCat lookup failed:", error?.message || error);
    return { active: false, entitlement: null, error: true };
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: "A valid email address is required." });
  }

  const [stripe, revenueCat] = await Promise.all([stripeStatus(email), revenueCatStatus(email)]);

  const active = stripe.active || revenueCat.active;
  const source = revenueCat.active ? "revenuecat" : stripe.active ? "stripe" : null;

  return res.status(200).json({
    active,
    source,
    status: stripe.status,
    entitlement: revenueCat.entitlement,
    billingIssue: !!revenueCat.billingIssue,
    checkedRevenueCat: !revenueCat.error,
  });
};
