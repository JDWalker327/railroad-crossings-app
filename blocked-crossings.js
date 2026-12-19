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

  // ── Crossing insight: road, city, railroad, subdivision, milepost ──
  var INFO_SELECT = "dot_number,road_name,city,state,railroad,railroad_abreviation,subdivision,mile_post_num,latitude,longitude";
  var FRA_CROSSING_API = "https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_Railroad_Grade_Crossings/FeatureServer/0/query";
  var FRA_RAILROAD_NAMES = {
    UP: "Union Pacific", BNSF: "BNSF Railway", CSX: "CSX Transportation", NS: "Norfolk Southern",
    CN: "Canadian National", CPKC: "CPKC", KCS: "Kansas City Southern", FXE: "Ferromex", FEC: "Florida East Coast"
  };
  var infoCache = {};
  var infoPending = {};
  var popupMeta = {};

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
    for (var i = 0; i < s.length; i++) {
      out += (i === 0 || s.charAt(i - 1) === " ") ? s.charAt(i).toUpperCase() : s.charAt(i);
    }
    return out;
  }
  function infoFromRow(row) {
    if (!row) return null;
    var road = cleanText(row.road_name);
    var city = cleanText(row.city);
    var state = titleCase(row.state);
    var railroad = cleanText(row.railroad) || cleanText(row.railroad_abreviation);
    var subdivision = cleanText(row.subdivision);
    var milepost = cleanText(row.mile_post_num == null ? "" : row.mile_post_num);
    var lat = row.latitude == null || row.latitude === "" ? null : Number(row.latitude);
    var lon = row.longitude == null || row.longitude === "" ? null : Number(row.longitude);
    if (!road && !city && !railroad && !subdivision && !milepost) return null;
    return {
      road: road, city: city, state: state, railroad: railroad, subdivision: subdivision, milepost: milepost,
      lat: lat == null || isNaN(lat) ? null : lat, lon: lon == null || isNaN(lon) ? null : lon
    };
  }
  function lookupFraInfo(dot) {
    var params = new URLSearchParams({
      where: "CrossingID='" + normalizeDot(dot) + "'",
      outFields: "CrossingID,RailroadCode,RailroadSubdivision,HighwayName,CITYNAME,STATENAME,RailroadMilepostNumber,LATITUDE,Longitude",
      returnGeometry: "false",
      f: "json"
    });
    return fetch(FRA_CROSSING_API + "?" + params.toString())
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (json) {
        var a = json && json.features && json.features[0] ? json.features[0].attributes : null;
        if (!a) return null;
        var code = cleanText(a.RailroadCode).toUpperCase();
        return infoFromRow({
          road_name: a.HighwayName, city: a.CITYNAME, state: a.STATENAME,
          railroad: FRA_RAILROAD_NAMES[code] || code,
          subdivision: a.RailroadSubdivision, mile_post_num: a.RailroadMilepostNumber,
          latitude: a.LATITUDE, longitude: a.Longitude
        });
      })
      .catch(function () { return null; });
  }
  function lookupCrossingInfo(dot) {
    var clean = normalizeDot(dot);
    if (!clean) return Promise.resolve(null);
    if (infoCache[clean] !== undefined) return Promise.resolve(infoCache[clean]);
    if (infoPending[clean]) return infoPending[clean];
    infoPending[clean] = api("railroads?select=" + INFO_SELECT + "&dot_number=ilike." + encodeURIComponent(clean) + "&limit=1")
      .then(function (rows) { return rows && rows[0] ? infoFromRow(rows[0]) : lookupFraInfo(clean); })
      .catch(function () { return lookupFraInfo(clean); })
      .then(function (info) { infoCache[clean] = info; delete infoPending[clean]; return info; });
    return infoPending[clean];
  }
  function prefetchInfos(dots) {
    var missing = [];
    (dots || []).forEach(function (d) {
      var c = normalizeDot(d);
      if (c && infoCache[c] === undefined && missing.indexOf(c) === -1) missing.push(c);
    });
    if (!missing.length) return;
    var batch = missing.slice(0, 80);
    var list = batch.map(function (d) { return encodeURIComponent(d); }).join(",");
    api("railroads?select=" + INFO_SELECT + "&dot_number=in.(" + list + ")&limit=200")
      .then(function (rows) {
        (rows || []).forEach(function (r) {
          var c = normalizeDot(r.dot_number);
          var info = infoFromRow(r);
          if (c && info) infoCache[c] = info;
        });
      })
      .catch(function () {})
      .then(function () {
        var rest = batch.filter(function (d) { return infoCache[d] === undefined; });
        return Promise.all(rest.slice(0, 5).map(function (d) { return lookupCrossingInfo(d); }));
      })
      .then(function () {
        batch.forEach(function (d) { if (infoCache[d] === undefined) infoCache[d] = null; });
        render();
      });
  }
  function placeText(info) {
    if (!info) return "";
    var place = [info.city, info.state].filter(Boolean).join(", ");
    return [info.road, place].filter(Boolean).join(" · ");
  }
  function detailText(info) {
    if (!info) return "";
    var parts = [];
    if (info.railroad) parts.push(info.railroad);
    if (info.subdivision) parts.push(info.subdivision);
    if (info.milepost) parts.push("MP " + info.milepost);
    return parts.join(" · ");
  }
  function dotLine(dot, info, fallbackRailroad) {
    var clean = normalizeDot(dot);
    var parts = ["DOT #" + clean];
    var railroad = info && info.railroad ? info.railroad : cleanText(fallbackRailroad);
    if (railroad) parts.push(railroad);
    if (info && info.subdivision) parts.push(info.subdivision);
    if (info && info.milepost) parts.push("MP " + info.milepost);
    return parts.join(" · ");
  }
  function savedInfo(s) {
    if (!s || (!s.road && !s.city && !s.railroad)) return null;
    return { road: s.road || "", city: s.city || "", state: s.state || "", railroad: s.railroad || "", subdivision: "", milepost: "" };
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
    var m = meta || {};
    saved.push({
      dot: c,
      railroad: m.railroad ? String(m.railroad) : "",
      road: m.road ? String(m.road) : "",
      city: m.city ? String(m.city) : "",
      state: m.state ? String(m.state) : "",
      lat: m.lat != null ? Number(m.lat) : null,
      lon: m.lon != null ? Number(m.lon) : null
    });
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
      var info = infoCache[s.dot] || savedInfo(s);
      var label = placeText(info) || ("DOT #" + s.dot);
      var rail = info && info.railroad ? info.railroad : s.railroad;
      showBanner("🚧 Train blocking " + label + (rail ? " (" + rail + ")" : "") + " — one of your saved crossings.");
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try { new Notification("Crossing blocked", { body: label + (rail ? " · " + rail : "") + " is reported blocked." }); } catch (e) {}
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

  function makeRow(title, meta, sub, subClass) {
    var row = document.createElement("div");
    row.className = "rbc-row";
    var info = document.createElement("div");
    info.className = "rbc-row-info";
    var t = document.createElement("div");
    t.className = "rbc-row-title";
    t.textContent = title;
    info.appendChild(t);
    if (meta) {
      var m = document.createElement("div");
      m.className = "rbc-row-meta";
      m.textContent = meta;
      info.appendChild(m);
    }
    if (sub) {
      var s = document.createElement("div");
      s.className = "rbc-row-sub" + (subClass ? " " + subClass : "");
      s.textContent = sub;
      info.appendChild(s);
    }
    row.appendChild(info);
    return row;
  }

  function render() {
    var savedEl = document.getElementById("rbcSaved");
    var activeEl = document.getElementById("rbcActive");
    var statusEl = document.getElementById("rbcStatus");
    if (statusEl) statusEl.textContent = statusMsg;
    if (!savedEl || !activeEl) return;

    prefetchInfos(saved.map(function (s) { return s.dot; }).concat(reports.map(function (r) { return r.dot_number; })));

    savedEl.innerHTML = "";
    if (!saved.length) {
      savedEl.innerHTML = '<p class="rbc-empty">No saved crossings yet. Tick "Save this crossing" when you report, or use the Save button on a map popup.</p>';
    } else {
      saved.forEach(function (s) {
        var rep = activeReportFor(s.dot);
        var info = infoCache[s.dot] || savedInfo(s);
        var row = makeRow(
          placeText(info) || ("DOT #" + s.dot + (s.railroad ? " · " + s.railroad : "")),
          dotLine(s.dot, info, s.railroad),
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
        var info = infoCache[rep.dot_number] || null;
        var confirms = rep.confirm_count || 1;
        var sub = "🚧 " + timeAgo(rep.created_at) + " · " + confirms + " confirm" + (confirms === 1 ? "" : "s") + " · " + minsLeft(rep.expires_at);
        if (rep.role === "responder") sub += " · first responder";
        if (rep.note) sub += ' · "' + rep.note + '"';
        var row = makeRow(placeText(info) || ("DOT #" + rep.dot_number + (rep.railroad ? " · " + rep.railroad : "")), dotLine(rep.dot_number, info, rep.railroad), sub, "rbc-blocked");
        row.appendChild(actionButton("Still blocked", function () { confirmReport(rep); }));
        row.appendChild(actionButton("Cleared", function () { clearReport(rep); }));
        activeEl.appendChild(row);
      });
    }

    if (typeof window.refreshMapBlockedMarkers === "function") window.refreshMapBlockedMarkers();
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
    if (nearState.map) { nearState.map.remove(); nearState.map = null; nearState.markers = []; }
  }

  function renderFormInfo() {
    var el = document.getElementById("rbcCrossingInfo");
    var dotEl = document.getElementById("rbcDot");
    if (!el || !dotEl) return;
    var dot = normalizeDot(dotEl.value);
    el.innerHTML = "";
    el.className = "rbc-info";
    if (dot.length < 3) return;
    if (infoCache[dot] === undefined) {
      el.className = "rbc-info rbc-info-loading";
      el.textContent = "Looking up crossing…";
      lookupCrossingInfo(dot).then(function () {
        if (normalizeDot(dotEl.value) === dot) renderFormInfo();
      });
      return;
    }
    var info = infoCache[dot];
    if (!info) {
      el.className = "rbc-info rbc-info-missing";
      el.textContent = "No crossing found for DOT #" + dot + ". Check the number — you can still report it if you're sure.";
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
    var rep = activeReportFor(dot);
    if (rep) {
      var st = document.createElement("div");
      st.className = "rbc-info-status";
      st.textContent = "🚧 Already reported blocked " + timeAgo(rep.created_at) + " · " + minsLeft(rep.expires_at);
      el.appendChild(st);
    }
  }

  // ── Find crossings near me (no DOT # needed) ──────────────────────
  var nearState = { items: [], selectedDot: null, map: null, markers: [], loading: false };

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function haversineMiles(lat1, lon1, lat2, lon2) {
    var R = 3958.8;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  function fetchNearbyCrossings(lat, lon) {
    var radii = [0.05, 0.15, 0.4, 1.0];
    function attempt(i) {
      var d = radii[i];
      var latD = d;
      var lonD = d / Math.max(0.2, Math.cos(lat * Math.PI / 180));
      var path = "railroads?select=" + INFO_SELECT +
        "&latitude=gte." + (lat - latD).toFixed(5) + "&latitude=lte." + (lat + latD).toFixed(5) +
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
        infoCache[dot] = info;
        items.push({ dot: dot, info: info, lat: info.lat, lon: info.lon, miles: haversineMiles(lat, lon, info.lat, info.lon) });
      });
      items.sort(function (a, b) { return a.miles - b.miles; });
      return items.slice(0, 8);
    });
  }
  function renderNearList() {
    var listEl = document.getElementById("rbcNearList");
    var statusEl = document.getElementById("rbcNearStatus");
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!nearState.items.length) {
      if (statusEl) statusEl.textContent = "No crossings found near your location.";
      return;
    }
    if (statusEl) statusEl.textContent = "Tap the crossing you are at to select it, then press Report blocked.";
    nearState.items.forEach(function (item, idx) {
      var row = document.createElement("button");
      row.type = "button";
      row.className = "rbc-near-row" + (nearState.selectedDot === item.dot ? " rbc-near-selected" : "");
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
      row.addEventListener("click", function () { selectNear(item, idx); });
      listEl.appendChild(row);
    });
  }
  function selectNear(item, idx) {
    nearState.selectedDot = item.dot;
    var dotEl = document.getElementById("rbcDot");
    if (dotEl) dotEl.value = item.dot;
    renderFormInfo();
    renderNearList();
    if (nearState.map && nearState.markers[idx]) {
      nearState.map.setView([item.lat, item.lon], 16);
      nearState.markers[idx].openPopup();
    }
  }
  function drawNearMap(myLat, myLon) {
    var container = document.getElementById("rbcNearMap");
    var Lg = window.L || (typeof L !== "undefined" ? L : null);
    if (!container) return;
    if (!Lg) { container.style.display = "none"; return; }
    container.style.display = "";
    if (nearState.map) { nearState.map.remove(); nearState.map = null; }
    nearState.markers = [];
    var map = Lg.map(container).setView([myLat, myLon], 14);
    nearState.map = map;
    Lg.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19
    }).addTo(map);
    Lg.circleMarker([myLat, myLon], {
      radius: 7, fillColor: "#1a73e8", fillOpacity: 0.9, color: "#fff", weight: 3
    }).bindPopup("<strong>Your location</strong>").addTo(map);
    var bounds = [[myLat, myLon]];
    nearState.items.forEach(function (item, idx) {
      bounds.push([item.lat, item.lon]);
      var marker = Lg.marker([item.lat, item.lon], {
        icon: Lg.divIcon({ className: "rbc-near-pin", html: String(idx + 1), iconSize: [24, 24], iconAnchor: [12, 12] })
      }).addTo(map);
      marker.bindPopup("<strong>" + esc(item.info.road || ("Crossing " + item.dot)) + "</strong><br>" + esc(dotLine(item.dot, item.info)));
      marker.on("click", function () { selectNear(item, idx); });
      nearState.markers.push(marker);
    });
    if (bounds.length > 1) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 16 });
  }
  function openNearPicker() {
    var nearEl = document.getElementById("rbcNear");
    var statusEl = document.getElementById("rbcNearStatus");
    var btn = document.getElementById("rbcNearBtn");
    if (!nearEl || !statusEl) return;
    nearEl.hidden = false;
    if (!navigator.geolocation) {
      statusEl.textContent = "Location is not available on this device.";
      return;
    }
    if (nearState.loading) return;
    nearState.loading = true;
    if (btn) { btn.disabled = true; btn.textContent = "📍 Finding crossings near you…"; }
    statusEl.textContent = "Getting your location…";
    navigator.geolocation.getCurrentPosition(function (pos) {
      var myLat = pos.coords.latitude;
      var myLon = pos.coords.longitude;
      statusEl.textContent = "Looking up nearby crossings…";
      fetchNearbyCrossings(myLat, myLon).then(function (items) {
        nearState.loading = false;
        if (btn) { btn.disabled = false; btn.textContent = "📍 Refresh crossings near me"; }
        nearState.items = items;
        renderNearList();
        drawNearMap(myLat, myLon);
      }).catch(function (err) {
        nearState.loading = false;
        if (btn) { btn.disabled = false; btn.textContent = "📍 Find crossings near me"; }
        statusEl.textContent = "Could not look up nearby crossings: " + err.message;
      });
    }, function (err) {
      nearState.loading = false;
      if (btn) { btn.disabled = false; btn.textContent = "📍 Find crossings near me"; }
      statusEl.textContent = err && err.code === 1
        ? "Location permission was denied. Allow location access and try again."
        : "Could not get your location. Try again in a moment.";
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  function popupHtml(dot, lat, lon, meta) {
    var clean = normalizeDot(dot);
    if (!clean) return "";
    if (meta) {
      var m = infoFromRow({
        road_name: meta.road_name, city: meta.city, state: meta.state, railroad: meta.railroad,
        subdivision: meta.subdivision, mile_post_num: meta.mile_post_num, latitude: lat, longitude: lon
      });
      if (m) popupMeta[clean] = m;
    }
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
    var clean = normalizeDot(dot);
    var known = infoCache[clean] || popupMeta[clean] || null;
    if (known) {
      addSaved(clean, known);
      showBanner("Saved " + (placeText(known) || ("DOT #" + clean)) + " — you will be alerted when it is reported blocked.");
      return;
    }
    addSaved(clean, {});
    showBanner("Saved DOT #" + clean + " — you will be alerted when it is reported blocked.");
    lookupCrossingInfo(clean).then(function (info) {
      if (!info) return;
      saved = saved.map(function (s) {
        if (s.dot !== clean) return s;
        return {
          dot: s.dot,
          railroad: s.railroad || info.railroad || "",
          road: s.road || info.road || "",
          city: s.city || info.city || "",
          state: s.state || info.state || "",
          lat: s.lat != null ? s.lat : info.lat,
          lon: s.lon != null ? s.lon : info.lon
        };
      });
      persistSaved();
      render();
    });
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
    var dotInput = document.getElementById("rbcDot");
    if (dotInput) {
      var dotTimer = null;
      dotInput.addEventListener("input", function () {
        if (dotTimer) clearTimeout(dotTimer);
        dotTimer = setTimeout(renderFormInfo, 350);
      });
      dotInput.addEventListener("change", renderFormInfo);
    }
    var nearBtn = document.getElementById("rbcNearBtn");
    if (nearBtn) nearBtn.addEventListener("click", openNearPicker);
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
      var known = infoCache[dot] || null;
      submitReport(dot, {
        role: roleEl ? roleEl.value : "driver",
        note: noteEl ? noteEl.value : "",
        lat: known ? known.lat : null,
        lon: known ? known.lon : null,
        railroad: known ? known.railroad : null
      })
        .then(function () {
          if (saveEl && saveEl.checked) addSaved(dot, infoCache[dot] || {});
          msgEl.textContent = "Reported. DOT #" + dot + " will show as blocked for " + REPORT_TTL_MIN + " minutes.";
          dotEl.value = "";
          if (noteEl) noteEl.value = "";
          if (saveEl) saveEl.checked = false;
          nearState.selectedDot = null;
          if (nearState.items.length) renderNearList();
          renderFormInfo();
        })
        .catch(function (err) { msgEl.textContent = err.message; });
    });
  }

  window.RBC = {
    timeAgo: timeAgo,
    minsLeft: minsLeft,
    info: lookupCrossingInfo,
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
