// POST /api/check-subscription
//
// Server-side entitlement check by email. Consults BOTH billing sources:
//   - RevenueCat (hosted web checkout / Play / App Store), using the project
//     secret key so it works even when the client SDK key is wrong or missing
//   - Stripe (the app's own Stripe Checkout subscriptions)
// Returns { active, source, status }.
"use strict";

const { isValidEmail } = require("./_stripe");
const { stripeStatus, revenueCatStatus } = require("./_entitlement");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hbesqtcjkcjmzowhgowe.supabase.co";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// Remember confirmed subscribers so the admin list can show them (the app
// keeps no other record of who is paying).
async function recordSubscriber(email, status, source) {
  if (!SERVICE_KEY) return;
  try {
    await fetch(SUPABASE_URL + "/rest/v1/subscribers", {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: "Bearer " + SERVICE_KEY,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates"
      },
      body: JSON.stringify([{
        email: email.trim().toLowerCase(),
        status: status || "active",
        source: source || "check",
        updated_at: new Date().toISOString()
      }])
    });
  } catch (e) {
    console.error("Could not record subscriber:", e && e.message ? e.message : e);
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

  if (active) await recordSubscriber(email, stripe.status, source);

  return res.status(200).json({
    active,
    source,
    status: stripe.status,
    entitlement: revenueCat.entitlement,
    billingIssue: !!revenueCat.billingIssue,
    checkedRevenueCat: !revenueCat.error,
  });
};
