/* Accounts & approvals
 *
 * Sign in with email and password (Supabase Auth) to request a closure-posting
 * account. First-time users and password resets get a 6-digit code by email,
 * then choose a password:
 *  - contractor: closure company (Track Source, railroad contractors)
 *  - agency: state / county agency (free; .gov / .us emails are approved automatically)
 *  - is_admin: can approve or deny pending accounts
 *
 * Only approved accounts can post or change planned closures. The same rule
 * is enforced in the database (supabase/migrations/20261221_accounts.sql).
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var TABLE = "accounts";
  var OTP_TYPES = ["email", "magiclink", "signup"];
  var PENDING_KEY = "rc_pending_signin";
  var VIEW_KEY = "rc_view_as";

  var sb = null;
  try {
    if (window.supabase && typeof window.supabase.createClient === "function") {
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    }
  } catch (e) {}

  var state = { session: null, account: null, loading: true, needsPassword: false, setupOpen: false };
  var allAccounts = [];
  var SUB_TABLE = "subscriber_companies";
  var SUB_SELECT = "email,company,account_type,group_name,notify_closures,company_lead,sub_status,sub_source,no_email,last_seen";
  var SUBS_CHECKED_KEY = "rc_subs_checked";
  var subList = [];
  var subCompanies = {};
  var subTypes = {};
  var subProfiles = {};
  var subError = "";
  var subSources = null;
  var scanning = false;
  var loadToken = 0;
  var groupFilter = "";
  var listeners = [];
  var pending = null;
  var pwSignInPending = false;
  var viewAsMsg = "";
  var linkError = readLinkError();

  function byId(id) {
    return document.getElementById(id);
  }
  function setMsg(id, text) {
    var el = byId(id);
    if (el) el.textContent = text || "";
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  }
  function readLinkError() {
    try {
      var raw = String(window.location.hash || "").replace(/^#/, "") ||
        String(window.location.search || "").replace(/^\?/, "");
      if (!raw) return null;
      var params = new URLSearchParams(raw);
      var desc = params.get("error_description") || params.get("error");
      if (!desc) return null;
      return String(desc).replace(/\+/g, " ");
    } catch (e) {
      return null;
    }
  }
  function savePending(p) {
    pending = p || null;
    try {
      if (pending) localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
      else localStorage.removeItem(PENDING_KEY);
    } catch (e) {}
  }
  function loadPendingState() {
    try {
      var raw = localStorage.getItem(PENDING_KEY);
      pending = raw ? JSON.parse(raw) : null;
    } catch (e) {
      pending = null;
    }
  }

  function notify() {
    listeners.slice().forEach(function (fn) {
      try { fn(state); } catch (e) {}
    });
    render();
  }

  function rest(path, opts, token) {
    opts = opts || {};
    var h = {
      apikey: SUPABASE_KEY,
      Authorization: "Bearer " + (token || SUPABASE_KEY),
      "Content-Type": "application/json"
    };
    if (opts.prefer) h.Prefer = opts.prefer;
    return fetch(SUPABASE_URL + "/rest/v1/" + path, {
      method: opts.method || "GET",
      headers: h,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) {
          var msg = text || "HTTP " + res.status;
          try {
            var j = JSON.parse(text);
            if (j && j.message) msg = j.message;
          } catch (e) {}
          throw new Error(msg);
        }
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    });
  }

  function token() {
    if (!sb) return Promise.resolve(null);
    return sb.auth.getSession().then(function (res) {
      var s = res && res.data ? res.data.session : null;
      return s && s.access_token ? s.access_token : null;
    }).catch(function () { return null; });
  }

  function apiPost(payload, bearer) {
    return apiPostTo("/api/admin-users", payload, bearer);
  }

  function apiPostTo(path, payload, bearer) {
    return token().then(function (t) {
      return fetch(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + (bearer || t || "")
        },
        body: JSON.stringify(payload)
      }).then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) {}
          if (!res.ok) throw new Error((data && data.error) || ("HTTP " + res.status));
          return data || {};
        });
      });
    });
  }

  function canPost() {
    var a = state.account;
    if (!state.session || !a) return false;
    if (a.account_type === "office") return false;
    return !!a.is_admin || a.status === "approved";
  }

  function createAccount(session, access) {
    var user = session.user || {};
    var meta = user.user_metadata || {};
    var email = String(user.email || "").toLowerCase();
    var type = ["contractor", "agency", "office", "supervisor"].indexOf(meta.account_type) >= 0 ? meta.account_type : "contractor";
    var company = meta.company || (pending && pending.company) || null;
    var row = {
      id: user.id,
      email: email,
      account_type: type,
      company: company,
      status: "pending"
    };
    return rest(TABLE + "?select=*", { method: "POST", body: [row], prefer: "return=representation" }, access)
      .then(function (rows) {
        return rows && rows[0] ? rows[0] : row;
      })
      .catch(function (err) {
        return rest(TABLE + "?select=*&id=eq." + encodeURIComponent(user.id), {}, access).then(function (rows) {
          if (rows && rows[0]) return rows[0];
          throw err;
        });
      });
  }

  function loadAccount() {
    if (!sb) {
      state.loading = false;
      notify();
      return Promise.resolve();
    }
    return sb.auth.getSession().then(function (res) {
      var session = res && res.data ? res.data.session : null;
      state.session = session || null;
      if (!session || !session.user) {
        state.account = null;
        state.needsPassword = false;
        state.loading = false;
        notify();
        return null;
      }
      var uid = session.user.id;
      var access = session.access_token;
      return rest(TABLE + "?select=*&id=eq." + encodeURIComponent(uid), {}, access)
        .then(function (rows) {
          if (rows && rows[0]) return rows[0];
          return createAccount(session, access);
        })
        .then(function (acct) {
          state.account = acct || null;
          state.loading = false;
          notify();
        });
    }).catch(function () {
      state.loading = false;
      state.account = null;
      notify();
    });
  }

  function sendCode(email, type, company) {
    if (!sb) return Promise.reject(new Error("Accounts are unavailable right now."));
    savePending({ email: email, type: type, company: company || null });
    return sb.auth.signInWithOtp({
      email: email,
      options: {
        emailRedirectTo: window.location.origin + window.location.pathname,
        data: { account_type: type, company: company || null }
      }
    }).then(function (res) {
      if (res.error) throw res.error;
      return true;
    });
  }

  function verifyCode(email, code) {
    if (!sb) return Promise.reject(new Error("Accounts are unavailable right now."));
    var clean = String(code || "").replace(/[^0-9A-Za-z]/g, "");
    if (clean.length < 6) return Promise.reject(new Error("Enter the code from your email."));
    function attempt(i) {
      return sb.auth.verifyOtp({ email: email, token: clean, type: OTP_TYPES[i] }).then(function (res) {
        if (res.error && i < OTP_TYPES.length - 1) return attempt(i + 1);
        if (res.error) throw res.error;
        return res.data;
      });
    }
    return attempt(0).then(function () {
      savePending(null);
      return true;
    });
  }

  function signIn(email, password) {
    if (!sb) return Promise.reject(new Error("Accounts are unavailable right now."));
    pwSignInPending = true;
    return sb.auth.signInWithPassword({ email: email, password: password }).then(function (res) {
      pwSignInPending = false;
      if (res.error) throw res.error;
      var signedEmail = String((res.data && res.data.user && res.data.user.email) || email || "").toLowerCase();
      var backup = viewAsSaved();
      if (backup && String(backup.email || "").toLowerCase() === signedEmail) clearViewAs();
      showViewAsMsg("");
      state.needsPassword = false;
      state.setupOpen = false;
      return loadAccount();
    });
  }

  function setPassword(password) {
    if (!sb) return Promise.reject(new Error("Accounts are unavailable right now."));
    return sb.auth.updateUser({ password: password }).then(function (res) {
      if (res.error) throw res.error;
      return sb.auth.updateUser({ data: { pw_set: true } }).catch(function () {});
    }).then(function () {
      state.needsPassword = false;
      state.setupOpen = false;
      return loadAccount();
    });
  }

  function clearLocalAuth() {
    try {
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf("sb-") === 0 && k.indexOf("-auth-token") >= 0) localStorage.removeItem(k);
      }
    } catch (e) {}
  }

  function signOut() {
    if (!sb) { window.location.reload(); return Promise.resolve(); }
    var done = function () {
      clearViewAs();
      clearLocalAuth();
      savePending(null);
      state.session = null;
      state.account = null;
      state.needsPassword = false;
      state.setupOpen = false;
      notify();
      window.location.reload();
    };
    return sb.auth.signOut().then(done, done);
  }

  // ── Admin: pending approvals ──
  function makeBtn(label, fn) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "rbc-btn-small";
    b.textContent = label;
    b.addEventListener("click", fn);
    return b;
  }

  function typeLabel(t) {
    return t === "agency" ? "State / county agency" : t === "office" ? "Railroad office" : t === "supervisor" ? "Railroad supervisor" : "Closure company";
  }

  function pendingRow(a) {
    var row = document.createElement("div");
    row.className = "rbc-row";
    var info = document.createElement("div");
    info.className = "rbc-row-info";
    var title = document.createElement("div");
    title.className = "rbc-row-title";
    title.textContent = a.email;
    var meta = document.createElement("div");
    meta.className = "rbc-row-meta";
    meta.textContent = typeLabel(a.account_type) +
      (a.company ? " · " + a.company : "") + " · " + fmtDate(a.created_at);
    info.appendChild(title);
    info.appendChild(meta);
    row.appendChild(info);
    var actions = document.createElement("div");
    actions.className = "rpc-row-actions";
    actions.appendChild(makeBtn("Approve", function () { approve(a.id); }));
    actions.appendChild(makeBtn("Deny", function () { deny(a.id); }));
    row.appendChild(actions);
    return row;
  }

  function approve(id) {
    token().then(function (t) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(id), {
        method: "PATCH",
        body: { status: "approved", updated_at: new Date().toISOString() },
        prefer: "return=representation"
      }, t);
    }).then(loadPending).catch(function (err) {
      setMsg("accAdminMsg", "Could not approve: " + err.message);
    });
  }

  function deny(id) {
    token().then(function (t) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(id), { method: "DELETE" }, t);
    }).then(loadPending).catch(function (err) {
      setMsg("accAdminMsg", "Could not deny: " + err.message);
    });
  }

  function loadPending() {
    var box = byId("accPending");
    if (!box) return Promise.resolve();
    if (!state.account || !state.account.is_admin) return Promise.resolve();
    return token().then(function (t) {
      return rest(TABLE + "?select=*&status=eq.pending&order=created_at.asc", {}, t);
    }).then(function (rows) {
      box.innerHTML = "";
      if (!rows || !rows.length) {
        var p = document.createElement("p");
        p.className = "rbc-empty";
        p.textContent = "No pending requests.";
        box.appendChild(p);
        return;
      }
      rows.forEach(function (a) { box.appendChild(pendingRow(a)); });
    }).catch(function (err) {
      box.innerHTML = "";
      var p = document.createElement("p");
      p.className = "rbc-empty";
      p.textContent = "Could not load pending accounts: " + err.message;
      box.appendChild(p);
    });
  }

  // ── Admin: add a user, view the app as another account ──
  function setCompanyLead(a, value) {
    return token().then(function (t) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(a.id), {
        method: "PATCH", prefer: "return=representation",
        body: { company_lead: !!value, updated_at: new Date().toISOString() }
      }, t);
    }).then(function () { loadAccounts(); }).catch(function (err) {
      setMsg("accListMsg", "Could not update: " + (err && err.message ? err.message : String(err)));
    });
  }

  function setNotifyClosures(a, value) {
    return token().then(function (t) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(a.id), {
        method: "PATCH", prefer: "return=representation",
        body: { notify_closures: !!value, updated_at: new Date().toISOString() }
      }, t);
    }).then(function () { loadAccounts(); }).catch(function (err) {
      setMsg("accListMsg", "Could not update: " + (err && err.message ? err.message : String(err)));
    });
  }

  function accountRow(a) {
    var row = document.createElement("div");
    row.className = "acc-row";
    var info = document.createElement("div");
    info.className = "rbc-row-info";
    var title = document.createElement("div");
    title.className = "rbc-row-title";
    title.textContent = a.email + (a.is_admin ? " (admin)" : "");
    var meta = document.createElement("div");
    meta.className = "rbc-row-meta";
    var bits = [];
    if (!a.is_admin) bits.push(typeLabel(a.account_type));
    if (a.company) bits.push(a.company);
    if (subscribedStatus(a.email)) bits.push("subscribed");
    if (a.company_lead) bits.push("company lead");
    bits.push(a.status || "pending");
    if (a.created_at) bits.push(fmtDate(a.created_at));
    meta.textContent = bits.join(" · ");
    info.appendChild(title);
    info.appendChild(meta);
    row.appendChild(info);
    var controls = document.createElement("div");
    controls.className = "acc-row-actions";
    var companyInput = document.createElement("input");
    companyInput.type = "text";
    companyInput.className = "acc-group-input";
    companyInput.setAttribute("list", "accCompanyNames");
    companyInput.setAttribute("aria-label", "Company for " + a.email);
    companyInput.placeholder = "Company";
    companyInput.maxLength = 80;
    companyInput.value = a.company || "";
    companyInput.addEventListener("change", function () {
      var v = companyInput.value.trim();
      if (v === (a.company || "")) return;
      setCompany(a, v);
    });
    controls.appendChild(companyInput);
    controls.appendChild(positionSelect(a.account_type || "", a.email, function (v) {
      setAccountType(a, v);
    }));
    var groupInput = document.createElement("input");
    groupInput.type = "text";
    groupInput.className = "acc-group-input";
    groupInput.setAttribute("list", "accGroupNames");
    groupInput.setAttribute("aria-label", "Group for " + a.email);
    groupInput.placeholder = "Group";
    groupInput.maxLength = 60;
    groupInput.value = a.group_name || "";
    groupInput.addEventListener("change", function () {
      var v = groupInput.value.trim();
      if (v === (a.group_name || "")) return;
      setGroup(a, v);
    });
    controls.appendChild(groupInput);
    controls.appendChild(makeBtn(a.company_lead ? "Remove company lead" : "Make company lead", function () { setCompanyLead(a, !a.company_lead); }));
    controls.appendChild(makeBtn(a.notify_closures ? "Notifications: ON" : "Notify on closures", function () { setNotifyClosures(a, !a.notify_closures); }));
    controls.appendChild(makeBtn("View as", function () { loginAs(a.email); }));
    row.appendChild(controls);
    return row;
  }


  function setCompany(a, value) {
    var c = String(value || "").trim().slice(0, 80) || null;
    return token().then(function (t) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(a.id), {
        method: "PATCH", prefer: "return=representation",
        body: { company: c, updated_at: new Date().toISOString() }
      }, t);
    }).then(function () {
      a.company = c || "";
      fillCompanyControls();
      renderAccounts();
      setMsg("accListMsg", c ? a.email + " is now at " + c + "." : a.email + " no longer has a company.");
    }).catch(function (err) {
      setMsg("accListMsg", "Could not set company: " + (err && err.message ? err.message : String(err)));
    });
  }

  function updateSubscriber(email, patch, msg) {
    return token().then(function (t) {
      var body = { email: email, updated_at: new Date().toISOString() };
      Object.keys(patch).forEach(function (k) { body[k] = patch[k]; });
      return rest(SUB_TABLE, {
        method: "POST", prefer: "resolution=merge-duplicates,return=representation",
        body: body
      }, t);
    }).then(function () {
      if (!subProfiles[email]) subProfiles[email] = { email: email };
      Object.keys(patch).forEach(function (k) { subProfiles[email][k] = patch[k]; });
      fillGroupControls(peopleForGroups());
      fillCompanyControls();
      renderAccounts();
      setMsg("accListMsg", msg);
    }).catch(function (err) {
      setMsg("accListMsg", "Could not update: " + (err && err.message ? err.message : String(err)));
    });
  }

  function setSubscriberCompany(email, value) {
    var c = String(value || "").trim().slice(0, 80) || null;
    subCompanies[email] = c || "";
    return updateSubscriber(email, { company: c }, c ? email + " is now at " + c + "." : email + " no longer has a company.");
  }

  function subSummary() {
    if (subError) return "Subscriber list could not load: " + subError;
    var parts = [];
    parts.push(allAccounts.length + (allAccounts.length === 1 ? " account" : " accounts"));
    parts.push(subList.length + (subList.length === 1 ? " subscriber" : " subscribers"));
    if (subSources) {
      var s = subSources.stripe || {};
      if (s.error) parts.push("Stripe: " + s.error);
      var r = subSources.revenuecat || {};
      if (!r.configured) parts.push("RevenueCat list not set up");
      else if (r.error) parts.push("RevenueCat error: " + r.error);
      else {
        var rcCount = subList.filter(function (x) { return x && x.source === "revenuecat"; }).length;
        parts.push("RevenueCat scanned " + (r.scanned || 0) + (r.scanned === 1 ? " customer" : " customers") + ", " + rcCount + " subscribed" + (r.no_email ? " (" + r.no_email + " no email)" : ""));
      }
    } else {
      var last = "";
      Object.keys(subProfiles).forEach(function (k) {
        if (subProfiles[k] && subProfiles[k].last_seen && subProfiles[k].last_seen > last) last = subProfiles[k].last_seen;
      });
      if (last) parts.push("last checked " + fmtDate(last));
    }
    return parts.join(" \u00b7 ");
  }

  function fillCompanyControls() {
    var names = {};
    allAccounts.forEach(function (a) { if (a.company) names[a.company] = true; });
    Object.keys(subCompanies).forEach(function (e) { if (subCompanies[e]) names[subCompanies[e]] = true; });
    var dl = byId("accCompanyNames");
    if (!dl) return;
    dl.innerHTML = "";
    Object.keys(names).sort().forEach(function (c) {
      var o = document.createElement("option");
      o.value = c;
      dl.appendChild(o);
    });
  }

  var POSITIONS = [
    ["contractor", "Closure company (can post closures)"],
    ["agency", "State / county agency"],
    ["office", "Railroad office (views closures by subdivision)"],
    ["supervisor", "Railroad supervisor (can post closures)"]
  ];

  function positionSelect(current, who, onChange) {
    var sel = document.createElement("select");
    sel.className = "acc-group-input";
    sel.setAttribute("aria-label", "Position for " + who);
    if (!current) {
      var blank = document.createElement("option");
      blank.value = "";
      blank.textContent = "Position";
      sel.appendChild(blank);
    }
    POSITIONS.forEach(function (p) {
      var o = document.createElement("option");
      o.value = p[0];
      o.textContent = p[1];
      sel.appendChild(o);
    });
    sel.value = current || "";
    sel.addEventListener("change", function () { onChange(sel.value); });
    return sel;
  }

  function subscriberRow(s) {
    var email = String(s.email || "").toLowerCase();
    var row = document.createElement("div");
    row.className = "acc-row";
    var info = document.createElement("div");
    info.className = "rbc-row-info";
    var title = document.createElement("div");
    title.className = "rbc-row-title";
    title.textContent = s.no_email ? "RevenueCat customer " + email : email;
    var meta = document.createElement("div");
    meta.className = "rbc-row-meta";
    var prof = subProfiles[email] || {};
    var metaBits = ["subscribed (" + (s.status || "active") + ")", s.no_email ? "no email on file" : "no account yet"];
    if (subTypes[email]) metaBits.push(typeLabel(subTypes[email]));
    if (prof.group_name) metaBits.push(prof.group_name);
    if (prof.company_lead) metaBits.push("company lead");
    if (prof.notify_closures) metaBits.push("notifications on");
    meta.textContent = metaBits.join(" \u00b7 ");
    info.appendChild(title);
    info.appendChild(meta);
    row.appendChild(info);
    var controls = document.createElement("div");
    controls.className = "acc-row-actions";
    var companyInput = document.createElement("input");
    companyInput.type = "text";
    companyInput.className = "acc-group-input";
    companyInput.setAttribute("list", "accCompanyNames");
    companyInput.setAttribute("aria-label", "Company for " + (s.no_email ? "RevenueCat customer " + email : email));
    companyInput.placeholder = "Company";
    companyInput.maxLength = 80;
    companyInput.value = subCompanies[email] || "";
    companyInput.addEventListener("change", function () {
      var v = companyInput.value.trim();
      if (v === (subCompanies[email] || "")) return;
      setSubscriberCompany(email, v);
    });
    controls.appendChild(companyInput);
    controls.appendChild(positionSelect(subTypes[email] || "", s.no_email ? "RevenueCat customer " + email : email, function (v) {
      setSubscriberPosition(email, v);
    }));
    var groupInput = document.createElement("input");
    groupInput.type = "text";
    groupInput.className = "acc-group-input";
    groupInput.setAttribute("list", "accGroupNames");
    groupInput.setAttribute("aria-label", "Group for " + email);
    groupInput.placeholder = "Group";
    groupInput.maxLength = 60;
    groupInput.value = prof.group_name || "";
    groupInput.addEventListener("change", function () {
      var v = groupInput.value.trim();
      if (v === (prof.group_name || "")) return;
      setSubscriberGroup(email, v);
    });
    controls.appendChild(groupInput);
    controls.appendChild(makeBtn(prof.company_lead ? "Remove company lead" : "Make company lead", function () { setSubscriberLead(email, !prof.company_lead); }));
    controls.appendChild(makeBtn(prof.notify_closures ? "Notifications: ON" : "Notify on closures", function () { setSubscriberNotify(email, !prof.notify_closures); }));
    if (!s.no_email && email.indexOf("@") > 0) {
      controls.appendChild(makeBtn("View as", function () { loginAs(email); }));
    }
    row.appendChild(controls);
    return row;
  }

  function setSubscriberPosition(email, value) {
    var t = POSITIONS.some(function (p) { return p[0] === value; }) ? value : null;
    if (t) subTypes[email] = t; else delete subTypes[email];
    return updateSubscriber(email, { account_type: t }, t ? email + " is now: " + typeLabel(t) + "." : email + " has no position set.");
  }

  function setSubscriberGroup(email, value) {
    var g = String(value || "").trim().slice(0, 60) || null;
    return updateSubscriber(email, { group_name: g }, g ? email + " is now in " + g + "." : email + " is no longer in a group.");
  }

  function setSubscriberNotify(email, value) {
    return updateSubscriber(email, { notify_closures: !!value }, value
      ? email + " will be notified when closures are posted."
      : email + " will not be notified.");
  }

  function setSubscriberLead(email, value) {
    return updateSubscriber(email, { company_lead: !!value }, value
      ? email + " is now a company lead."
      : email + " is no longer a company lead.");
  }

  function setAccountType(a, value) {
    var t = POSITIONS.some(function (p) { return p[0] === value; }) ? value : "contractor";
    return token().then(function (tok) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(a.id), {
        method: "PATCH", prefer: "return=representation",
        body: { account_type: t, updated_at: new Date().toISOString() }
      }, tok);
    }).then(function () {
      a.account_type = t;
      renderAccounts();
      setMsg("accListMsg", a.email + " is now: " + typeLabel(t) + ".");
    }).catch(function (err) {
      setMsg("accListMsg", "Could not set position: " + (err && err.message ? err.message : String(err)));
    });
  }

  function setGroup(a, value) {
    var g = String(value || "").trim().slice(0, 60) || null;
    return token().then(function (t) {
      return rest(TABLE + "?id=eq." + encodeURIComponent(a.id), {
        method: "PATCH", prefer: "return=representation",
        body: { group_name: g, updated_at: new Date().toISOString() }
      }, t);
    }).then(function () {
      a.group_name = g;
      fillGroupControls(peopleForGroups());
      renderAccounts();
      setMsg("accListMsg", g ? a.email + " is now in " + g + "." : a.email + " is no longer in a group.");
    }).catch(function (err) {
      setMsg("accListMsg", "Could not set group: " + (err && err.message ? err.message : String(err)));
    });
  }

  function fillGroupControls(rows) {
    var names = {};
    rows.forEach(function (a) { if (a.group_name) names[a.group_name] = true; });
    var list = Object.keys(names).sort();
    var dl = byId("accGroupNames");
    if (dl) {
      dl.innerHTML = "";
      list.forEach(function (g) {
        var o = document.createElement("option");
        o.value = g;
        dl.appendChild(o);
      });
    }
    var sel = byId("accGroupFilter");
    if (!sel) return;
    var keep = groupFilter;
    sel.innerHTML = "";
    var all = document.createElement("option");
    all.value = "";
    all.textContent = "All groups (" + rows.length + ")";
    sel.appendChild(all);
    list.forEach(function (g) {
      var o = document.createElement("option");
      o.value = g;
      o.textContent = g + " (" + rows.filter(function (a) { return a.group_name === g; }).length + ")";
      sel.appendChild(o);
    });
    var un = document.createElement("option");
    un.value = "__none";
    un.textContent = "No group (" + rows.filter(function (a) { return !a.group_name; }).length + ")";
    sel.appendChild(un);
    sel.value = (keep === "__none" || list.indexOf(keep) >= 0) ? keep : "";
    groupFilter = sel.value;
  }

  function subscribedStatus(email) {
    var e = String(email || "").toLowerCase();
    for (var i = 0; i < subList.length; i++) {
      if (String(subList[i].email || "").toLowerCase() === e) return subList[i].status || "active";
    }
    return "";
  }

  function renderAccounts() {
    var box = byId("accList");
    if (!box) return;
    box.innerHTML = "";
    var rows = allAccounts.filter(function (a) {
      if (!groupFilter) return true;
      if (groupFilter === "__none") return !a.group_name;
      return a.group_name === groupFilter;
    });
    var have = {};
    allAccounts.forEach(function (a) { if (a.email) have[String(a.email).toLowerCase()] = true; });
    var extras = subList.filter(function (s) {
      if (!s || !s.email) return false;
      var k = String(s.email).toLowerCase();
      if (have[k]) return false;
      if (!groupFilter) return true;
      var prof = subProfiles[k] || {};
      if (groupFilter === "__none") return !prof.group_name;
      return prof.group_name === groupFilter;
    });
    if (!rows.length && !extras.length) {
      var p = document.createElement("p");
      p.className = "rbc-empty";
      p.textContent = groupFilter ? "No accounts in this group." : "No accounts or subscribers yet.";
      box.appendChild(p);
      return;
    }
    rows.forEach(function (x) { box.appendChild(accountRow(x)); });
    extras.forEach(function (s) { box.appendChild(subscriberRow(s)); });
  }

  function subsCheckedBefore() {
    try { return !!localStorage.getItem(SUBS_CHECKED_KEY); } catch (e) { return false; }
  }

  function setScanBtn(busy) {
    var b = byId("accSubRefresh");
    if (!b) return;
    b.disabled = !!busy;
    b.textContent = busy ? "Checking subscribers…" : "Refresh subscribers";
  }

  function applySubRows(rows) {
    subCompanies = {};
    subTypes = {};
    subProfiles = {};
    subList = [];
    var scanned = false;
    (rows || []).forEach(function (r) {
      if (!r || !r.email) return;
      var k = String(r.email).toLowerCase();
      subProfiles[k] = r;
      if (r.company) subCompanies[k] = r.company;
      if (r.account_type) subTypes[k] = r.account_type;
      if (r.sub_status) scanned = true;
      if (r.sub_status || r.company || r.account_type || r.group_name || r.notify_closures || r.company_lead) {
        subList.push({ email: k, status: r.sub_status || "active", source: r.sub_source || "", no_email: !!r.no_email });
      }
    });
    subList.sort(function (a, b) { return String(a.email).localeCompare(String(b.email)); });
    return scanned;
  }

  function peopleForGroups() {
    var have = {};
    allAccounts.forEach(function (a) { if (a.email) have[String(a.email).toLowerCase()] = true; });
    var out = allAccounts.slice();
    subList.forEach(function (s) {
      var k = String(s.email || "").toLowerCase();
      if (!k || have[k]) return;
      out.push({ group_name: (subProfiles[k] || {}).group_name || null });
    });
    return out;
  }

  function loadSubRows() {
    return token().then(function (t) {
      return rest(SUB_TABLE + "?select=" + SUB_SELECT, {}, t).catch(function () { return []; });
    });
  }

  function loadAccounts() {
    var box = byId("accList");
    if (!box) return Promise.resolve();
    if (!state.account || !state.account.is_admin) return Promise.resolve();
    var myRun = ++loadToken;
    subError = "";
    return token().then(function (t) {
      return Promise.all([
        rest(TABLE + "?select=*&order=created_at.desc", {}, t),
        scanning ? Promise.resolve(null) : rest(SUB_TABLE + "?select=" + SUB_SELECT, {}, t).catch(function () { return []; })
      ]).then(function (out) {
        if (myRun !== loadToken) return;
        allAccounts = Array.isArray(out[0]) ? out[0] : [];
        var scanned = null;
        if (out[1] !== null) {
          subSources = null;
          scanned = applySubRows(Array.isArray(out[1]) ? out[1] : []);
        }
        fillGroupControls(peopleForGroups());
        fillCompanyControls();
        renderAccounts();
        setMsg("accSubSummary", scanning ? "Checking subscribers…" : subSummary());
        // The subscriber list is saved after the first scan, so it loads from
        // Supabase instantly. "Refresh subscribers" checks billing again.
        if (scanned === false && !subsCheckedBefore()) return scanSubscribers();
      });
    }).catch(function (err) {
      box.innerHTML = "";
      var p = document.createElement("p");
      p.className = "rbc-empty";
      p.textContent = "Could not load accounts: " + err.message;
      box.appendChild(p);
    });
  }

  function scanSubscribers() {
    if (scanning) return Promise.resolve();
    scanning = true;
    setScanBtn(true);
    subError = "";
    subSources = null;
    setMsg("accSubSummary", "Checking subscribers…");
    return token().then(function (t) {
      var scannedTotal = 0;
      var noEmailTotal = 0;
      var seenSubs = {};
      var step = function (cursor) {
        return apiPostTo("/api/admin-subscribers", cursor ? { cursor: cursor } : {}, t).then(function (data) {
          if (data && Array.isArray(data.subscribers)) {
            data.subscribers.forEach(function (s) {
              if (!s || !s.email) return;
              var key = String(s.email).toLowerCase();
              if (seenSubs[key]) return;
              seenSubs[key] = true;
              var dupe = false;
              for (var di = 0; di < subList.length; di++) {
                if (String(subList[di].email || "").toLowerCase() === key) { dupe = true; break; }
              }
              if (!dupe) subList.push(s);
              if (!subProfiles[key]) subProfiles[key] = { email: key };
            });
          }
          if (data && data.sources) {
            subSources = data.sources;
            subSources.revenuecat = subSources.revenuecat || {};
            scannedTotal += subSources.revenuecat.scanned || 0;
            noEmailTotal += subSources.revenuecat.no_email || 0;
            subSources.revenuecat.scanned = scannedTotal;
            subSources.revenuecat.no_email = noEmailTotal;
          }
          subList.sort(function (a, b) { return String(a.email).localeCompare(String(b.email)); });
          fillGroupControls(peopleForGroups());
          fillCompanyControls();
          renderAccounts();
          setMsg("accSubSummary", subSummary());
          var next = data && data.next_cursor ? data.next_cursor : "";
          if (next) return step(next);
        });
      };
      return step("").then(function () {
        try { localStorage.setItem(SUBS_CHECKED_KEY, String(Date.now())); } catch (e) {}
        return loadSubRows().then(function (rows) {
          if (Array.isArray(rows) && rows.length) applySubRows(rows);
        });
      });
    }).catch(function (err) {
      subError = err && err.message ? err.message : String(err);
    }).then(function () {
      scanning = false;
      setScanBtn(false);
      fillGroupControls(peopleForGroups());
      fillCompanyControls();
      renderAccounts();
      setMsg("accSubSummary", subSummary());
    });
  }

  function addUser(email, type, company, makeAdmin, password, companyLead) {
    return apiPost({
      action: "add",
      email: email,
      password: password,
      account_type: type,
      company: company,
      is_admin: !!makeAdmin,
      company_lead: !!companyLead,
      origin: window.location.origin
    }).then(function (res) {
      loadPending();
      loadAccounts();
      return res;
    });
  }

  function clearViewAs() {
    try { sessionStorage.removeItem(VIEW_KEY); } catch (e) {}
    try { localStorage.removeItem(VIEW_KEY); } catch (e) {}
  }

  function viewAsSaved() {
    try {
      var s = localStorage.getItem(VIEW_KEY) || sessionStorage.getItem(VIEW_KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  }

  function showViewAsMsg(text) {
    viewAsMsg = text || "";
    renderViewAsBar();
  }

  function renderViewAsBar() {
    var bar = byId("accViewAsBar");
    var who = byId("accViewAsWho");
    var emailEl = byId("accViewAsEmail");
    var msgEl = byId("accViewAsMsg");
    var backBtn = byId("accViewAsBack");
    var outBtn = byId("accViewAsSignOut");
    if (!bar) return;
    var saved = viewAsSaved();
    var current = state.session && state.session.user ? String(state.session.user.email || "").toLowerCase() : "";
    var signed = !!current;
    var showing = !!(saved && saved.email && current && current !== String(saved.email).toLowerCase());
    bar.hidden = !(showing || (viewAsMsg && signed));
    if (who) who.hidden = !showing;
    if (emailEl) emailEl.textContent = showing ? current : "";
    if (msgEl) msgEl.textContent = viewAsMsg;
    if (backBtn) backBtn.hidden = !showing;
    if (outBtn) outBtn.hidden = !signed;
  }

  function loginAs(email) {
    var own = null;
    var existing = viewAsSaved();
    return sb.auth.getSession().then(function (res) {
      var s = res && res.data ? res.data.session : null;
      if (!s) throw new Error("Sign in as an admin first.");
      // Keep the original admin session as the way back. Never overwrite it
      // with a session that is already a view-as session.
      own = existing && existing.session ? existing.session : s;
      return apiPost({ action: "login-as", email: email }, s.access_token);
    }).then(function (data) {
      if (!data.token_hash) throw new Error("No sign-in token returned.");
      var savedView = JSON.stringify({ session: own, email: (own.user && own.user.email) || "" });
      try { localStorage.setItem(VIEW_KEY, savedView); } catch (e) {
        try { sessionStorage.setItem(VIEW_KEY, savedView); } catch (e2) {}
      }
      return sb.auth.verifyOtp({ token_hash: data.token_hash, type: "magiclink" });
    }).then(function (res) {
      if (res.error) throw res.error;
      showViewAsMsg("");
      setMsg("accListMsg", "Now viewing the app as " + email + ".");
      close();
      renderViewAsBar();
    }).catch(function (err) {
      if (!existing) clearViewAs();
      setMsg("accListMsg", "Could not view as " + email + ": " + (err && err.message ? err.message : String(err)));
    });
  }

  function switchBack() {
    var saved = viewAsSaved();
    if (!saved || !saved.session) {
      showViewAsMsg("Your saved admin sign-in is gone. Tap Sign out, then sign in with your own email.");
      return Promise.resolve();
    }
    var refreshToken = saved.session.refresh_token;
    clearViewAs();
    showViewAsMsg("");
    var attempt = sb.auth.setSession(saved.session).then(function (res) {
      if (res && res.error) throw res.error;
      if (res && res.data && res.data.session) return res.data.session;
      throw new Error("Session expired");
    });
    if (refreshToken) {
      attempt = attempt.catch(function () {
        // The saved access token may be hours old: refresh it with the saved
        // refresh token instead of giving up.
        return sb.auth.refreshSession({ refresh_token: refreshToken }).then(function (res) {
          if (res && res.error) throw res.error;
          if (res && res.data && res.data.session) return res.data.session;
          throw new Error("Session expired");
        });
      });
    }
    return attempt.then(function () {
      renderViewAsBar();
      return loadAccount();
    }).catch(function () {
      showViewAsMsg("Your saved admin sign-in has expired. Tap Sign out, then sign in with your own email and password.");
    });
  }

  // ── Rendering ──
  function renderSignedOut() {
    var codeForm = byId("accCodeForm");
    if (!codeForm) return;
    var signInForm = byId("accForm");
    var setupForm = byId("accSetupForm");
    var setupToggle = byId("accSetupToggle");
    var setPwForm = byId("accSetPwForm");
    var hasPending = !!(pending && pending.email);
    var needsPw = !!state.needsPassword;

    if (setPwForm) setPwForm.hidden = !needsPw;
    if (signInForm) signInForm.hidden = needsPw || hasPending || !!state.setupOpen;
    if (setupForm) setupForm.hidden = needsPw || hasPending || !state.setupOpen;
    if (setupToggle) setupToggle.hidden = needsPw || hasPending || !!state.setupOpen;
    codeForm.hidden = needsPw || !hasPending;

    if (hasPending) {
      var codeEmail = byId("accCodeEmail");
      if (codeEmail) codeEmail.textContent = pending.email;
    }
    if (needsPw) {
      var pwEmail = byId("accSetPwEmail");
      var cur = state.session && state.session.user ? state.session.user.email : "";
      if (pwEmail) pwEmail.textContent = cur || "";
    }
  }

  function render() {
    var signedOut = byId("accSignedOut");
    var signedIn = byId("accSignedIn");
    var admin = byId("accAdmin");
    var btn = byId("accountBtn");
    var bar = byId("accountBarStatus");
    if (!signedOut || !signedIn) return;

    var acct = state.account;
    var signed = !!(state.session && state.session.user);

    if (!signed || state.needsPassword) {
      signedOut.hidden = false;
      signedIn.hidden = true;
      if (admin) admin.hidden = true;
      if (btn) btn.textContent = "Account";
      if (bar) bar.textContent = "";
      renderSignedOut();
      renderViewAsBar();
      if (!state.needsPassword && linkError) {
        setMsg("accMsg", "That sign-in link didn't work (" + linkError + "). Use the password option below to get a new code.");
      }
      return;
    }

    signedOut.hidden = true;
    signedIn.hidden = false;
    var statusEl = byId("accStatus");
    var email = (acct && acct.email) || (state.session.user && state.session.user.email) || "";
    var typeText = acct ? (acct.is_admin ? "admin" : typeLabel(acct.account_type)) : "";
    var statusText = "";
    if (!acct) {
      statusText = "Signed in as " + email + ". Loading your account\u2026";
    } else if (acct.status === "approved" || acct.is_admin) {
      statusText = "Signed in as " + email + ". Approved (" + typeText + ") \u2014 " +
        (acct.account_type === "office" ? "you can view closures by subdivision." : "you can post closures.");
    } else if (acct.status === "suspended") {
      statusText = "Signed in as " + email + ". This account is suspended.";
    } else {
      statusText = "Signed in as " + email + ". Your account (" + typeText + ") is waiting for approval \u2014 posting unlocks once an admin approves it.";
    }
    if (statusEl) statusEl.textContent = statusText;
    if (window.RCPush && window.RCPush.refresh) window.RCPush.refresh();

    if (btn) {
      btn.textContent = acct && (acct.status === "approved" || acct.is_admin)
        ? "Account \u2713"
        : (acct && acct.status === "suspended" ? "Account (suspended)" : "Account (pending)");
    }
    if (bar) bar.textContent = email;

    if (admin) {
      admin.hidden = !(acct && acct.is_admin);
      if (acct && acct.is_admin) { loadPending(); loadAccounts(); }
    }
    renderViewAsBar();
  }

  function open() {
    var m = byId("accModal");
    if (m) m.style.display = "flex";
    render();
  }
  function close() {
    var m = byId("accModal");
    if (m) m.style.display = "none";
  }

  // ── Wiring ──
  function wire() {
    var btn = byId("accountBtn");
    if (btn) btn.addEventListener("click", open);
    var closeBtn = byId("accClose");
    if (closeBtn) closeBtn.addEventListener("click", close);
    var subRefreshBtn = byId("accSubRefresh");
    if (subRefreshBtn) subRefreshBtn.addEventListener("click", function () { scanSubscribers(); });
    var modal = byId("accModal");
    if (modal) modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !modal || modal.style.display === "none") return;
      close();
    });

    var form = byId("accForm");
    if (form) form.addEventListener("submit", function (e) {
      e.preventDefault();
      var emailEl = byId("accEmail");
      var pwEl = byId("accPassword");
      var email = emailEl ? emailEl.value.trim() : "";
      var password = pwEl ? pwEl.value : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setMsg("accMsg", "Enter a valid email address.");
        return;
      }
      if (!password) {
        setMsg("accMsg", "Enter your password. First time here? Use the link below to set one.");
        return;
      }
      setMsg("accMsg", "Signing in…");
      signIn(email, password).then(function () {
        setMsg("accMsg", "");
        if (pwEl) pwEl.value = "";
      }).catch(function (err) {
        setMsg("accMsg", "Could not sign in: " + (err && err.message ? err.message : String(err)) + ". If this is your first time, use the link below to set a password.");
      });
    });

    var setupToggle = byId("accSetupToggle");
    if (setupToggle) setupToggle.addEventListener("click", function () {
      state.setupOpen = true;
      renderSignedOut();
      var setupEmail = byId("accSetupEmail");
      var signInEmail = byId("accEmail");
      if (setupEmail && signInEmail && !setupEmail.value) setupEmail.value = signInEmail.value;
      if (setupEmail) setupEmail.focus();
    });

    var setupForm = byId("accSetupForm");
    if (setupForm) setupForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var emailEl = byId("accSetupEmail");
      var typeEl = byId("accType");
      var companyEl = byId("accCompany");
      var email = emailEl ? emailEl.value.trim() : "";
      var type = typeEl ? typeEl.value : "contractor";
      var company = companyEl ? companyEl.value.trim() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setMsg("accSetupMsg", "Enter a valid email address.");
        return;
      }
      setMsg("accSetupMsg", "Sending code…");
      sendCode(email, type, company).then(function () {
        state.setupOpen = false;
        renderSignedOut();
        setMsg("accSetupMsg", "");
        setMsg("accCodeMsg", "Check your email for the 6-digit code, then enter it below to choose your password.");
        var codeEl = byId("accCode");
        if (codeEl) { codeEl.value = ""; codeEl.focus(); }
      }).catch(function (err) {
        setMsg("accSetupMsg", "Could not send the code: " + (err && err.message ? err.message : String(err)));
      });
    });

    var codeForm = byId("accCodeForm");
    if (codeForm) codeForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var codeEl = byId("accCode");
      var email = pending ? pending.email : "";
      if (!email) {
        setMsg("accCodeMsg", "Enter your email and send a new code first.");
        return;
      }
      setMsg("accCodeMsg", "Checking code…");
      verifyCode(email, codeEl ? codeEl.value : "").then(function () {
        setMsg("accCodeMsg", "");
        state.needsPassword = true;
        renderSignedOut();
        var pwEl = byId("accNewPw");
        if (pwEl) { pwEl.value = ""; pwEl.focus(); }
      }).catch(function (err) {
        setMsg("accCodeMsg", "Could not sign in: " + (err && err.message ? err.message : String(err)));
      });
    });

    var resendBtn = byId("accResendBtn");
    if (resendBtn) resendBtn.addEventListener("click", function () {
      if (!pending) { setMsg("accCodeMsg", "Enter your email and send a code first."); return; }
      setMsg("accCodeMsg", "Sending a new code\u2026");
      sendCode(pending.email, pending.type, pending.company).then(function () {
        setMsg("accCodeMsg", "New code sent. Check your email.");
      }).catch(function (err) {
        setMsg("accCodeMsg", "Could not send the code: " + (err && err.message ? err.message : String(err)));
      });
    });

    var codeBack = byId("accCodeBack");
    if (codeBack) codeBack.addEventListener("click", function () {
      savePending(null);
      state.setupOpen = false;
      setMsg("accCodeMsg", "");
      renderSignedOut();
    });

    var setPwForm = byId("accSetPwForm");
    if (setPwForm) setPwForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw1 = byId("accNewPw");
      var pw2 = byId("accNewPw2");
      var v1 = pw1 ? pw1.value : "";
      var v2 = pw2 ? pw2.value : "";
      if (v1.length < 8) { setMsg("accSetPwMsg", "Use at least 8 characters."); return; }
      if (v1 !== v2) { setMsg("accSetPwMsg", "The two passwords don't match."); return; }
      setMsg("accSetPwMsg", "Saving password…");
      setPassword(v1).then(function () {
        setMsg("accSetPwMsg", "");
        if (pw1) pw1.value = "";
        if (pw2) pw2.value = "";
        close();
      }).catch(function (err) {
        setMsg("accSetPwMsg", "Could not save the password: " + (err && err.message ? err.message : String(err)));
      });
    });

    var setPwOut = byId("accSetPwSignOut");
    if (setPwOut) setPwOut.addEventListener("click", function () {
      signOut().then(function () {
        setMsg("accSetPwMsg", "");
        setMsg("accMsg", "");
      });
    });

    var outBtn = byId("accSignOutBtn");
    if (outBtn) outBtn.addEventListener("click", function () {
      signOut().then(function () {
        setMsg("accCodeMsg", "");
        setMsg("accMsg", "");
      });
    });

    var addForm = byId("accAddForm");
    if (addForm) addForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var emailEl = byId("accAddEmail");
      var typeEl = byId("accAddType");
      var companyEl = byId("accAddCompany");
      var adminEl = byId("accAddAdmin");
      var pwEl = byId("accAddPw");
      var leadEl = byId("accAddLead");
      var email = emailEl ? emailEl.value.trim() : "";
      var type = typeEl ? typeEl.value : "contractor";
      var company = companyEl ? companyEl.value.trim() : "";
      var password = pwEl ? pwEl.value : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setMsg("accAddMsg", "Enter a valid email address.");
        return;
      }
      if (password.length < 8) {
        setMsg("accAddMsg", "Choose a password of at least 8 characters.");
        return;
      }
      setMsg("accAddMsg", "Adding " + email + "…");
      addUser(email, type, company, adminEl && adminEl.checked, password, leadEl && leadEl.checked).then(function (res) {
        setMsg("accAddMsg", "Added " + email + " as approved. They sign in with the password you chose.");
        if (emailEl) emailEl.value = "";
        if (companyEl) companyEl.value = "";
        if (pwEl) pwEl.value = "";
        if (adminEl) adminEl.checked = false;
        if (leadEl) leadEl.checked = false;
      }).catch(function (err) {
        setMsg("accAddMsg", "Could not add: " + (err && err.message ? err.message : String(err)));
      });
    });

    var groupSel = byId("accGroupFilter");
    if (groupSel) groupSel.addEventListener("change", function () {
      groupFilter = groupSel.value;
      renderAccounts();
    });

    var backBtn = byId("accViewAsBack");
    if (backBtn) backBtn.addEventListener("click", switchBack);
    var barOut = byId("accViewAsSignOut");
    if (barOut) barOut.addEventListener("click", function () { signOut(); });
  }

  function start() {
    loadPendingState();
    wire();
    if (linkError) {
      try {
        var clean = window.location.pathname + window.location.search
          .replace(/([?&])(error|error_code|error_description)=[^&]*/g, "$1")
          .replace(/[?&]$/, "");
        history.replaceState(null, "", clean);
      } catch (e) {}
      open();
    }
    if (sb) {
      sb.auth.onAuthStateChange(function (event) {
        var fresh = event === "SIGNED_IN" && !pwSignInPending && !viewAsSaved() && !state.session;
        pwSignInPending = false;
        setTimeout(function () {
          loadAccount().then(function () {
            if (fresh && state.session && state.session.user) {
              var meta = state.session.user.user_metadata || {};
              if (!meta.pw_set) state.needsPassword = true;
            }
            if (state.needsPassword) open();
          });
        }, 0);
      });
    }
    loadAccount().then(function () { if (state.needsPassword) open(); });
  }

  window.RCAccounts = {
    current: function () { return state; },
    token: token,
    canPost: canPost,
    open: open,
    onChange: function (fn) {
      if (typeof fn !== "function") return function () {};
      listeners.push(fn);
      return function () {
        var i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
