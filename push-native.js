/* Native phone push for the iPhone (and Android) app shell.
 * The website does nothing here - it uses push.js (web push) instead.
 * On the iPhone app the pages are served from capacitor://localhost, so
 * server calls need the full Vercel address (window.RC_API_BASE).
 */
(function () {
  "use strict";

  var cap = typeof window !== "undefined" ? window.Capacitor : null;
  function isNative() {
    return !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
  }
  if (!isNative()) return;

  window.RC_API_BASE = "https://railroad-crossings-app.vercel.app";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";

  var plugin = (cap.Plugins && cap.Plugins.PushNotifications) || null;
  var regToken = null;
  var saved = null;
  var wired = false;
  var registering = false;

  function acct() {
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    var signed = !!(cur && cur.session && cur.session.user);
    return signed && cur.account ? cur.account : null;
  }
  function token() {
    return window.RCAccounts && typeof window.RCAccounts.token === "function"
      ? window.RCAccounts.token()
      : Promise.resolve(null);
  }
  function rest(path, opts) {
    opts = opts || {};
    return token().then(function (t) {
      var h = { apikey: SUPABASE_KEY, Authorization: "Bearer " + (t || SUPABASE_KEY), "Content-Type": "application/json" };
      if (opts.prefer) h.Prefer = opts.prefer;
      return fetch(SUPABASE_URL + "/rest/v1/" + path, {
        method: opts.method || "GET",
        headers: h,
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok) throw new Error((data && data.message) || ("HTTP " + res.status));
        return data;
      });
    });
  }
  function platform() {
    try { return cap.getPlatform ? cap.getPlatform() : "ios"; } catch (e) { return "ios"; }
  }
  function saveToken(tok, accountId) {
    return rest("device_tokens?on_conflict=token", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: {
        account_id: accountId,
        token: tok,
        platform: platform(),
        updated_at: new Date().toISOString()
      }
    });
  }
  function forgetToken(tok) {
    return rest("device_tokens?token=eq." + encodeURIComponent(tok), { method: "DELETE", prefer: "return=minimal" }).catch(function () {});
  }
  function refreshReg() {
    var a = acct();
    if (!a) {
      if (saved) { forgetToken(saved.token); saved = null; }
      return;
    }
    if (!regToken) return;
    if (saved && saved.token === regToken && saved.accountId === a.id) return;
    if (saved && saved.token !== regToken) forgetToken(saved.token);
    saved = { token: regToken, accountId: a.id };
    saveToken(regToken, a.id).catch(function () { saved = null; });
  }
  function syncBadge(n) {
    if (typeof n !== "number") return;
    token().then(function (t) {
      if (!t) return null;
      return fetch(window.RC_API_BASE + "/api/send-push", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + t },
        body: JSON.stringify({ type: "badge" })
      });
    }).catch(function () {});
  }
  function openFromData(data) {
    if (!data) return;
    var url = typeof data === "string" ? data : (data.url || "");
    if (String(url).indexOf("pc=1") !== -1 && window.RPC && typeof window.RPC.open === "function") window.RPC.open();
  }
  function ensureRegistered() {
    if (!plugin || registering || !acct()) return;
    registering = true;
    plugin.checkPermissions()
      .then(function (perm) {
        var state = perm && perm.receive;
        if (state === "granted") return plugin.register();
        if (state === "prompt" || state === "prompt-with-rationale") {
          return plugin.requestPermissions().then(function (p2) {
            if (p2 && p2.receive === "granted") return plugin.register();
          });
        }
      })
      .catch(function () {})
      .then(function () { registering = false; });
  }
  function start() {
    if (!plugin) return;
    if (!wired) {
      wired = true;
      plugin.addListener("registration", function (t) {
        regToken = t && t.value ? t.value : null;
        refreshReg();
      });
      plugin.addListener("registrationError", function () {});
      plugin.addListener("pushNotificationReceived", function () {
        if (window.RCAlerts && window.RCAlerts.refresh) window.RCAlerts.refresh();
      });
      plugin.addListener("pushNotificationActionPerformed", function (ev) {
        var n = ev && ev.notification;
        openFromData(n && (n.data || n));
      });
      if (window.RCAccounts && window.RCAccounts.onChange) {
        window.RCAccounts.onChange(function () { ensureRegistered(); refreshReg(); });
      }
    }
    ensureRegistered();
    refreshReg();
  }

  window.RCPushNative = { syncBadge: syncBadge, refresh: start };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
