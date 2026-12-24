/* Closure alerts
 * When someone posts a planned closure they can pick people to alert.
 * Those people see a flag at the top of the app until they mark it read.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var POLL_MS = 60000;
  var SELECT = "id,closure_id,created_at,read_at,planned_closures(id,dot_number,road_name,city,state,subdivision,milepost,closure_start,closure_end,posted_by,status)";

  var alerts = [];
  var names = {};
  var loading = false;
  var open = false;
  var lastBadge = -1;
  var BASE_TITLE = document.title;

  function byId(id) { return document.getElementById(id); }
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
  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function fmtDateTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function me() {
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    var signed = !!(cur && cur.session && cur.session.user);
    return signed && cur.account ? cur.account : null;
  }

  function load() {
    var acct = me();
    if (!acct) { alerts = []; render(); return; }
    if (loading) return;
    loading = true;
    rest("closure_alerts?select=" + SELECT + "&account_id=eq." + encodeURIComponent(acct.id) +
      "&read_at=is.null&order=created_at.desc&limit=30")
      .then(function (rows) {
        alerts = Array.isArray(rows) ? rows : [];
        return rest("rpc/notify_targets", { method: "POST", body: {} }).then(function (t) {
          names = {};
          (Array.isArray(t) ? t : []).forEach(function (x) { names[x.id] = x.email; });
        }).catch(function () {});
      })
      .then(function () { loading = false; render(); })
      .catch(function () { loading = false; });
  }

  function markRead(ids) {
    var acct = me();
    if (!acct || !ids.length) return Promise.resolve();
    return rest("closure_alerts?account_id=eq." + encodeURIComponent(acct.id) + "&id=in.(" + ids.join(",") + ")", {
      method: "PATCH", prefer: "return=minimal",
      body: { read_at: new Date().toISOString() }
    }).then(function () { load(); }).catch(function (err) {
      var m = byId("alertMsg");
      if (m) m.textContent = "Could not update: " + (err && err.message ? err.message : String(err));
    });
  }

  function alertRow(a) {
    var c = a.planned_closures || {};
    var row = el("div", "rbc-row");
    var info = el("div", "rbc-row-info");
    var road = (c.road_name && String(c.road_name).trim()) || ("DOT #" + (c.dot_number || ""));
    info.appendChild(el("div", "rbc-row-title", road));
    var meta = ["DOT #" + (c.dot_number || "")];
    if (c.subdivision) meta.push(c.subdivision + (c.milepost ? " MP " + c.milepost : ""));
    if (c.city || c.state) meta.push([c.city, c.state].filter(Boolean).join(", "));
    info.appendChild(el("div", "rbc-row-meta", meta.join(" \u00b7 ")));
    info.appendChild(el("div", "rbc-row-sub", "Closes " + fmtDateTime(c.closure_start) + " \u00b7 reopens " + fmtDateTime(c.closure_end)));
    var by = c.posted_by && names[c.posted_by]
      ? "Posted by " + names[c.posted_by] + " \u00b7 " + fmtDateTime(a.created_at)
      : "Set " + fmtDateTime(a.created_at);
    info.appendChild(el("div", "rbc-row-sub", by));
    row.appendChild(info);
    var actions = el("div", "rpc-row-actions");
    var b = el("button", "rbc-btn-small", "Mark read");
    b.type = "button";
    b.addEventListener("click", function () { markRead([a.id]); });
    actions.appendChild(b);
    row.appendChild(actions);
    return row;
  }

  function updateBadge(n) {
    if (n === lastBadge) return;
    lastBadge = n;
    document.title = n > 0 ? "(" + n + ") " + BASE_TITLE : BASE_TITLE;
    var icon = document.querySelector('link[rel="icon"]');
    if (icon) {
      if (!icon.getAttribute("data-base-href")) icon.setAttribute("data-base-href", icon.getAttribute("href"));
      var baseHref = icon.getAttribute("data-base-href");
      if (n <= 0) {
        icon.setAttribute("href", baseHref);
      } else {
        var img = new Image();
        img.onload = function () {
          if (n !== lastBadge) return;
          var size = 64, r = 22;
          var cv = document.createElement("canvas");
          cv.width = size; cv.height = size;
          var ctx = cv.getContext("2d");
          ctx.drawImage(img, 0, 0, size, size);
          ctx.beginPath();
          ctx.arc(size - r, r, r, 0, Math.PI * 2);
          ctx.fillStyle = "#dc2626";
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold " + (n > 9 ? 24 : 30) + "px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(n > 99 ? "99+" : n), size - r, r + 1);
          icon.setAttribute("href", cv.toDataURL("image/png"));
        };
        img.src = baseHref;
      }
    }
    try {
      if (navigator.setAppBadge) {
        if (n > 0) navigator.setAppBadge(n).catch(function () {});
        else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(function () {});
      }
    } catch (e) {}
    if (window.RCPushNative && window.RCPushNative.syncBadge) window.RCPushNative.syncBadge(n);
    var btn = byId("pcBtn");
    if (btn) {
      var b = btn.querySelector(".pc-count");
      if (n > 0) {
        if (!b) { b = el("span", "pc-count"); btn.appendChild(b); }
        b.textContent = String(n);
      } else if (b) {
        b.parentNode.removeChild(b);
      }
    }
  }

  function render() {
    var bar = byId("alertBar");
    var text = byId("alertBarText");
    var panel = byId("alertPanel");
    var n = alerts.length;
    updateBadge(n);
    if (!bar) return;
    bar.hidden = n === 0;
    if (text) text.textContent = n === 0 ? "" : n + (n === 1 ? " closure was posted and you're set to be notified" : " closures were posted and you're set to be notified");
    if (!panel) return;
    panel.style.display = open && n > 0 ? "flex" : "none";
    if (!open || !n) return;
    var list = byId("alertList");
    if (!list) return;
    list.innerHTML = "";
    alerts.forEach(function (a) { list.appendChild(alertRow(a)); });
  }

  window.RCAlerts = { refresh: load };

  function start() {
    var openBtn = byId("alertBarOpen");
    if (openBtn) openBtn.addEventListener("click", function () { open = true; render(); });
    var closeBtn = byId("alertClose");
    if (closeBtn) closeBtn.addEventListener("click", function () { open = false; render(); });
    var markAll = byId("alertMarkAll");
    if (markAll) markAll.addEventListener("click", function () { markRead(alerts.map(function (a) { return a.id; })); });
    var openClosures = byId("alertOpenClosures");
    if (openClosures) openClosures.addEventListener("click", function () {
      open = false;
      render();
      if (window.RPC && typeof window.RPC.open === "function") window.RPC.open();
    });
    if (window.RCAccounts && window.RCAccounts.onChange) {
      window.RCAccounts.onChange(function () { load(); });
    }
    load();
    setInterval(function () { if (!document.hidden) load(); }, POLL_MS);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
