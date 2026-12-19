// POST /api/create-portal-session
//
// Returns the subscription management URL for the customer's email, looked up
// from RevenueCat. RevenueCat knows which billing provider holds the active
// subscription (RevenueCat Billing customer portal, Paddle Customer Portal,
// Google Play, App Store) and hands back the right link, where the customer
// can update their card or cancel.
"use strict";

const REVENUECAT_API = "https://api.revenuecat.com/v1";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ error: "A valid email address is required to manage your subscription." });
  }

  const secretKey = process.env.REVENUECAT_SECRET_KEY;
  if (!secretKey) {
    console.error("REVENUECAT_SECRET_KEY is not configured.");
    return res.status(500).json({ error: "Subscription management is not configured yet. Please try again later." });
  }

  try {
    // The app's RevenueCat App User ID is the subscriber's email (lowercased).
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
      return res.status(502).json({ error: "Unable to look up your subscription. Please try again." });
    }

    const data = await response.json();
    const managementUrl = data?.subscriber?.management_url;

    if (!managementUrl) {
      return res.status(404).json({ error: "No active subscription was found for this email address." });
    }

    return res.status(200).json({ url: managementUrl });
  } catch (error) {
    console.error("Error looking up the subscription management URL:", error);
    return res.status(500).json({ error: "Unable to open the billing portal. Please try again." });
  }
};
