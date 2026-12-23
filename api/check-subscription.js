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
