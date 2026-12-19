/* Blocked Crossings (temporary feature branch)
 * Crowdsourced "train blocking this crossing" reports.
 * A report stays active for 12 minutes unless someone confirms it.
 * Saved crossings raise an alert when a report appears.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var TABLE = "crossing_reports";
  var REPORT_TTL_MIN = 12;
  var POLL_MS = 45000;
  var SAVED_KEY = "rc_saved_crossings";
  var SEEN_KEY = "rc_seen_blocked_reports";
  var DEVICE_KEY = "rc_device_id";

  var reports = [];
  var saved = loadSaved();
  var seen = loadSeen();
  var statusMsg = "";

  function normalizeDot(v) {
    return String(v == null ? "" : v).toUpperCase().replace(/[^A-Z0-9]/g, "");
  }
  function loadSaved() {
    try { var a = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function persistSaved() {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch (e) {}
  }
  function loadSeen() {
    try { var a = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function persistSeen() {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-200))); } catch (e) {}
  }
  function getDeviceId() {
    var id = null;
    try { id = localStorage.getItem(DEVICE_KEY); } catch (e) {}
    if (!id) {
      id = "d-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      try { localStorage.setItem(DEVICE_KEY, id); } catch (e) {}
    }
    return id;
  }

  function api(path, method, body, prefer) {
    var h = { apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY, "Content-Type": "application/json" };
    if (prefer) h.Prefer = prefer;
    return fetch(SUPABASE_URL + "/rest/v1/" + path, {
      method: method || "GET",
      headers: h,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) throw new Error("Reports service error (" + res.status + ")" + (text ? ": " + text.slice(0, 120) : ""));
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    });
  }

  function loadActive() {
    var nowIso = new Date().toISOString();
    var path = TABLE + "?select=id,dot_number,lat,lon,railroad,role,note,status,confirm_count,expires_at,created_at"
      + "&status=eq.blocked&expires_at=gt." + encodeURIComponent(nowIso)
      + "&order=created_at.desc&limit=200";
    return api(path).then(function (rows) {
      reports = Array.isArray(rows) ? rows : [];
      statusMsg = "";
      checkSavedAlerts();
      render();
      return reports;
    }).catch(function (err) {
      statusMsg = "Could not load reports: " + err.message;
      render();
      return reports;
    });
  }

  function activeReportFor(dot) {
    var clean = normalizeDot(dot);
    for (var i = 0; i < reports.length; i++) if (reports[i].dot_number === clean) return reports[i];
    return null;
  }

  function submitReport(dot, meta) {
    var clean = normalizeDot(dot);
    if (clean.length < 3 || clean.length > 20) return Promise.reject(new Error("Enter a valid DOT number."));
    var body = [{
      dot_number: clean,
      lat: meta && meta.lat != null ? Number(meta.lat) : null,
      lon: meta && meta.lon != null ? Number(meta.lon) : null,
      railroad: meta && meta.railroad ? String(meta.railroad).slice(0, 80) : null,
      role: meta && meta.role === "responder" ? "responder" : "driver",
      note: meta && meta.note ? String(meta.note).slice(0, 140) : null,
      status: "blocked",
      confirm_count: 1,
      device_id: getDeviceId(),
      expires_at: new Date(Date.now() + REPORT_TTL_MIN * 60000).toISOString()
    }];
    return api(TABLE + "?select=*", "POST", body, "return=representation").then(function (rows) {
      if (rows && rows[0]) reports = [rows[0]].concat(reports.filter(function (r) { return r.id !== rows[0].id; }));
      return loadActive();
    });
  }

  function confirmReport(rep) {
    return api(TABLE + "?id=eq." + encodeURIComponent(rep.id), "PATCH", {
      confirm_count: (rep.confirm_count || 1) + 1,
      expires_at: new Date(Date.now() + REPORT_TTL_MIN * 60000).toISOString(),
      updated_at: new Date().toISOString()
    }, "return=minimal").then(loadActive);
  }

  function clearReport(rep) {
    return api(TABLE + "?id=eq." + encodeURIComponent(rep.id), "PATCH", {
      status: "cleared", updated_at: new Date().toISOString()
    }, "return=minimal").then(loadActive);
  }

  function isSaved(dot) {
    var c = normalizeDot(dot);
    return saved.some(function (s) { return s.dot === c; });
  }
  function addSaved(dot, meta) {
    var c = normalizeDot(dot);
    if (!c || isSaved(c)) return;
    saved.push({ dot: c, railroad: meta && meta.railroad ? meta.railroad : "", lat: meta && meta.lat != null ? Number(meta.lat) : null, lon: meta && meta.lon != null ? Number(meta.lon) : null });
    persistSaved();
    render();
  }
  function removeSaved(dot) {
    var c = normalizeDot(dot);
    saved = saved.filter(function (s) { return s.dot !== c; });
    persistSaved();
    render();
  }

  function timeAgo(iso) {
    var m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return m < 1 ? "just now" : m + " min ago";
  }
  function minsLeft(iso) {
    var m = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
    return m <= 0 ? "expiring" : m + " min left";
  }

  function showBanner(text) {
    var el = document.getElementById("rbcBanner");
    if (!el) {
      el = document.createElement("div");
      el.id = "rbcBanner";
      el.className = "rbc-banner";
      document.body.appendChild(el);
    }
    el.innerHTML = "";
    var span = document.createElement("span");
    span.textContent = text;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rbc-banner-close";
    btn.textContent = "✕";
    btn.addEventListener("click", function () { el.style.display = "none"; });
    el.appendChild(span);
    el.appendChild(btn);
    el.style.display = "flex";
  }

  function checkSavedAlerts() {
    saved.forEach(function (s) {
      var rep = activeReportFor(s.dot);
      if (!rep || seen.indexOf(rep.id) !== -1) return;
      seen.push(rep.id);
      persistSeen();
      showBanner("🚧 Train blocking DOT #" + s.dot + (s.railroad ? " (" + s.railroad + ")" : "") + " — one of your saved crossings.");
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try { new Notification("Crossing blocked", { body: "DOT #" + s.dot + " — " + (s.railroad || "your saved crossing") + " is reported blocked." }); } catch (e) {}
      }
    });
  }

  function actionButton(label, fn) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "rbc-btn-small";
    b.textContent = label;
    b.addEventListener("click", function () { fn(); });
    return b;
  }

  function makeRow(title, sub, subClass) {
    var row = document.createElement("div");
    row.className = "rbc-row";
    var info = document.createElement("div");
    info.className = "rbc-row-info";
    var t = document.createElement("div");
    t.className = "rbc-row-title";
    t.textContent = title;
    var s = document.createElement("div");
    s.className = "rbc-row-sub" + (subClass ? " " + subClass : "");
    s.textContent = sub;
    info.appendChild(t);
    info.appendChild(s);
    row.appendChild(info);
    return row;
  }

  function render() {
    var savedEl = document.getElementById("rbcSaved");
    var activeEl = document.getElementById("rbcActive");
    var statusEl = document.getElementById("rbcStatus");
    if (statusEl) statusEl.textContent = statusMsg;
    if (!savedEl || !activeEl) return;

    savedEl.innerHTML = "";
    if (!saved.length) {
      savedEl.innerHTML = '<p class="rbc-empty">No saved crossings yet. Tick "Save this crossing" when you report, or use the Save button on a map popup.</p>';
    } else {
      saved.forEach(function (s) {
        var rep = activeReportFor(s.dot);
        var row = makeRow(
          "DOT #" + s.dot + (s.railroad ? " · " + s.railroad : ""),
          rep ? "🚧 Reported blocked " + timeAgo(rep.created_at) + " · " + minsLeft(rep.expires_at) : "No report",
          rep ? "rbc-blocked" : ""
        );
        if (rep) row.appendChild(actionButton("Still blocked", function () { confirmReport(rep); }));
        row.appendChild(actionButton("Remove", function () { removeSaved(s.dot); }));
        savedEl.appendChild(row);
      });
    }

    activeEl.innerHTML = "";
    if (!reports.length) {
      activeEl.innerHTML = '<p class="rbc-empty">No active blocked-crossing reports right now.</p>';
    } else {
      reports.forEach(function (rep) {
        var confirms = rep.confirm_count || 1;
        var sub = "🚧 " + timeAgo(rep.created_at) + " · " + confirms + " confirm" + (confirms === 1 ? "" : "s") + " · " + minsLeft(rep.expires_at);
        if (rep.role === "responder") sub += " · first responder";
        if (rep.note) sub += ' · "' + rep.note + '"';
        var row = makeRow("DOT #" + rep.dot_number + (rep.railroad ? " · " + rep.railroad : ""), sub, "rbc-blocked");
        row.appendChild(actionButton("Still blocked", function () { confirmReport(rep); }));
        row.appendChild(actionButton("Cleared", function () { clearReport(rep); }));
        activeEl.appendChild(row);
      });
    }
  }

  function openModal() {
    var m = document.getElementById("rbcModal");
    if (m) m.style.display = "flex";
    loadActive();
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      try { Notification.requestPermission(); } catch (e) {}
    }
  }
  function closeModal() {
    var m = document.getElementById("rbcModal");
    if (m) m.style.display = "none";
  }

  function popupHtml(dot, lat, lon) {
    var clean = normalizeDot(dot);
    if (!clean) return "";
    var rep = activeReportFor(clean);
    var html = '<div class="rbc-popup">';
    if (rep) html += '<span class="rbc-badge">🚧 Blocked · ' + timeAgo(rep.created_at) + "</span> ";
    html += '<button type="button" class="rbc-popup-btn" onclick="window.RBC.popupAction(\'' + clean + '\',' + (lat == null ? "null" : Number(lat)) + ',' + (lon == null ? "null" : Number(lon)) + ')">' + (rep ? "Confirm still blocked" : "Report blocked") + "</button>";
    if (!isSaved(clean)) html += ' <button type="button" class="rbc-popup-btn rbc-popup-btn-ghost" onclick="window.RBC.saveFromPopup(\'' + clean + '\')">☆ Save crossing</button>';
    html += "</div>";
    return html;
  }

  function badgeHtml(dot) {
    return activeReportFor(dot) ? ' <span class="rbc-badge">🚧 Blocked</span>' : "";
  }

  function popupAction(dot, lat, lon) {
    var rep = activeReportFor(dot);
    var p = rep ? confirmReport(rep) : submitReport(dot, { lat: lat, lon: lon, role: "driver", note: "" });
    p.then(function () {
      showBanner("Thanks — DOT #" + normalizeDot(dot) + (rep ? " confirmed still blocked." : " reported blocked."));
    }).catch(function (err) {
      showBanner("Could not send report: " + err.message);
    });
  }

  function saveFromPopup(dot) {
    addSaved(dot);
    showBanner("Saved DOT #" + normalizeDot(dot) + " — you will be alerted when it is reported blocked.");
  }

  function wire() {
    var btn = document.getElementById("rbcBtn");
    if (btn) btn.addEventListener("click", openModal);
    var closeBtn = document.getElementById("rbcClose");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    var modal = document.getElementById("rbcModal");
    if (modal) modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && modal && modal.style.display !== "none") closeModal();
    });
    var form = document.getElementById("rbcForm");
    if (form) form.addEventListener("submit", function (e) {
      e.preventDefault();
      var dotEl = document.getElementById("rbcDot");
      var roleEl = document.getElementById("rbcRole");
      var noteEl = document.getElementById("rbcNote");
      var saveEl = document.getElementById("rbcSaveCrossing");
      var msgEl = document.getElementById("rbcFormMsg");
      var dot = normalizeDot(dotEl.value);
      if (dot.length < 3) { msgEl.textContent = "Enter a DOT number first."; return; }
      msgEl.textContent = "Sending report…";
      submitReport(dot, { role: roleEl ? roleEl.value : "driver", note: noteEl ? noteEl.value : "" })
        .then(function () {
          if (saveEl && saveEl.checked) addSaved(dot);
          msgEl.textContent = "Reported. DOT #" + dot + " will show as blocked for " + REPORT_TTL_MIN + " minutes.";
          dotEl.value = "";
          if (noteEl) noteEl.value = "";
          if (saveEl) saveEl.checked = false;
        })
        .catch(function (err) { msgEl.textContent = err.message; });
    });
  }

  window.RBC = {
    popupHtml: popupHtml,
    badgeHtml: badgeHtml,
    popupAction: popupAction,
    saveFromPopup: saveFromPopup,
    open: openModal,
    refresh: loadActive,
    reports: function () { return reports; }
  };

  function start() {
    wire();
    loadActive();
    setInterval(function () { if (!document.hidden) loadActive(); }, POLL_MS);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) loadActive(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
