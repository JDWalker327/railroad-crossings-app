/* Phone alerts: web push subscription + app icon badge.
 * Works in Chrome on Android (including the Play Store app) and in iPhone
 * home screen web apps (iOS 16.4+). Not available inside the iPhone app build.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var VAPID_PUBLIC_KEY = "BPC1g0oqiTD7To3DqV65QQDVOWN42JCfoIbCFUiM_eqRy-VkGi_DwBrnMZuBOKqc790BQ59TaWGn5ZTRjJFV3JY";

  var busy = false;

  function byId(id) { return document.getElementById(id); }
  function supported() {
    return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window &&
      "Notification" in window && typeof Notification.requestPermission === "function";
  }
  function token() {
    return window.RCAccounts && typeof window.RCAccounts.token === "function"
      ? window.RCAccounts.token()
      : Promise.resolve(null);
  }
  function acct() {
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    var signed = !!(cur && cur.session && cur.session.user);
    return signed && cur.account ? cur.account : null;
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
  function toUint8(base64String) {
    var padding = "====".slice(0, (4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function save(sub) {
    var a = acct();
    if (!a || !a.id || !sub) return Promise.resolve();
    var j = sub.toJSON ? sub.toJSON() : sub;
    var keys = j.keys || {};
    if (!j.endpoint || !keys.p256dh || !keys.auth) return Promise.resolve();
    return rest("push_subscriptions?on_conflict=endpoint", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: {
        account_id: a.id,
        endpoint: j.endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        user_agent: String(navigator.userAgent || "").slice(0, 200),
        updated_at: new Date().toISOString()
      }
    });
  }
  function forget(endpoint) {
    return rest("push_subscriptions?endpoint=eq." + encodeURIComponent(endpoint), { method: "DELETE", prefer: "return=minimal" }).catch(function () {});
  }
  function getSub() {
    if (!supported()) return Promise.resolve(null);
    return navigator.serviceWorker.ready
      .then(function (reg) { return reg.pushManager.getSubscription(); })
      .catch(function () { return null; });
  }
  function enable() {
    if (!supported()) return Promise.reject(new Error("This device or app build does not support phone alerts."));
    if (Notification.permission === "denied") {
      return Promise.reject(new Error("Notifications are turned off for this app. Turn them on in your phone settings, then try again."));
    }
    return Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") throw new Error("Notifications were not allowed.");
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) return sub;
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toUint8(VAPID_PUBLIC_KEY) });
      });
    }).then(function (sub) {
      return save(sub).then(function () { return sub; });
    });
  }
  function disable() {
    return getSub().then(function (sub) {
      if (!sub) return null;
      var endpoint = sub.endpoint;
      return sub.unsubscribe().then(function () { return forget(endpoint); });
    });
  }
  function sync() {
    if (!supported() || Notification.permission !== "granted" || !acct()) return Promise.resolve();
    return getSub().then(function (sub) { if (sub) return save(sub); }).catch(function () {});
  }
  function refresh() {
    var btn = byId("accPushBtn");
    var msg = byId("accPushMsg");
    if (!btn) return;
    var a = acct();
    if (!supported()) {
      btn.hidden = true;
      if (msg) msg.textContent = a ? "Phone alerts are not available in this app build. Use the Android app, or add the website to your iPhone home screen." : "";
      return;
    }
    btn.hidden = !a;
    if (!a) return;
    if (Notification.permission === "denied") {
      btn.textContent = "Phone alerts are blocked";
      btn.disabled = true;
      if (msg) msg.textContent = "Turn notifications on for this app in your phone settings to get closure alerts.";
      return;
    }
    btn.disabled = busy;
    getSub().then(function (sub) {
      btn.textContent = sub && Notification.permission === "granted" ? "Phone alerts: ON (tap to turn off)" : "Turn on phone alerts";
      if (msg && !msg.getAttribute("data-set")) {
        msg.setAttribute("data-set", "1");
        msg.textContent = "Get a notification and a number badge on the app icon when a closure is posted or you are assigned one, even when the app is closed.";
      }
    }).catch(function () {});
  }
  function onClick() {
    var btn = byId("accPushBtn");
    var msg = byId("accPushMsg");
    if (busy) return;
    busy = true;
    if (btn) btn.disabled = true;
    getSub().then(function (sub) {
      var off = !!(sub && Notification.permission === "granted");
      return (off ? disable() : enable()).then(function () {
        if (msg) { msg.setAttribute("data-set", "1"); msg.textContent = off ? "Phone alerts are off on this device." : "Phone alerts are on for this device."; }
      });
    }).catch(function (err) {
      if (msg) { msg.setAttribute("data-set", "1"); msg.textContent = err && err.message ? err.message : String(err); }
    }).then(function () { busy = false; refresh(); });
  }
  function start() {
    var btn = byId("accPushBtn");
    if (btn) btn.addEventListener("click", onClick);
    if (window.RCAccounts && window.RCAccounts.onChange) {
      window.RCAccounts.onChange(function () { sync(); refresh(); });
    }
    sync();
    refresh();
  }
  window.RCPush = { supported: supported, enable: enable, disable: disable, sync: sync, refresh: refresh };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
