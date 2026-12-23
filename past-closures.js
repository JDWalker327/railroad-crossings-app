/* Present / Past closures
 * Pick a date (defaults to today) and see every crossing that was closed on it.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var TABLE = "planned_closures";

  function byId(id) { return document.getElementById(id); }

  function api(path) {
    var tokenReady = window.RCAccounts && typeof window.RCAccounts.token === "function"
      ? window.RCAccounts.token()
      : Promise.resolve(null);
    return tokenReady.then(function (token) {
      var h = { apikey: SUPABASE_KEY, Authorization: "Bearer " + (token || SUPABASE_KEY) };
      return fetch(SUPABASE_URL + "/rest/v1/" + path, { headers: h });
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) throw new Error("Closures service error (" + res.status + ")" + (text ? ": " + text.slice(0, 140) : ""));
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    });
  }

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  function todayValue() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function fmtDateTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function subLine(text) {
    var n = document.createElement("div");
    n.className = "rbc-row-sub";
    n.textContent = text;
    return n;
  }

  function closureRow(c) {
    var row = document.createElement("div");
    row.className = "rbc-row";
    var info = document.createElement("div");
    info.className = "rbc-row-info";
    var title = document.createElement("div");
    title.className = "rbc-row-title";
    title.textContent = (c.road_name || ("DOT #" + c.dot_number)) + (c.city || c.state ? " \u00b7 " + [c.city, c.state].filter(Boolean).join(", ") : "");
    info.appendChild(title);
    var meta = document.createElement("div");
    meta.className = "rbc-row-meta";
    var bits = ["DOT #" + (c.dot_number || "")];
    if (c.railroad) bits.push(c.railroad);
    if (c.subdivision) bits.push(c.subdivision + (c.milepost ? " MP " + c.milepost : ""));
    meta.textContent = bits.join(" \u00b7 ");
    info.appendChild(meta);
    info.appendChild(subLine("Closes " + fmtDateTime(c.closure_start) + " \u00b7 reopens " + fmtDateTime(c.closure_end)));
    if (c.reopened_at) info.appendChild(subLine("Marked reopened " + fmtDateTime(c.reopened_at)));
    if (c.detour) info.appendChild(subLine("Detour: " + c.detour));
    var who = [c.contact_name, c.contact_phone].filter(Boolean).join(" \u00b7 ");
    if (who) info.appendChild(subLine("Contact: " + who));
    row.appendChild(info);
    return row;
  }

  function render(rows) {
    var listEl = byId("pclList");
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!rows.length) {
      var empty = document.createElement("p");
      empty.className = "rbc-empty";
      empty.textContent = "No closures were scheduled for that date.";
      listEl.appendChild(empty);
      return;
    }
    rows.forEach(function (c) { listEl.appendChild(closureRow(c)); });
  }

  function loadForDate() {
    var input = byId("pclDate");
    var statusEl = byId("pclStatus");
    if (!input) return;
    if (!input.value) input.value = todayValue();
    var parts = input.value.split("-");
    if (parts.length !== 3) return;
    var dayStart = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 0, 0, 0, 0);
    var dayEnd = new Date(dayStart.getTime() + 86400000);
    if (statusEl) statusEl.textContent = "Loading\u2026";
    var path = TABLE + "?select=*&status=neq.cancelled" +
      "&closure_start=lt." + encodeURIComponent(dayEnd.toISOString()) +
      "&closure_end=gt." + encodeURIComponent(dayStart.toISOString()) +
      "&order=closure_start.asc&limit=200";
    api(path).then(function (rows) {
      if (statusEl) statusEl.textContent = "";
      render(Array.isArray(rows) ? rows : []);
    }).catch(function (err) {
      if (statusEl) statusEl.textContent = "Could not load closures: " + (err && err.message ? err.message : String(err));
    });
  }

  function openModal() {
    var m = byId("pclModal");
    var input = byId("pclDate");
    if (input && !input.value) input.value = todayValue();
    if (m) m.style.display = "flex";
    loadForDate();
  }
  function closeModal() {
    var m = byId("pclModal");
    if (m) m.style.display = "none";
  }

  function wire() {
    var btn = byId("pclBtn");
    if (btn) btn.addEventListener("click", openModal);
    var closeBtn = byId("pclClose");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    var modal = byId("pclModal");
    if (modal) modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
    var input = byId("pclDate");
    if (input) input.addEventListener("change", loadForDate);
    var todayBtn = byId("pclToday");
    if (todayBtn) todayBtn.addEventListener("click", function () {
      var i = byId("pclDate");
      if (i) i.value = todayValue();
      loadForDate();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var m = byId("pclModal");
      if (m && m.style.display !== "none") closeModal();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
