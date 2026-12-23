// POST /api/admin-users
//
// Admin-only account management for the road-closure side.
//   { action: "add", email, account_type, company, is_admin, origin }
//     -> invites the email (creates the auth user and sends the Supabase
//        invite email) and creates an approved accounts row.
//   { action: "login-as", email }
//     -> returns a one-time token so the admin can sign in as that user and
//        see the app from their side.
//
// Needs SUPABASE_SERVICE_ROLE_KEY in the Vercel project's environment
// variables (Supabase -> Project Settings -> API -> service_role).
"use strict";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://hbesqtcjkcjmzowhgowe.supabase.co";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function svcJson(path, opts) {
  opts = opts || {};
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: "Bearer " + SERVICE_KEY,
    "Content-Type": "application/json"
  };
  if (opts.prefer) headers.Prefer = opts.prefer;
  const res = await fetch(SUPABASE_URL + path, {
    method: opts.method || "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) {}
  return { ok: res.ok, status: res.status, data, text };
}

function errText(r) {
  return (r.data && (r.data.msg || r.data.message || r.data.error_description || r.data.error)) || r.text || ("HTTP " + r.status);
}

async function findAuthUser(email) {
  for (let page = 1; page <= 10; page++) {
    const r = await svcJson("/auth/v1/admin/users?page=" + page + "&per_page=200");
    if (!r.ok) return null;
    const users = (r.data && r.data.users) || [];
    const hit = users.find((u) => String(u.email || "").toLowerCase() === email);
    if (hit) return hit;
    if (users.length < 200) return null;
  }
  return null;
}

module.exports = async function handler(req, res) {
  try {
    return await handle(req, res);
  } catch (err) {
    return res.status(500).json({ error: "Server error: " + (err && err.message ? err.message : String(err)) });
  }
};

async function handle(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (!SERVICE_KEY) {
    return res.status(500).json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set in Vercel. Add it to the project's environment variables, then redeploy." });
  }

  // 1. The caller must be a signed-in admin.
  const auth = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!auth) return res.status(401).json({ error: "Sign in as an admin first." });
  const meRes = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: ANON_KEY, Authorization: "Bearer " + auth }
  });
  if (!meRes.ok) return res.status(401).json({ error: "Your session has expired. Sign in again." });
  const me = await meRes.json().catch(() => null);
  if (!me || !me.id) return res.status(401).json({ error: "Sign in as an admin first." });
  const callerRes = await svcJson("/rest/v1/accounts?select=is_admin&id=eq." + encodeURIComponent(me.id));
  const caller = Array.isArray(callerRes.data) ? callerRes.data[0] : null;
  if (!caller || !caller.is_admin) return res.status(403).json({ error: "Only an admin can manage users." });

  const body = req.body || {};
  const action = String(body.action || "");
  const email = String(body.email || "").trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) return res.status(400).json({ error: "A valid email address is required." });

  if (action === "add") {
    const accountType = ["contractor", "agency", "office", "supervisor"].indexOf(body.account_type) >= 0 ? body.account_type : "contractor";
    const company = typeof body.company === "string" && body.company.trim() ? body.company.trim().slice(0, 80) : null;
    const makeAdmin = !!body.is_admin;
    const companyLead = !!body.company_lead;
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 8) return res.status(400).json({ error: "Choose a password of at least 8 characters." });

    const existing = await svcJson("/rest/v1/accounts?select=id&email=eq." + encodeURIComponent(email));
    if (existing.ok && Array.isArray(existing.data) && existing.data.length) {
      return res.status(409).json({ error: "That email already has an account." });
    }

    // Create the auth user directly with the password the admin picked. No
    // email is sent, so the person signs in with that password right away
    // (and can change it once signed in).
    let user = await findAuthUser(email);
    const invited = false;
    if (!user) {
      const created = await svcJson("/auth/v1/admin/users", {
        method: "POST",
        body: { email, password, email_confirm: true, user_metadata: { account_type: accountType, company } }
      });
      if (!created.ok) return res.status(created.status === 422 ? 409 : 502).json({ error: "Could not create " + email + ": " + errText(created) });
      user = created.data;
    } else {
      const setPw = await svcJson("/auth/v1/admin/users/" + encodeURIComponent(user.id), {
        method: "PUT",
        body: { password, email_confirm: true }
      });
      if (!setPw.ok) return res.status(502).json({ error: "Could not set the password: " + errText(setPw) });
    }
    if (!user || !user.id) return res.status(502).json({ error: "Could not create the user." });

    // Create the accounts row. The insert trigger resets status and is_admin,
    // so those are set right after.
    const ins = await svcJson("/rest/v1/accounts", {
      method: "POST",
      prefer: "return=representation",
      body: [{ id: user.id, email, account_type: accountType, company, status: "pending" }]
    });
    if (!ins.ok) return res.status(502).json({ error: "Could not create the account: " + errText(ins) });

    const upd = await svcJson("/rest/v1/accounts?id=eq." + encodeURIComponent(user.id), {
      method: "PATCH",
      prefer: "return=representation",
      body: { status: "approved", account_type: accountType, company, is_admin: makeAdmin, company_lead: companyLead, updated_at: new Date().toISOString() }
    });
    if (!upd.ok) return res.status(502).json({ error: "Could not approve the account: " + errText(upd) });

    return res.status(200).json({ ok: true, invited, account: Array.isArray(upd.data) ? upd.data[0] : null });
  }

  if (action === "login-as") {
    let gen = await svcJson("/auth/v1/admin/generate_link", {
      method: "POST",
      body: { type: "magiclink", email }
    });
    if (!gen.ok) {
      // A paying subscriber may not have signed in yet, so they have no login
      // to switch to. Create one from their subscriber record so an admin can
      // still preview the app from their side.
      const existing = await findAuthUser(email);
      if (!existing) {
        const subRes = await svcJson("/rest/v1/subscriber_companies?select=account_type,company&email=eq." + encodeURIComponent(email));
        const sub = Array.isArray(subRes.data) ? subRes.data[0] : null;
        const meta = {};
        if (sub && sub.account_type) meta.account_type = sub.account_type;
        if (sub && sub.company) meta.company = sub.company;
        const created = await svcJson("/auth/v1/admin/users", {
          method: "POST",
          body: { email, email_confirm: true, user_metadata: meta }
        });
        if (!created.ok) return res.status(502).json({ error: "Could not sign in as " + email + ": " + errText(created) });
      }
      gen = await svcJson("/auth/v1/admin/generate_link", {
        method: "POST",
        body: { type: "magiclink", email }
      });
    }
    if (!gen.ok) return res.status(gen.status === 422 ? 404 : 502).json({ error: "Could not sign in as " + email + ": " + errText(gen) });
    const tokenHash = gen.data && (gen.data.hashed_token || (gen.data.properties && gen.data.properties.hashed_token));
    if (!tokenHash) return res.status(502).json({ error: "No sign-in token returned." });
    return res.status(200).json({ ok: true, token_hash: tokenHash, email });
  }

  return res.status(400).json({ error: "Unknown action." });
}
