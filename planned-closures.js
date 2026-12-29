/* Road Closures (planned)
 * Crews post planned road closures for railroad work: dates, detour, and the
 * notifications required before a road may close.
 *  - State highway: permit + 30-day notice to the state highway department
 *    (the 30 days count from the date they are notified).
 *  - County / local road: notify the county official of the closing, duration
 *    and detour, and let them know when it reopens.
 * Closures show on the map for everyone (drivers, EMS, agencies).
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var TABLE = "planned_closures";
  var POLL_MS = 120000;
  var DEVICE_KEY = "rc_device_id";
  var NOTICE_DAYS = 30;
  var INFO_SELECT = "dot_number,road_name,city,state,railroad,railroad_abreviation,subdivision,mile_post_num,latitude,longitude";

  var closures = [];
  var infoCache = {};
  var listMsg = "";
  var roadTypeAuto = true;
  var currentNotice = { text: "", subject: "" };
  var near = { items: [], loading: false };
  var notifyTargets = null;
  var people = null;

  function normalizeDot(v) {
    return String(v == null ? "" : v).toUpperCase().replace(/[^A-Z0-9]/g, "");
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
    var tokenReady = window.RCAccounts && typeof window.RCAccounts.token === "function"
      ? window.RCAccounts.token()
      : Promise.resolve(null);
    return tokenReady.then(function (token) {
      var h = { apikey: SUPABASE_KEY, Authorization: "Bearer " + (token || SUPABASE_KEY), "Content-Type": "application/json" };
      if (prefer) h.Prefer = prefer;
      return fetch(SUPABASE_URL + "/rest/v1/" + path, {
        method: method || "GET",
        headers: h,
        body: body ? JSON.stringify(body) : undefined
      });
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) throw new Error("Closures service error (" + res.status + ")" + (text ? ": " + text.slice(0, 140) : ""));
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    });
  }

  // ── Posting gate (approved accounts only) ──
  function canPost() {
    return !!(window.RCAccounts && window.RCAccounts.canPost && window.RCAccounts.canPost());
  }
  function renderPostGate() {
    var form = document.getElementById("pcForm");
    var gate = document.getElementById("pcGate");
    var text = document.getElementById("pcGateText");
    var btn = document.getElementById("pcGateBtn");
    if (!form || !gate) return;
    var ok = canPost();
    form.hidden = !ok;
    gate.hidden = ok;
    if (ok) { loadNotifyTargets(); return; }
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    var msg;
    if (!cur || !cur.session) {
      msg = "Posting closures is limited to approved closure companies and state or county agencies. Sign in with your email to request access. Drivers and EMS keep using the app as before.";
      if (btn) btn.textContent = "Sign in or request access";
    } else if (cur.account && cur.account.status === "pending") {
      msg = "Signed in as " + (cur.account.email || "") + ". Your account is waiting for approval \u2014 posting unlocks once an admin approves it.";
      if (btn) btn.textContent = "View account";
    } else if (cur.account && cur.account.status === "suspended") {
      msg = "Signed in as " + (cur.account.email || "") + ". This account is suspended.";
      if (btn) btn.textContent = "View account";
    } else {
      msg = "Checking your account\u2026";
      if (btn) btn.textContent = "Account";
    }
    if (text) text.textContent = msg;
  }

  // ── Assigning a closure to a tech ──
  function myAccount() {
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    return cur && cur.account ? cur.account : null;
  }
  // Assigning a tech is only for the Track Source lead.
  var TECH_LEAD_EMAIL = "tracksourcellc@gmail.com";
  var TECH_COMPANY = "Track Source";
  function canAssign() {
    var a = myAccount();
    if (!a) return false;
    return String(a.email || "").toLowerCase() === TECH_LEAD_EMAIL;
  }
  function companyKey(v) {
    return String(v || "").toLowerCase().replace(/\s+/g, " ").trim()
      .replace(/[\s,.]+(llc|inc|incorporated|co|company|corp|corporation|ltd|limited)\.?$/, "").trim();
  }
  function techCompanyKey() {
    var a = myAccount();
    return companyKey(a && a.company) || companyKey(TECH_COMPANY);
  }
  function loadPeople() {
    if (people) return Promise.resolve(people);
    var a = myAccount();
    var key = techCompanyKey();
    return api("accounts?select=id,email,account_type,status,company,company_lead&order=email.asc&limit=200")
      .then(function (rows) {
        people = (Array.isArray(rows) ? rows : []).filter(function (p) {
          if (!p || p.account_type === "office") return false;
          if (p.status && p.status !== "approved") return false;
          if (a && p.id === a.id) return false;
          return !!key && companyKey(p.company) === key;
        });
        return people;
      }).catch(function () { people = []; return people; });
  }
  function assigneeName(id) {
    var a = myAccount();
    if (a && a.id === id) return "you";
    var hit = (people || []).filter(function (p) { return p.id === id; })[0];
    return hit ? hit.email : "a tech";
  }
  function pushNotify(payload) {
    var ready = window.RCAccounts && typeof window.RCAccounts.token === "function"
      ? window.RCAccounts.token()
      : Promise.resolve(null);
    return ready.then(function (t) {
      return fetch((window.RC_API_BASE || "") + "/api/send-push", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + (t || "") },
        body: JSON.stringify(payload)
      });
    }).catch(function () { return null; });
  }
  function assignClosure(c, person) {
    var a = myAccount();
    var now = new Date().toISOString();
    var body = { assigned_to: person ? person.id : null, assigned_at: person ? now : null, updated_at: now };
    var msg = document.getElementById("pcFormMsg");
    return api(TABLE + "?id=eq." + encodeURIComponent(c.id), "PATCH", body, "return=representation")
      .then(function () {
        if (!person) return null;
        return api("closure_alerts?on_conflict=closure_id,account_id", "POST",
          [{ closure_id: c.id, account_id: person.id, created_by: a ? a.id : null }],
          "resolution=ignore-duplicates,return=minimal").catch(function () { return null; });
      })
      .then(function () {
        if (person) pushNotify({ type: "assignment", closure_id: c.id, account_id: person.id });
        if (msg) msg.textContent = person ? "Assigned to " + person.email + ". They were alerted." : "Assignment removed.";
        return loadClosures();
      })
      .catch(function (err) {
        var m = err && err.message ? err.message : String(err);
        if (/42703/i.test(m)) m = "Assignment needs one more database update \u2014 run supabase/migrations/20261249_closure_assignment.sql in the Supabase SQL editor.";
        if (msg) msg.textContent = "Could not assign: " + m;
      });
  }
  function openAssignPanel(c, row) {
    var old = document.getElementById("pcAssignPanel");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var panel = document.createElement("div");
    panel.id = "pcAssignPanel";
    panel.className = "rpc-assign";
    var note = document.createElement("div");
    note.className = "rpc-assign-note";
    note.textContent = "Assign this closure to a tech at Track Source. They get an alert in the app and a phone notification.";
    panel.appendChild(note);
    loadPeople().then(function (list) {
      if (!list.length) {
        var none = document.createElement("div");
        none.className = "rpc-assign-note";
        none.textContent = "No Track Source techs found yet. Make sure each tech's account has the company set to Track Source.";
        panel.appendChild(none);
      }
      list.forEach(function (p) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "rbc-btn-small";
        b.textContent = p.email;
        b.addEventListener("click", function () {
          if (panel.parentNode) panel.parentNode.removeChild(panel);
          assignClosure(c, p);
        });
        panel.appendChild(b);
      });
      if (c.assigned_to) {
        var un = document.createElement("button");
        un.type = "button";
        un.className = "rbc-btn-small";
        un.textContent = "Remove assignment";
        un.addEventListener("click", function () {
          if (panel.parentNode) panel.parentNode.removeChild(panel);
          assignClosure(c, null);
        });
        panel.appendChild(un);
      }
    });
    if (row && row.parentNode) row.parentNode.insertBefore(panel, row.nextSibling);
  }

  // ── Alert targets (who gets flagged when you post) ──
  function targetLabel(t) {
    var kind = t.account_type === "agency" ? "Agency" : t.account_type === "office" ? "Railroad office" : t.account_type === "supervisor" ? "Rail supervisor" : "Closure company";
    return t.email + " · " + kind + (t.is_admin ? " (admin)" : "") + (t.group_name ? " \u00b7 " + t.group_name : "");
  }
  function loadNotifyTargets() {
    var box = document.getElementById("pcNotifyNote");
    if (!box || notifyTargets) return;
    api("rpc/notify_targets", "POST", {}).then(function (rows) {
      notifyTargets = Array.isArray(rows) ? rows : [];
      renderNotifyList();
    }).catch(function () {
      box.textContent = "Could not load the people list. Run the supervisors and alerts migration in Supabase.";
    });
  }
  function renderNotifyList() {
    var note = document.getElementById("pcNotifyNote");
    if (!note) return;
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    var me = cur && cur.account ? cur.account.id : "";
    var n = (notifyTargets || []).filter(function (t) { return t.notify_closures && t.id !== me; }).length;
    note.textContent = n
      ? n + (n === 1 ? " person is" : " people are") + " set up for closure notifications and will be notified automatically when you post."
      : "No one is set up for closure notifications yet. An admin turns people on under Account \u2192 Manage users.";
  }
  function autoNotifyIds() {
    var cur = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
    var me = cur && cur.account ? cur.account.id : "";
    var ensure = notifyTargets
      ? Promise.resolve(notifyTargets)
      : api("rpc/notify_targets", "POST", {}).then(function (rows) {
          notifyTargets = Array.isArray(rows) ? rows : [];
          return notifyTargets;
        }).catch(function () { return []; });
    return ensure.then(function (rows) {
      return (rows || []).filter(function (t) { return t.notify_closures && t.id !== me; }).map(function (t) { return t.id; });
    });
  }

  // ── Formatting ──
  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  }
  function fmtDateTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function fmtDuration(c) {
    var ms = new Date(c.closure_end).getTime() - new Date(c.closure_start).getTime();
    if (!(ms > 0)) return "";
    var h = Math.round(ms / 3600000);
    if (h < 1) return Math.max(1, Math.round(ms / 60000)) + " minutes";
    if (h < 24) return h + " hour" + (h === 1 ? "" : "s");
    var days = Math.round(h / 24 * 10) / 10;
    return days + " day" + (days === 1 ? "" : "s");
  }
  function permitLabel(v) {
    return v === "approved" ? "Approved" : v === "requested" ? "Requested" : "Not requested yet";
  }
  function roadLabel(c) {
    return (c.road_name && String(c.road_name).trim()) || ("DOT #" + c.dot_number);
  }
  function roadTypeText(c) {
    return c.road_type === "state" ? "State highway" : "County / local road";
  }
  function stateOf(c) {
    if (!c) return "scheduled";
    if (c.status === "cancelled") return "cancelled";
    if (c.status === "completed" || c.reopened_at) return "reopened";
    var now = Date.now();
    var s = new Date(c.closure_start).getTime();
    var e = new Date(c.closure_end).getTime();
    if (now < s) return "scheduled";
    if (now <= e) return "closed";
    return "overdue";
  }
  function statusLine(c) {
    var st = stateOf(c);
    var detour = c.detour ? " · Detour: " + c.detour : "";
    if (st === "reopened") return "✅ Reopened " + fmtDateTime(c.reopened_at) + detour;
    if (st === "scheduled") return "🗓 Scheduled · closes " + fmtDateTime(c.closure_start) + " · reopens " + fmtDateTime(c.closure_end) + detour;
    if (st === "closed") return "🚧 Closed now · expected reopen " + fmtDateTime(c.closure_end) + detour;
    return "⚠️ Past expected reopen (" + fmtDateTime(c.closure_end) + ") — mark reopened when clear" + detour;
  }

  // ── Road type from the crossing's road name ──
  // "LA 423", "TX 6", "US 61", "State Route 10" -> state highway.
  // "CR 12", "Parish Rd", "County Road 5", "Main St" -> county / local.
  function classifyRoad(roadName) {
    var raw = String(roadName == null ? "" : roadName).trim();
    var s = raw.toUpperCase().replace(/[.\-]/g, " ").replace(/\s+/g, " ");
    if (!s) return { type: "", road: "" };
    if (/^U ?S ?(HWY|HIGHWAY|ROUTE|RT|RTE)? ?\d/.test(s)) return { type: "state", road: raw };
    if (/^(STATE (ROUTE|RD|ROAD|HWY|HIGHWAY)|SR|S R|ST|RT) ?\d/.test(s)) return { type: "state", road: raw };
    if (/^(FM|RM) ?\d/.test(s)) return { type: "state", road: raw };
    if (/^(CR|C R|CO RD|CO ROAD|COUNTY|PARISH|PR|P R|TWP|TOWNSHIP|RURAL ROUTE|RR) ?\d/.test(s)) return { type: "county", road: raw };
    if (/^(COUNTY|PARISH) (RD|ROAD|ROUTE)/.test(s)) return { type: "county", road: raw };
    var m = /^([A-Z]{2}) ?(\d{1,4})\b/.exec(s);
    if (m && !/^(CR|CO|PR|SR|ST|RR|FM|RM|US|TWP)$/.test(m[1])) return { type: "state", road: raw };
    if (/^(HIGHWAY|HWY) ?\d/.test(s)) return { type: "", road: raw };
    return { type: "county", road: raw };
  }

  // ── Crossing info helpers (nearby picker) ──
  function cleanText(v) {
    var s = String(v == null ? "" : v).trim();
    if (!s) return "";
    if (s.indexOf(String.fromCharCode(92)) !== -1 || s.charAt(0) === "#") return "";
    var letters = s.toLowerCase().replace(/[^a-z]/g, "");
    if (letters === "na" || letters === "none" || letters === "unknown" || letters === "null") return "";
    return s;
  }
  function titleCase(v) {
    var s = cleanText(v).toLowerCase();
    var out = "";
    for (var i = 0; i < s.length; i++) out += (i === 0 || s.charAt(i - 1) === " ") ? s.charAt(i).toUpperCase() : s.charAt(i);
    return out;
  }
  function infoFromRow(row) {
    if (!row) return null;
    var road = cleanText(row.road_name);
    var city = cleanText(row.city);
    var state = titleCase(row.state);
    var railroad = cleanText(row.railroad) || cleanText(row.railroad_abreviation);
    var lat = row.latitude == null || row.latitude === "" ? null : Number(row.latitude);
    var lon = row.longitude == null || row.longitude === "" ? null : Number(row.longitude);
    if (!road && !city && !railroad) return null;
    return {
      road: road, city: city, state: state, railroad: railroad,
      lat: lat == null || isNaN(lat) ? null : lat, lon: lon == null || isNaN(lon) ? null : lon
    };
  }
  function placeText(info) {
    if (!info) return "";
    var place = [info.city, info.state].filter(Boolean).join(", ");
    return [info.road, place].filter(Boolean).join(" · ");
  }
  function dotLine(dot, info, fallbackRailroad) {
    var clean = normalizeDot(dot);
    var parts = ["DOT #" + clean];
    var railroad = info && info.railroad ? info.railroad : cleanText(fallbackRailroad);
    if (railroad) parts.push(railroad);
    return parts.join(" · ");
  }
  function haversineMiles(lat1, lon1, lat2, lon2) {
    var R = 3958.8;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  function fetchNearby(lat, lon) {
    var radii = [0.05, 0.15, 0.4, 1.0];
    function attempt(i) {
      var d = radii[i];
      var lonD = d / Math.max(0.2, Math.cos(lat * Math.PI / 180));
      var path = "railroads?select=" + INFO_SELECT +
        "&latitude=gte." + (lat - d).toFixed(5) + "&latitude=lte." + (lat + d).toFixed(5) +
        "&longitude=gte." + (lon - lonD).toFixed(5) + "&longitude=lte." + (lon + lonD).toFixed(5) +
        "&limit=400";
      return api(path).then(function (rows) {
        rows = Array.isArray(rows) ? rows : [];
        if (rows.length >= 8 || i === radii.length - 1) return rows;
        return attempt(i + 1);
      }).catch(function () {
        return i === radii.length - 1 ? [] : attempt(i + 1);
      });
    }
    return attempt(0).then(function (rows) {
      var items = [];
      rows.forEach(function (r) {
        var info = infoFromRow(r);
        if (!info || info.lat == null || info.lon == null) return;
        var dot = normalizeDot(r.dot_number);
        if (!dot) return;
        items.push({ dot: dot, info: info, lat: info.lat, lon: info.lon, miles: haversineMiles(lat, lon, info.lat, info.lon) });
      });
      items.sort(function (a, b) { return a.miles - b.miles; });
      return items.slice(0, 8);
    });
  }
  function renderNearList() {
    var listEl = document.getElementById("pcNearList");
    var statusEl = document.getElementById("pcNearStatus");
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!near.items.length) {
      if (statusEl) statusEl.textContent = "No crossings found near your location.";
      return;
    }
    if (statusEl) statusEl.textContent = "Tap the crossing you are at to select it.";
    near.items.forEach(function (item, idx) {
      var row = document.createElement("button");
      row.type = "button";
      row.className = "rbc-near-row";
      var num = document.createElement("span");
      num.className = "rbc-near-num";
      num.textContent = String(idx + 1);
      var wrap = document.createElement("span");
      wrap.className = "rbc-near-row-info";
      var t = document.createElement("span");
      t.className = "rbc-near-row-title";
      t.textContent = placeText(item.info) || ("Crossing " + item.dot);
      var m = document.createElement("span");
      m.className = "rbc-near-row-meta";
      m.textContent = dotLine(item.dot, item.info);
      wrap.appendChild(t);
      wrap.appendChild(m);
      var dist = document.createElement("span");
      dist.className = "rbc-near-row-dist";
      dist.textContent = item.miles < 0.1 ? Math.round(item.miles * 5280) + " ft" : item.miles.toFixed(1) + " mi";
      row.appendChild(num);
      row.appendChild(wrap);
      row.appendChild(dist);
      row.addEventListener("click", function () { selectNear(item); });
      listEl.appendChild(row);
    });
  }
  function selectNear(item) {
    var dotEl = document.getElementById("pcDot");
    if (dotEl) dotEl.value = item.dot;
    infoCache[item.dot] = item.info;
    roadTypeAuto = true;
    renderFormInfo();
  }
  function openNearPicker() {
    var nearEl = document.getElementById("pcNear");
    var statusEl = document.getElementById("pcNearStatus");
    var btn = document.getElementById("pcNearBtn");
    if (!nearEl || !statusEl) return;
    nearEl.hidden = false;
    if (!navigator.geolocation) {
      statusEl.textContent = "Location is not available on this device.";
      return;
    }
    if (near.loading) return;
    near.loading = true;
    if (btn) { btn.disabled = true; btn.textContent = "📍 Finding crossings near you…"; }
    statusEl.textContent = "Getting your location…";
    navigator.geolocation.getCurrentPosition(function (pos) {
      statusEl.textContent = "Looking up nearby crossings…";
      fetchNearby(pos.coords.latitude, pos.coords.longitude).then(function (items) {
        near.loading = false;
        if (btn) { btn.disabled = false; btn.textContent = "📍 Refresh crossings near me"; }
        near.items = items;
        renderNearList();
      }).catch(function (err) {
        near.loading = false;
        if (btn) { btn.disabled = false; btn.textContent = "📍 Find crossings near me"; }
        statusEl.textContent = "Could not look up nearby crossings: " + err.message;
      });
    }, function (err) {
      near.loading = false;
      if (btn) { btn.disabled = false; btn.textContent = "📍 Find crossings near me"; }
      statusEl.textContent = err && err.code === 1
        ? "Location permission was denied. Allow location access and try again."
        : "Could not get your location. Try again in a moment.";
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  // ── Crossing lookup ──
  function lookupInfo(dot) {
    var clean = normalizeDot(dot);
    if (!clean) return Promise.resolve(null);
    if (window.RBC && typeof window.RBC.info === "function") {
      return window.RBC.info(clean).then(function (info) {
        infoCache[clean] = info || null;
        return info || null;
      }).catch(function () { infoCache[clean] = null; return null; });
    }
    return Promise.resolve(null);
  }

  function renderFormInfo() {
    var el = document.getElementById("pcInfo");
    var dotEl = document.getElementById("pcDot");
    if (!el || !dotEl) return;
    var dot = normalizeDot(dotEl.value);
    el.innerHTML = "";
    el.className = "rbc-info";
    if (dot.length < 3) { updateMapBtn(null); updateRoadTypeHint(); return; }
    if (infoCache[dot] === undefined) {
      el.className = "rbc-info rbc-info-loading";
      updateMapBtn(null);
      el.textContent = "Looking up crossing…";
      lookupInfo(dot).then(function () {
        if (normalizeDot(dotEl.value) === dot) renderFormInfo();
      });
      return;
    }
    var info = infoCache[dot];
    if (!info) {
      el.className = "rbc-info rbc-info-missing";
      el.textContent = "No crossing found for DOT #" + dot + ". Check the number — you can still post it if you're sure.";
      updateMapBtn(null);
      updateRoadTypeHint();
      return;
    }
    var place = document.createElement("div");
    place.className = "rbc-info-place";
    place.textContent = placeText(info) || ("Crossing " + dot);
    el.appendChild(place);
    var detail = document.createElement("div");
    detail.className = "rbc-info-detail";
    detail.textContent = dotLine(dot, info);
    el.appendChild(detail);
    var existing = closures.filter(function (c) {
      var st = stateOf(c);
      return normalizeDot(c.dot_number) === dot && st !== "reopened" && st !== "cancelled";
    })[0];
    if (existing) {
      var stEl = document.createElement("div");
      stEl.className = "rbc-info-status";
      stEl.textContent = "⛔ Already posted: " + statusLine(existing);
      el.appendChild(stEl);
    }
    updateMapBtn(info);
    updateRoadTypeHint();
  }

  function updateMapBtn(info) {
    var btn = document.getElementById("pcMapBtn");
    if (!btn) return;
    btn.hidden = !(info && info.lat != null && info.lon != null);
  }

  function updateRoadTypeHint() {
    var dotEl = document.getElementById("pcDot");
    var typeEl = document.getElementById("pcRoadType");
    var hintEl = document.getElementById("pcRoadTypeHint");
    var stateFields = document.getElementById("pcStateFields");
    var notifiedLabel = document.getElementById("pcNotifiedLabel");
    if (!typeEl) return;
    var dot = normalizeDot(dotEl ? dotEl.value : "");
    var info = infoCache[dot] || null;
    var road = info && info.road ? info.road : "";
    var detected = classifyRoad(road);
    if (roadTypeAuto) typeEl.value = detected.type || "";
    var type = typeEl.value;
    if (stateFields) stateFields.hidden = type !== "state";
    if (notifiedLabel) {
      notifiedLabel.textContent = type === "state"
        ? "Date the state highway department was notified"
        : "Date the county official was notified (optional)";
    }
    if (hintEl) {
      var bits = [];
      if (road && detected.type) {
        bits.push("Detected from road name: " + road + " — " + (detected.type === "state" ? "state highway" : "county / local road") + ".");
      }
      if (type === "state") bits.push("State highways need a permit and a 30-day notice to the state highway department before closing.");
      else if (type === "county") bits.push("Notify the county official of the closing date, duration and detour — and let them know when it reopens.");
      else bits.push("Choose the road type.");
      hintEl.textContent = bits.join(" ");
    }
    update30DayHint();
    updateCountyBlock();
  }

  // ── County / road-authority contact (who to call before closing) ──
  var COUNTY_TABLE = "county_contacts";
  var FCC_AREA_URL = "https://geo.fcc.gov/api/census/area";
  var countyByDot = {};   // dot -> { loading, county }
  var contactByFips = {}; // fips -> { loading, row }
  var countyOpen = false;

  function fetchCounty(info) {
    return fetch(FCC_AREA_URL + "?lat=" + encodeURIComponent(info.lat) + "&lon=" + encodeURIComponent(info.lon) + "&format=json")
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (json) {
        var r = json && json.results && json.results[0];
        if (!r) return null;
        return {
          fips: r.county_fips, name: r.county_name, state: r.state_code,
          stateFips: r.state_fips, stateName: r.state_name
        };
      });
  }

  function fetchContact(fips) {
    return api(COUNTY_TABLE + "?select=*&fips=eq." + encodeURIComponent(fips) + "&limit=1")
      .then(function (rows) { return rows && rows[0] ? rows[0] : null; });
  }

  function telHref(phone) {
    return "tel:" + String(phone || "").replace(/[^0-9+]/g, "");
  }

  function updateCountyBlock() {
    var el = document.getElementById("pcCounty");
    if (!el) return;
    var dotEl = document.getElementById("pcDot");
    var typeEl = document.getElementById("pcRoadType");
    var dot = normalizeDot(dotEl ? dotEl.value : "");
    var info = infoCache[dot] || null;
    var type = typeEl ? typeEl.value : "";
    el.innerHTML = "";
    el.hidden = true;
    if (!info || info.lat == null || info.lon == null) return;

    var loc = countyByDot[dot];
    if (!loc) {
      countyByDot[dot] = { loading: true };
      fetchCounty(info).then(function (c) {
        countyByDot[dot] = { loading: false, county: c || null };
        updateCountyBlock();
      }).catch(function () {
        countyByDot[dot] = { loading: false, county: null };
        updateCountyBlock();
      });
      return;
    }
    if (loc.loading) return;
    var county = loc.county;
    if (!county) return;

    var isState = type === "state";
    var fips = isState ? ("S" + county.stateFips) : county.fips;

    var placeEl = document.createElement("div");
    placeEl.className = "rpc-county-place";
    placeEl.textContent = "📍 " + county.name + ", " + county.state;
    el.appendChild(placeEl);
    el.hidden = false;

    if (!type) {
      var pick = document.createElement("div");
      pick.className = "rpc-county-missing";
      pick.textContent = "Choose the road type to see who to call before closing.";
      el.appendChild(pick);
      return;
    }

    var cached = contactByFips[fips];
    if (!cached) {
      contactByFips[fips] = { loading: true };
      fetchContact(fips).then(function (row) {
        contactByFips[fips] = { loading: false, row: row || null };
        updateCountyBlock();
      }).catch(function () {
        contactByFips[fips] = { loading: false, row: null };
        updateCountyBlock();
      });
    }
    if (!contactByFips[fips] || contactByFips[fips].loading) {
      var wait = document.createElement("div");
      wait.className = "rpc-county-missing";
      wait.textContent = "Looking up who to call…";
      el.appendChild(wait);
      return;
    }

    var contact = contactByFips[fips].row;
    if (contact && contact.phone) {
      var officeEl = document.createElement("div");
      officeEl.className = "rpc-county-office";
      officeEl.textContent = "Call " + (contact.office || (isState ? county.stateName + " state highway department" : county.name + " road department"));
      el.appendChild(officeEl);
      var callEl = document.createElement("div");
      callEl.className = "rpc-county-call";
      var tel = document.createElement("a");
      tel.href = telHref(contact.phone);
      tel.textContent = "📞 " + contact.phone;
      callEl.appendChild(tel);
      el.appendChild(callEl);
      if (contact.dispatch_phone) {
        var dispOffice = document.createElement("div");
        dispOffice.className = "rpc-county-office";
        dispOffice.textContent = "Non-emergency dispatch — " + (contact.county_name || county.name) + " Sheriff's Office";
        el.appendChild(dispOffice);
        var dispCall = document.createElement("div");
        dispCall.className = "rpc-county-call";
        var dispTel = document.createElement("a");
        dispTel.href = telHref(contact.dispatch_phone);
        dispTel.textContent = "📞 " + contact.dispatch_phone;
        dispCall.appendChild(dispTel);
        el.appendChild(dispCall);
      }
      var srcUrl = contact.source_url || contact.website || "";
      if (srcUrl) {
        var note = document.createElement("div");
        note.className = "rpc-county-note";
        var srcLink = document.createElement("a");
        srcLink.href = srcUrl;
        srcLink.target = "_blank";
        srcLink.rel = "noopener";
        srcLink.textContent = "Official page";
        note.appendChild(srcLink);
        note.appendChild(document.createTextNode(" · confirm before closing"));
        el.appendChild(note);
      }
      return;
    }

    var miss = document.createElement("div");
    miss.className = "rpc-county-missing";
    miss.textContent = isState
      ? "No number on file yet for the " + county.stateName + " state highway department."
      : "No number on file yet for " + county.name + ".";
    el.appendChild(miss);

    var actions = document.createElement("div");
    actions.className = "rpc-county-actions";
    var search = document.createElement("a");
    search.className = "rpc-county-link";
    search.target = "_blank";
    search.rel = "noopener";
    search.href = "https://www.google.com/search?q=" + encodeURIComponent(
      isState ? county.stateName + " DOT permits road closure phone" : county.name + " " + county.state + " road department phone"
    );
    search.textContent = "Look up the number →";
    actions.appendChild(search);
    if (canPost()) {
      var addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "rpc-county-link";
      addBtn.textContent = countyOpen ? "Cancel" : "＋ Add this number";
      addBtn.addEventListener("click", function () { countyOpen = !countyOpen; updateCountyBlock(); });
      actions.appendChild(addBtn);
    }
    el.appendChild(actions);

    if (countyOpen && canPost()) el.appendChild(buildCountyForm(county, fips, isState));
  }

  function buildCountyForm(county, fips, isState) {
    var form = document.createElement("div");
    form.className = "rpc-county-add";
    var office = document.createElement("input");
    office.type = "text";
    office.maxLength = 80;
    office.placeholder = isState ? "Office, e.g. " + county.stateName + " DOT permits" : "Office, e.g. " + county.name + " Road Department";
    var phone = document.createElement("input");
    phone.type = "tel";
    phone.maxLength = 40;
    phone.placeholder = "Phone, e.g. (225) 555-0100";
    var save = document.createElement("button");
    save.type = "button";
    save.textContent = "Save number";
    var msg = document.createElement("div");
    msg.className = "rpc-county-note";
    save.addEventListener("click", function () {
      var ph = phone.value.trim();
      var of = office.value.trim();
      if (!ph) { msg.textContent = "Enter the phone number first."; return; }
      save.disabled = true;
      msg.textContent = "Saving…";
      api(COUNTY_TABLE, "POST", [{
        fips: fips,
        county_name: isState ? county.stateName + " DOT" : county.name,
        state: county.state,
        office: of,
        phone: ph
      }], "return=representation").then(function (saved) {
        contactByFips[fips] = { loading: false, row: saved && saved[0] ? saved[0] : { office: of, phone: ph } };
        countyOpen = false;
        updateCountyBlock();
      }).catch(function (err) {
        save.disabled = false;
        msg.textContent = "Could not save: " + err.message;
      });
    });
    form.appendChild(office);
    form.appendChild(phone);
    form.appendChild(save);
    form.appendChild(msg);
    return form;
  }

  function update30DayHint() {
    var el = document.getElementById("pc30day");
    if (!el) return;
    var typeEl = document.getElementById("pcRoadType");
    var type = typeEl ? typeEl.value : "";
    var notifiedEl = document.getElementById("pcNotified");
    var startEl = document.getElementById("pcStart");
    var notified = notifiedEl ? notifiedEl.value : "";
    var startVal = startEl ? startEl.value : "";
    el.textContent = "";
    el.className = "rpc-hint rpc-hint-warn";
    if (type !== "state") return;
    if (!notified) {
      el.textContent = "Enter the date the state highway department was notified — the 30-day notice starts then.";
      return;
    }
    var earliest = new Date(notified + "T00:00:00");
    earliest.setDate(earliest.getDate() + NOTICE_DAYS);
    if (!startVal) {
      el.textContent = "30-day notice: earliest the road may close is " + fmtDate(earliest.toISOString()) + ".";
      return;
    }
    var startDate = new Date(startVal);
    if (startDate < earliest) {
      var daysShort = Math.ceil((earliest.getTime() - startDate.getTime()) / 86400000);
      el.textContent = "30-day notice not met — closing " + daysShort + " day" + (daysShort === 1 ? "" : "s") + " early. Earliest legal close: " + fmtDate(earliest.toISOString()) + ".";
    } else {
      el.className = "rpc-hint rpc-hint-ok";
      el.textContent = "30-day notice met — earliest close date is " + fmtDate(earliest.toISOString()) + ".";
    }
  }

  // ── Notices ──
  function closureSubject(c) {
    var isState = c.road_type === "state";
    return (isState ? "Road closure notice (state highway): " : "Road closure notice: ") + roadLabel(c) + " — DOT #" + c.dot_number + ", " + fmtDate(c.closure_start) + " - " + fmtDate(c.closure_end);
  }
  function reopenSubject(c) {
    return "Road reopened: " + roadLabel(c) + " — DOT #" + c.dot_number;
  }
  function closureNotice(c) {
    var isState = c.road_type === "state";
    var lines = [];
    lines.push(isState ? "NOTICE OF ROAD CLOSURE — STATE HIGHWAY" : "NOTICE OF ROAD CLOSURE — COUNTY / LOCAL ROAD");
    lines.push("");
    lines.push("Road: " + roadLabel(c));
    lines.push("Railroad crossing: DOT #" + c.dot_number + (c.railroad ? " (" + c.railroad + ")" : ""));
    if (c.city || c.state) lines.push("Location: " + [c.city, c.state].filter(Boolean).join(", "));
    lines.push("Closure begins: " + fmtDateTime(c.closure_start));
    lines.push("Expected to reopen: " + fmtDateTime(c.closure_end) + " (about " + fmtDuration(c) + ")");
    lines.push("Detour: " + (c.detour || "Follow posted detour signs"));
    if (c.tcp) {
      var tcpItems = Array.isArray(c.tcp.items) ? c.tcp.items : [];
      if (tcpItems.length) lines.push("Traffic control plan (TCP): " + tcpItems.join("; "));
      if (c.tcp.notes) lines.push("TCP notes: " + c.tcp.notes);
    }
    if (isState) lines.push("Permit status: " + permitLabel(c.permit_status));
    if (c.notified_at) {
      lines.push((isState ? "State highway department notified: " : "County official notified: ") + fmtDate(c.notified_at));
    }
    if (c.contact_name || c.contact_phone) {
      lines.push("Contact: " + [c.contact_name, c.contact_phone].filter(Boolean).join(" - "));
    }
    lines.push("");
    lines.push("Posted in the Railroad Crossings App.");
    return lines.join("\n");
  }
  function reopenNotice(c) {
    var lines = [];
    lines.push("NOTICE — ROAD REOPENED");
    lines.push("");
    lines.push("The railroad crossing at " + roadLabel(c) + " (DOT #" + c.dot_number + (c.railroad ? ", " + c.railroad : "") + ") is back open to traffic.");
    lines.push("Reopened: " + fmtDateTime(c.reopened_at || new Date().toISOString()));
    lines.push("");
    lines.push("Posted in the Railroad Crossings App.");
    return lines.join("\n");
  }

  function showNotice(text, subject, title) {
    currentNotice = { text: text, subject: subject || "Road closure notice" };
    var ta = document.getElementById("pcNoticeText");
    var wrap = document.getElementById("pcNoticeWrap");
    var t = document.getElementById("pcNoticeTitle");
    if (t) t.textContent = title || "Notice";
    if (ta) ta.value = text;
    if (wrap) {
      wrap.hidden = false;
      if (wrap.scrollIntoView) { try { wrap.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) {} }
    }
  }
  function legacyCopy(ta) {
    try { ta.focus(); ta.select(); document.execCommand("copy"); } catch (e) {}
  }
  function copyNotice() {
    var ta = document.getElementById("pcNoticeText");
    var msg = document.getElementById("pcFormMsg");
    if (!ta || !ta.value) return;
    function done() { if (msg) msg.textContent = "Notice copied."; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(done).catch(function () { legacyCopy(ta); done(); });
    } else {
      legacyCopy(ta);
      done();
    }
  }
  function emailNotice() {
    if (!currentNotice.text) return;
    window.location.href = "mailto:?subject=" + encodeURIComponent(currentNotice.subject || "Road closure notice") + "&body=" + encodeURIComponent(currentNotice.text);
  }

  // ── Posting ──
  function trimVal(id, max) {
    var el = document.getElementById(id);
    var v = el ? String(el.value || "").trim() : "";
    return v ? v.slice(0, max) : null;
  }
  var TCP_ITEMS = [
    ["pcTcpSigns", "Road closed and detour signs posted"],
    ["pcTcpBarricades", "Barricades and warning devices in place"],
    ["pcTcpFlaggers", "Flaggers / traffic control on site"],
    ["pcTcpDetour", "Detour route marked and posted"],
    ["pcTcpEmergency", "Emergency vehicle access maintained"]
  ];
  function readTcp() {
    var items = [];
    TCP_ITEMS.forEach(function (it) {
      var el = document.getElementById(it[0]);
      if (el && el.checked) items.push(it[1]);
    });
    var notes = trimVal("pcTcpNotes", 300);
    if (!items.length && !notes) return null;
    return { items: items, notes: notes || "" };
  }
  function tcpLine(tcp) {
    if (!tcp) return "";
    var n = Array.isArray(tcp.items) ? tcp.items.length : 0;
    return "TCP: " + n + " of " + TCP_ITEMS.length + " items" + (tcp.notes ? " \u2014 " + tcp.notes : "");
  }
  function growDetour() {
    var el = document.getElementById("pcDetour");
    if (!el || el.tagName !== "TEXTAREA") return;
    el.style.height = "auto";
    el.style.height = Math.max(el.scrollHeight, 84) + "px";
  }
  function resetForm() {
    ["pcDot", "pcNotified", "pcStart", "pcEnd", "pcDetour", "pcContactName", "pcContactPhone"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = "";
    });
    growDetour();
    var tcpNotes = document.getElementById("pcTcpNotes");
    if (tcpNotes) tcpNotes.value = "";
    TCP_ITEMS.forEach(function (it) {
      var el = document.getElementById(it[0]);
      if (el) el.checked = false;
    });
    var typeEl = document.getElementById("pcRoadType");
    if (typeEl) typeEl.value = "";
    roadTypeAuto = true;
    countyOpen = false;
    var permit = document.getElementById("pcPermit");
    if (permit) permit.value = "not_requested";
    near.items = [];
    var nearEl = document.getElementById("pcNear");
    if (nearEl) nearEl.hidden = true;
    var nearList = document.getElementById("pcNearList");
    if (nearList) nearList.innerHTML = "";
    var nearStatus = document.getElementById("pcNearStatus");
    if (nearStatus) nearStatus.textContent = "";
    renderFormInfo();
    updateRoadTypeHint();
  }
  function handleSubmit(e) {
    e.preventDefault();
    var msg = document.getElementById("pcFormMsg");
    if (!canPost()) {
      if (msg) msg.textContent = "Only approved closure companies, state or county agencies and railroad supervisors can post closures.";
      renderPostGate();
      return;
    }
    var dotEl = document.getElementById("pcDot");
    var dot = normalizeDot(dotEl ? dotEl.value : "");
    if (dot.length < 3 || dot.length > 20) { if (msg) msg.textContent = "Enter a valid DOT number first."; return; }
    var typeEl = document.getElementById("pcRoadType");
    var roadType = typeEl ? typeEl.value : "";
    if (roadType !== "state" && roadType !== "county") { if (msg) msg.textContent = "Choose the road type (state highway or county / local road)."; return; }
    var startVal = document.getElementById("pcStart").value;
    var endVal = document.getElementById("pcEnd").value;
    if (!startVal || !endVal) { if (msg) msg.textContent = "Enter when the closure starts and when it is expected to reopen."; return; }
    var start = new Date(startVal);
    var end = new Date(endVal);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) { if (msg) msg.textContent = "The reopen time must be after the closure starts."; return; }
    var notifiedVal = document.getElementById("pcNotified").value;
    if (roadType === "state" && notifiedVal) {
      var earliest = new Date(notifiedVal + "T00:00:00");
      earliest.setDate(earliest.getDate() + NOTICE_DAYS);
      if (start < earliest) {
        var ok = window.confirm("30-day notice not met. Earliest the road may close is " + fmtDate(earliest.toISOString()) + ". Post the closure anyway?");
        if (!ok) return;
      }
    }
    if (msg) msg.textContent = "Posting closure…";
    var ready = infoCache[dot] === undefined ? lookupInfo(dot) : Promise.resolve(infoCache[dot]);
    Promise.all([ready, autoNotifyIds()]).then(function (both) {
      var info = both[0];
      var notifyIds = both[1];
      var row = {
        dot_number: dot,
        road_name: (info && info.road) || "",
        city: (info && info.city) || "",
        state: (info && info.state) || "",
        railroad: (info && info.railroad) || "",
        subdivision: (info && info.subdivision) || "",
        milepost: (info && info.milepost) || "",
        lat: info && info.lat != null ? info.lat : null,
        lon: info && info.lon != null ? info.lon : null,
        road_type: roadType,
        closure_start: start.toISOString(),
        closure_end: end.toISOString(),
        notified_at: notifiedVal ? new Date(notifiedVal + "T12:00:00").toISOString() : null,
        permit_status: roadType === "state" ? ((document.getElementById("pcPermit") || {}).value || "not_requested") : "not_needed",
        detour: trimVal("pcDetour", 400),
        contact_name: trimVal("pcContactName", 80),
        contact_phone: trimVal("pcContactPhone", 40),
        status: "active",
        device_id: getDeviceId()
      };
      var tcp = readTcp();
      if (tcp) row.tcp = tcp;
      return api(TABLE + "?select=*", "POST", [row], "return=representation").then(function (rows) {
        var saved = rows && rows[0] ? rows[0] : null;
        var curAcct = window.RCAccounts && window.RCAccounts.current ? window.RCAccounts.current() : null;
        var posterId = curAcct && curAcct.account ? curAcct.account.id : null;
        var alertErr = "";
        var alerting = saved && notifyIds.length
          ? api("closure_alerts", "POST", notifyIds.map(function (id) {
              var a = { closure_id: saved.id, account_id: id };
              if (posterId) a.created_by = posterId;
              return a;
            }), "return=minimal").catch(function (err) {
              alertErr = err && err.message ? err.message : String(err);
              return null;
            })
          : Promise.resolve(null);
        resetForm();
        if (saved) showNotice(closureNotice(saved), closureSubject(saved), "Closure notice");
        if (saved) pushNotify({ type: "closure", closure_id: saved.id });
        return alerting.then(function () {
          if (msg) {
            if (alertErr) msg.textContent = "Closure posted, but the alerts could not be sent: " + alertErr;
            else if (notifyIds.length) msg.textContent = "Closure posted. It now shows on the map for everyone, and " + notifyIds.length + (notifyIds.length === 1 ? " person was" : " people were") + " notified.";
            else msg.textContent = "Closure posted. It now shows on the map for everyone.";
          }
          return loadClosures();
        });
      });
    }).catch(function (err) {
      var m = err && err.message ? err.message : String(err);
      if (/does not exist|42P01/i.test(m)) m = "Closures are not set up yet. Run supabase/migrations/20261220_planned_closures.sql in the Supabase SQL editor.";
      if (/row-level security|42501/i.test(m)) m = "Only approved closure companies and state or county agencies can post closures.";
      if (/42703/i.test(m) && /tcp/i.test(m)) m = "The TCP section needs one more database update \u2014 run supabase/migrations/20261248_tcp.sql in the Supabase SQL editor.";
      if (msg) msg.textContent = "Could not post closure: " + m;
    });
  }

  // ── List & actions ──
  function makeActionBtn(label, fn) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "rbc-btn-small";
    b.textContent = label;
    b.addEventListener("click", fn);
    return b;
  }
  function markReopened(c) {
    var now = new Date().toISOString();
    api(TABLE + "?id=eq." + encodeURIComponent(c.id), "PATCH", { reopened_at: now, status: "completed", updated_at: now }, "return=representation")
      .then(function (rows) {
        var updated = rows && rows[0] ? rows[0] : null;
        var merged = updated || { dot_number: c.dot_number, road_name: c.road_name, railroad: c.railroad, reopened_at: now, status: "completed" };
        showNotice(reopenNotice(merged), reopenSubject(merged), "Reopen notice");
        var msg = document.getElementById("pcFormMsg");
        if (msg) msg.textContent = "Marked reopened. Send the reopen notice to let them know.";
        return loadClosures();
      })
      .catch(function (err) {
        var msg = document.getElementById("pcFormMsg");
        if (msg) msg.textContent = "Could not mark reopened: " + err.message;
      });
  }
  function cancelClosure(c) {
    if (!window.confirm("Cancel this closure? It will be removed from the map.")) return;
    var now = new Date().toISOString();
    api(TABLE + "?id=eq." + encodeURIComponent(c.id), "PATCH", { status: "cancelled", updated_at: now }, "return=representation")
      .then(function () { return loadClosures(); })
      .catch(function (err) {
        var msg = document.getElementById("pcFormMsg");
        if (msg) msg.textContent = "Could not cancel closure: " + err.message;
      });
  }
  function renderList() {
    var listEl = document.getElementById("pcList");
    if (!listEl) return;
    listEl.innerHTML = "";
    if (listMsg) {
      var p = document.createElement("p");
      p.className = "rbc-empty";
      p.textContent = listMsg;
      listEl.appendChild(p);
      return;
    }
    if (canAssign() && !people) loadPeople().then(function () { renderList(); });
    var visible = closures.filter(function (c) { return stateOf(c) !== "cancelled"; });
    if (!visible.length) {
      var empty = document.createElement("p");
      empty.className = "rbc-empty";
      empty.textContent = "No closures posted yet.";
      listEl.appendChild(empty);
      return;
    }
    visible.sort(function (a, b) {
      var ar = stateOf(a) === "reopened" ? 1 : 0;
      var br = stateOf(b) === "reopened" ? 1 : 0;
      if (ar !== br) return ar - br;
      return new Date(a.closure_start) - new Date(b.closure_start);
    });
    visible.forEach(function (c) {
      var st = stateOf(c);
      var row = document.createElement("div");
      row.className = "rbc-row";
      var infoWrap = document.createElement("div");
      infoWrap.className = "rbc-row-info";
      var title = document.createElement("div");
      title.className = "rbc-row-title";
      title.textContent = (c.road_name || ("DOT #" + c.dot_number)) + (c.city || c.state ? " · " + [c.city, c.state].filter(Boolean).join(", ") : "");
      var meta = document.createElement("div");
      meta.className = "rbc-row-meta";
      meta.textContent = dotLine(c.dot_number, { railroad: c.railroad }) + " · " + roadTypeText(c);
      var sub = document.createElement("div");
      sub.className = "rbc-row-sub rpc-state-" + st;
      sub.textContent = statusLine(c);
      infoWrap.appendChild(title);
      infoWrap.appendChild(meta);
      infoWrap.appendChild(sub);
      if (c.tcp) {
        var tcpEl = document.createElement("div");
        tcpEl.className = "rpc-tcp-summary";
        tcpEl.textContent = tcpLine(c.tcp);
        infoWrap.appendChild(tcpEl);
      }
      if (c.assigned_to) {
        var asgEl = document.createElement("div");
        asgEl.className = "rpc-assigned";
        asgEl.textContent = "Assigned: " + assigneeName(c.assigned_to);
        infoWrap.appendChild(asgEl);
      }
      row.appendChild(infoWrap);
      var actions = document.createElement("div");
      actions.className = "rpc-row-actions";
      if (st === "reopened") {
        actions.appendChild(makeActionBtn("Reopen notice", function () { showNotice(reopenNotice(c), reopenSubject(c), "Reopen notice"); }));
      } else {
        actions.appendChild(makeActionBtn("Closure notice", function () { showNotice(closureNotice(c), closureSubject(c), "Closure notice"); }));
        if (canPost()) {
          actions.appendChild(makeActionBtn("Mark reopened", function () { markReopened(c); }));
          actions.appendChild(makeActionBtn("Cancel", function () { cancelClosure(c); }));
        }
        if (canAssign()) {
          actions.appendChild(makeActionBtn(c.assigned_to ? "Reassign" : "Assign tech", function () { openAssignPanel(c, row); }));
        }
      }
      row.appendChild(actions);
      listEl.appendChild(row);
    });
  }

  function loadClosures() {
    var cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
    var path = TABLE + "?select=*&status=neq.cancelled&closure_end=gt." + encodeURIComponent(cutoff) + "&order=closure_start.asc&limit=200";
    return api(path).then(function (rows) {
      closures = Array.isArray(rows) ? rows : [];
      listMsg = "";
      renderList();
      if (typeof window.refreshMapClosureMarkers === "function") window.refreshMapClosureMarkers();
      return closures;
    }).catch(function (err) {
      var m = err && err.message ? err.message : String(err);
      if (/does not exist|42P01/i.test(m)) m = "Closures are not set up yet. Run supabase/migrations/20261220_planned_closures.sql in the Supabase SQL editor.";
      listMsg = "Could not load closures: " + m;
      renderList();
      return closures;
    });
  }

  // ── Detour map picker ──
  var detourMap = { map: null, layer: null, points: [], dot: "" };

  function bearingDeg(lat1, lon1, lat2, lon2) {
    var y = Math.sin((lon2 - lon1) * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180);
    var x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
      Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos((lon2 - lon1) * Math.PI / 180);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function compassName(deg) {
    var names = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
    return names[Math.round(deg / 45) % 8];
  }
  function fmtMiles(mi) {
    if (mi < 0.1) return Math.max(10, Math.round(mi * 5280 / 10) * 10) + " ft";
    return mi.toFixed(1) + " mi";
  }
  function reverseRoad(lat, lon) {
    var url = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&lat=" + lat.toFixed(6) + "&lon=" + lon.toFixed(6);
    return fetch(url, { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d) return "";
        var a = d.address || {};
        return String(a.road || a.pedestrian || a.highway || d.name || "").trim().slice(0, 40);
      })
      .catch(function () { return ""; });
  }

  function openDetourMap() {
    var dotEl = document.getElementById("pcDot");
    var dot = normalizeDot(dotEl ? dotEl.value : "");
    var info = infoCache[dot] || null;
    var overlay = document.getElementById("pcMapOverlay");
    var L = window.L || null;
    if (!info || info.lat == null || info.lon == null || !overlay || !L) return;
    detourMap.dot = dot;
    detourMap.points = [];
    overlay.style.display = "flex";
    var title = document.getElementById("pcMapTitle");
    if (title) title.textContent = "Detour route · " + (info.road || ("DOT #" + dot));
    if (!detourMap.map) {
      detourMap.map = L.map("pcMapCanvas", { zoomControl: true }).setView([info.lat, info.lon], 15);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
      }).addTo(detourMap.map);
      detourMap.layer = L.layerGroup().addTo(detourMap.map);
      detourMap.map.on("click", function (e) { addDetourPoint(e.latlng); });
    }
    detourMap.map.setView([info.lat, info.lon], 15);
    redrawDetour();
    setTimeout(function () { if (detourMap.map) detourMap.map.invalidateSize(); }, 60);
  }
  function closeDetourMap() {
    var overlay = document.getElementById("pcMapOverlay");
    if (overlay) overlay.style.display = "none";
  }
  function addDetourPoint(latlng) {
    detourMap.points.push({ lat: latlng.lat, lng: latlng.lng });
    redrawDetour();
  }
  function redrawDetour() {
    var L = window.L || null;
    if (!L || !detourMap.map || !detourMap.layer) return;
    detourMap.layer.clearLayers();
    var info = infoCache[detourMap.dot] || null;
    if (info && info.lat != null && info.lon != null) {
      L.marker([info.lat, info.lon], {
        keyboard: false,
        zIndexOffset: 1000,
        icon: L.divIcon({ className: "rpc-map-closure-marker", iconSize: [34, 34], iconAnchor: [17, 17], html: '<span class="rpc-map-closure-pin">⛔</span>' })
      }).addTo(detourMap.layer);
    }
    detourMap.points.forEach(function (p) {
      L.circleMarker([p.lat, p.lng], { radius: 6, color: "#fff", weight: 2, fillColor: "#b45309", fillOpacity: 1 }).addTo(detourMap.layer);
    });
    if (detourMap.points.length >= 2) {
      L.polyline(detourMap.points.map(function (p) { return [p.lat, p.lng]; }), { color: "#b45309", weight: 4, opacity: 0.9 }).addTo(detourMap.layer);
    }
    var status = document.getElementById("pcMapStatus");
    if (status) {
      status.textContent = detourMap.points.length === 0
        ? "Tap where the detour leaves the road before the crossing, then each turn, and finish where it rejoins the road after the crossing."
        : detourMap.points.length + " point" + (detourMap.points.length === 1 ? "" : "s") + " · keep tapping each turn, then press Use this route.";
    }
  }
  function turnWord(fromBearing, toBearing) {
    var delta = ((toBearing - fromBearing + 540) % 360) - 180;
    if (Math.abs(delta) < 20) return "continue";
    return delta > 0 ? "right" : "left";
  }
  function turnPhrase(dir, onto) {
    return dir === "continue" ? "continue straight onto " + onto : "turn " + dir + " onto " + onto;
  }
  function buildDetourText(legs, points, info) {
    var road = (info && info.road) || "";
    var cross = { lat: info.lat, lng: info.lon };
    var first = points[0];
    var last = points[points.length - 1];
    var fromSide = compassName(bearingDeg(cross.lat, cross.lng, first.lat, first.lng));
    var approach = bearingDeg(first.lat, first.lng, cross.lat, cross.lng);
    var leave = bearingDeg(cross.lat, cross.lng, last.lat, last.lng);
    var beforeMiles = haversineMiles(first.lat, first.lng, cross.lat, cross.lng);
    var out = [];
    var opening = "Coming from the " + fromSide + (road ? " on " + road : "") + ", " + fmtMiles(beforeMiles) + " before the crossing, ";
    var prev = approach;
    legs.forEach(function (leg, i) {
      var dir = turnWord(prev, leg.bearing);
      var onto = leg.road || (i === 0 ? "the detour road" : "the next road");
      if (i === 0) {
        out.push(opening + turnPhrase(dir, onto) + " and travel " + fmtMiles(leg.miles) + ".");
      } else {
        var phrase = turnPhrase(dir, onto);
        out.push(phrase.charAt(0).toUpperCase() + phrase.slice(1) + " and travel " + fmtMiles(leg.miles) + ".");
      }
      prev = leg.bearing;
    });
    var backDir = turnWord(prev, leave);
    if (backDir === "continue") {
      out.push("Continue straight back onto " + (road || "the original road") + ", detour complete.");
    } else {
      out.push("Take a " + backDir + " back onto " + (road || "the original road") + ", detour complete.");
    }
    return out.join(" ");
  }
  function useDetourRoute() {
    var info = infoCache[detourMap.dot] || null;
    var status = document.getElementById("pcMapStatus");
    if (!info || info.lat == null || info.lon == null) return;
    var pts = detourMap.points.slice();
    if (pts.length < 2) {
      if (status) status.textContent = "Tap where the detour leaves the road, then each turn, and finish where it rejoins the road after the crossing.";
      return;
    }
    var legs = [];
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1];
      var b = pts[i];
      var miles = haversineMiles(a.lat, a.lng, b.lat, b.lng);
      if (miles < 0.02) continue;
      legs.push({
        midLat: (a.lat + b.lat) / 2,
        midLon: (a.lng + b.lng) / 2,
        miles: miles,
        bearing: bearingDeg(a.lat, a.lng, b.lat, b.lng),
        road: ""
      });
    }
    if (!legs.length) {
      if (status) status.textContent = "Those points are too close together — tap farther along the detour.";
      return;
    }
    if (status) status.textContent = "Building directions…";
    var useBtn = document.getElementById("pcMapUse");
    if (useBtn) useBtn.disabled = true;
    var chain = Promise.resolve();
    legs.slice(0, 6).forEach(function (leg, idx) {
      chain = chain.then(function () {
        if (idx > 0) {
          return new Promise(function (res) { setTimeout(res, 1050); }).then(function () { return reverseRoad(leg.midLat, leg.midLon); });
        }
        return reverseRoad(leg.midLat, leg.midLon);
      }).then(function (name) { leg.road = name || ""; });
    });
    chain.then(function () {
      if (useBtn) useBtn.disabled = false;
      var input = document.getElementById("pcDetour");
      if (input) input.value = buildDetourText(legs, pts, info).slice(0, 400);
      growDetour();
      closeDetourMap();
      var msg = document.getElementById("pcFormMsg");
      if (msg) msg.textContent = "Detour directions added — edit the text if you want to change the wording.";
    }).catch(function () {
      if (useBtn) useBtn.disabled = false;
      var input = document.getElementById("pcDetour");
      if (input) input.value = buildDetourText(legs, pts, info).slice(0, 400);
      growDetour();
      closeDetourMap();
    });
  }

  function openModal() {
    var m = document.getElementById("pcModal");
    if (m) m.style.display = "flex";
    renderPostGate();
    loadClosures();
  }
  function closeModal() {
    var m = document.getElementById("pcModal");
    if (m) m.style.display = "none";
  }

  function wire() {
    var btn = document.getElementById("pcBtn");
    if (btn) btn.addEventListener("click", openModal);
    var closeBtn = document.getElementById("pcClose");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    var modal = document.getElementById("pcModal");
    if (modal) modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var overlay = document.getElementById("pcMapOverlay");
      if (overlay && overlay.style.display !== "none") { closeDetourMap(); return; }
      if (modal && modal.style.display !== "none") closeModal();
    });
    var dotInput = document.getElementById("pcDot");
    if (dotInput) {
      var timer = null;
      dotInput.addEventListener("input", function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(renderFormInfo, 350);
      });
      dotInput.addEventListener("change", renderFormInfo);
    }
    var nearBtn = document.getElementById("pcNearBtn");
    if (nearBtn) nearBtn.addEventListener("click", openNearPicker);
    var typeEl = document.getElementById("pcRoadType");
    if (typeEl) typeEl.addEventListener("change", function () { roadTypeAuto = false; updateRoadTypeHint(); });
    ["pcNotified", "pcStart", "pcEnd"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener("input", update30DayHint);
        el.addEventListener("change", update30DayHint);
      }
    });
    var form = document.getElementById("pcForm");
    if (form) form.addEventListener("submit", handleSubmit);
    var detourEl = document.getElementById("pcDetour");
    if (detourEl) detourEl.addEventListener("input", growDetour);
    var mapBtn = document.getElementById("pcMapBtn");
    if (mapBtn) mapBtn.addEventListener("click", openDetourMap);
    var mapClose = document.getElementById("pcMapClose");
    if (mapClose) mapClose.addEventListener("click", closeDetourMap);
    var mapUndo = document.getElementById("pcMapUndo");
    if (mapUndo) mapUndo.addEventListener("click", function () { detourMap.points.pop(); redrawDetour(); });
    var mapClear = document.getElementById("pcMapClear");
    if (mapClear) mapClear.addEventListener("click", function () { detourMap.points = []; redrawDetour(); });
    var mapUse = document.getElementById("pcMapUse");
    if (mapUse) mapUse.addEventListener("click", useDetourRoute);
    var copyBtn = document.getElementById("pcCopyNotice");
    if (copyBtn) copyBtn.addEventListener("click", copyNotice);
    var emailBtn = document.getElementById("pcEmailNotice");
    if (emailBtn) emailBtn.addEventListener("click", emailNotice);
    var gateBtn = document.getElementById("pcGateBtn");
    if (gateBtn) gateBtn.addEventListener("click", function () {
      if (window.RCAccounts && window.RCAccounts.open) window.RCAccounts.open();
    });
    if (window.RCAccounts && window.RCAccounts.onChange) {
      window.RCAccounts.onChange(function () { notifyTargets = null; people = null; renderPostGate(); renderList(); });
    }
    renderPostGate();
  }

  window.RPC = {
    closures: function () { return closures; },
    refresh: loadClosures,
    stateOf: stateOf,
    fmtDateTime: fmtDateTime,
    fmtDate: fmtDate,
    open: openModal
  };

  function start() {
    wire();
    loadClosures();
    try {
      if (new URLSearchParams(window.location.search).get("pc") === "1") openModal();
    } catch (e) {}
    setInterval(function () { if (!document.hidden) loadClosures(); }, POLL_MS);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) loadClosures(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
