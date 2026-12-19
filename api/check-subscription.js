// POST /api/check-subscription
//
// Confirms server-side whether the email on file has an active (or trialing)
// Stripe subscription. The app unlocks Pro from RevenueCat, which does not
// always see subscriptions bought through the app's own Stripe Checkout, so
// this endpoint is the direct Stripe check.
"use strict";

const { getStripeClient, isValidEmail } = require("./_stripe");

const ACTIVE_STATUSES = new Set(["active", "trialing"]);

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: "A valid email address is required." });
  }

  try {
    const stripe = getStripeClient();

    let customer = null;
    for (const candidate of [...new Set([email, email.toLowerCase()])]) {
      const customers = await stripe.customers.list({ email: candidate, limit: 1 });
      if (customers.data[0]) {
        customer = customers.data[0];
        break;
      }
    }
    if (!customer) return res.status(200).json({ active: false, status: null });

    const subs = await stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 10 });
    const active = subs.data.find((s) => ACTIVE_STATUSES.has(s.status));
    return res.status(200).json({ active: !!active, status: active ? active.status : (subs.data[0]?.status || null) });
  } catch (error) {
    console.error("Error checking Stripe subscription:", error);
    if (error?.type === "StripeAuthenticationError") {
      return res.status(500).json({ error: "Stripe key rejected." });
    }
    return res.status(500).json({ error: "Unable to check subscription." });
  }
};
