/* Accounts & approvals
 *
 * Sign in with email (Supabase Auth) to request a closure-posting account:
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

  var sb = null;
  try {
    if (window.supabase && typeof window.supabase.createClient === "function") {
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    }
  } catch (e) {}

  var state = { session: null, account: null, loading: true };
  var listeners = [];
  var pending = null;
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

  function canPost() {
    var a = state.account;
    if (!state.session || !a) return false;
    return !!a.is_admin || a.status === "approved";
  }

  function createAccount(session, access) {
    var user = session.user || {};
    var meta = user.user_metadata || {};
    var email = String(user.email || "").toLowerCase();
    var type = meta.account_type === "agency" ? "agency" : "contractor";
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
      return loadAccount();
    });
  }

  function signOut() {
    if (!sb) return Promise.resolve();
    return sb.auth.signOut().then(function () {
      state.session = null;
      state.account = null;
      notify();
    });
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
    meta.textContent = (a.account_type === "agency" ? "State / county agency" : "Closure company") +
      (a.company ? " \u00b7 " + a.company : "") + " \u00b7 " + fmtDate(a.created_at);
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

  // ── Rendering ──
  function renderSignedOut() {
    var codeForm = byId("accCodeForm");
    if (!codeForm) return;
    var hasPending = !!(pending && pending.email);
    codeForm.hidden = !hasPending;
    if (hasPending) {
      var codeEmail = byId("accCodeEmail");
      if (codeEmail) codeEmail.textContent = pending.email;
      var emailEl = byId("accEmail");
      if (emailEl && !emailEl.value) emailEl.value = pending.email;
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

    if (!signed) {
      signedOut.hidden = false;
      signedIn.hidden = true;
      if (admin) admin.hidden = true;
      if (btn) btn.textContent = "Account";
      if (bar) bar.textContent = "";
      renderSignedOut();
      if (linkError) {
        setMsg("accMsg", "That sign-in link didn't work (" + linkError + "). Enter the 6-digit code from the email instead, or send a new code.");
      }
      return;
    }

    signedOut.hidden = true;
    signedIn.hidden = false;
    var statusEl = byId("accStatus");
    var email = (acct && acct.email) || (state.session.user && state.session.user.email) || "";
    var typeText = acct && acct.account_type === "agency" ? "State / county agency" : "Closure company";
    var statusText = "";
    if (!acct) {
      statusText = "Signed in as " + email + ". Loading your account\u2026";
    } else if (acct.status === "approved" || acct.is_admin) {
      statusText = "Signed in as " + email + ". Approved (" + typeText + ") \u2014 you can post closures.";
    } else if (acct.status === "suspended") {
      statusText = "Signed in as " + email + ". This account is suspended.";
    } else {
      statusText = "Signed in as " + email + ". Your account (" + typeText + ") is waiting for approval \u2014 posting unlocks once an admin approves it.";
    }
    if (statusEl) statusEl.textContent = statusText;

    if (btn) {
      btn.textContent = acct && (acct.status === "approved" || acct.is_admin)
        ? "Account \u2713"
        : (acct && acct.status === "suspended" ? "Account (suspended)" : "Account (pending)");
    }
    if (bar) bar.textContent = email;

    if (admin) {
      admin.hidden = !(acct && acct.is_admin);
      if (acct && acct.is_admin) loadPending();
    }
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
      var typeEl = byId("accType");
      var companyEl = byId("accCompany");
      var email = emailEl ? emailEl.value.trim() : "";
      var type = typeEl ? typeEl.value : "contractor";
      var company = companyEl ? companyEl.value.trim() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setMsg("accMsg", "Enter a valid email address.");
        return;
      }
      setMsg("accMsg", "Sending sign-in code\u2026");
      sendCode(email, type, company).then(function () {
        renderSignedOut();
        setMsg("accMsg", "");
        setMsg("accCodeMsg", "Check your email. Type the 6-digit code below to sign in. (The link only works if you open it on this device.)");
        var codeEl = byId("accCode");
        if (codeEl) { codeEl.value = ""; codeEl.focus(); }
      }).catch(function (err) {
        setMsg("accMsg", "Could not send the code: " + (err && err.message ? err.message : String(err)));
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
      setMsg("accCodeMsg", "Signing in\u2026");
      verifyCode(email, codeEl ? codeEl.value : "").then(function () {
        setMsg("accCodeMsg", "");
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

    var outBtn = byId("accSignOutBtn");
    if (outBtn) outBtn.addEventListener("click", function () {
      signOut().then(function () {
        setMsg("accCodeMsg", "");
        setMsg("accMsg", "");
      });
    });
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
      sb.auth.onAuthStateChange(function () {
        setTimeout(loadAccount, 0);
      });
    }
    loadAccount();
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
