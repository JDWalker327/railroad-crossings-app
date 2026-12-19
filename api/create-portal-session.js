// POST /api/create-portal-session
//
// Returns a subscription management URL for the customer's email, where they
// can update their card or cancel. RevenueCat knows the right link for
// purchases it manages (web billing/Paddle, Play, App Store); subscriptions
// bought through Stripe Checkout fall back to the Stripe Billing Portal.
"use strict";

const REVENUECAT_API = "https://api.revenuecat.com/v1";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function revenueCatManagementUrl(email, secretKey) {
  const response = await fetch(
    `${REVENUECAT_API}/subscribers/${encodeURIComponent(email.toLowerCase())}`,
    {
      headers: {
        Authorization: `Bearer ${secretKey}`,
        Accept: "application/json",
      },
    }
  );

  if (!response.ok) {
    console.error("RevenueCat subscriber lookup failed:", response.status);
    return null;
  }

  const data = await response.json().catch(() => null);
  const subscriber = data?.subscriber;
  const topLevel = subscriber?.management_url;
  if (typeof topLevel === "string" && topLevel) return topLevel;
  // RevenueCat Billing stores the portal link per subscription, not on the
  // subscriber, so scan those too (otherwise we wrongly fall back to Stripe).
  const subs = subscriber?.subscriptions || {};
  for (const key of Object.keys(subs)) {
    const url = subs[key]?.management_url;
    if (typeof url === "string" && url) return url;
  }
  return null;
}

function getRequestOrigin(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return host ? `${proto}://${host}` : "";
}

async function stripePortalUrl(email, req) {
  const { getStripeClient } = require("./_stripe");

  let stripe;
  try {
    stripe = getStripeClient();
  } catch (error) {
    console.error("Stripe configuration error:", error.message);
    return { error: "Billing portal is not configured. Please try again later.", status: 500 };
  }

  // APP_URL is optional: fall back to the origin this request came in on.
  const appUrl = (process.env.APP_URL || getRequestOrigin(req)).replace(/\/+$/, "");
  if (!appUrl) {
    console.error("Stripe configuration error: APP_URL is not configured.");
    return { error: "Billing portal is not configured. Please try again later.", status: 500 };
  }

  // Stripe's email filter is an exact match, so try the address as typed and lowercased.
  let customer = null;
  for (const candidate of [...new Set([email, email.toLowerCase()])]) {
    const customers = await stripe.customers.list({ email: candidate, limit: 1 });
    if (customers.data[0]) {
      customer = customers.data[0];
      break;
    }
  }
  if (!customer) return { error: null, status: 404 };

  const returnUrl = `${appUrl}/?billing=return`;
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: customer.id,
      return_url: returnUrl,
    });
    return { url: session.url };
  } catch (error) {
    // A fresh Stripe account has no saved billing-portal settings yet.
    if (/configuration/i.test(String(error?.message || ""))) {
      const configuration = await createDefaultPortalConfiguration(stripe);
      const session = await stripe.billingPortal.sessions.create({
        customer: customer.id,
        return_url: returnUrl,
        configuration,
      });
      return { url: session.url };
    }
    throw error;
  }
}

async function createDefaultPortalConfiguration(stripe) {
  const existing = await stripe.billingPortal.configurations.list({ limit: 1 });
  if (existing.data[0]) return existing.data[0].id;

  const created = await stripe.billingPortal.configurations.create({
    business_profile: { headline: "Manage your subscription" },
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "address", "phone", "name"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
  });
  return created.id;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ error: "A valid email address is required to manage your subscription." });
  }

  const secretKey = process.env.REVENUECAT_SECRET_API_KEY || process.env.REVENUECAT_SECRET_KEY;

  try {
    // 1. RevenueCat-managed purchases (web billing/Paddle, Play, App Store).
    if (secretKey) {
      const managementUrl = await revenueCatManagementUrl(email, secretKey);
      if (managementUrl) return res.status(200).json({ url: managementUrl });
    }

    // 2. Stripe Checkout purchases (the app's own /api/create-checkout-session).
    const stripeResult = await stripePortalUrl(email, req);
    if (stripeResult.url) return res.status(200).json({ url: stripeResult.url });
    if (stripeResult.error) return res.status(stripeResult.status).json({ error: stripeResult.error });

    return res.status(404).json({ error: "No subscription was found for this email address." });
  } catch (error) {
    console.error("Error looking up the subscription management URL:", error);
    const message = String(error?.message || "");
    if (error?.type === "StripeAuthenticationError") {
      return res.status(500).json({ error: "Stripe rejected STRIPE_SECRET_KEY as invalid. Paste a current secret key (starts with sk_live_ or sk_test_) into Vercel." });
    }
    if (error?.type === "StripePermissionError") {
      return res.status(500).json({ error: "STRIPE_SECRET_KEY lacks a permission Stripe needs for the billing portal." });
    }
    return res.status(500).json({ error: "Unable to open the billing portal. Please try again." });
  }
};
