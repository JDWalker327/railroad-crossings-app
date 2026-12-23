/* Company crews and the railroad-office subdivision view.
 * Shown inside the Account modal:
 *  - Company lead (or admin): the people at their company, and for each one
 *    the closures they posted and the permits they requested.
 *  - Railroad office (or admin): the crossings closed on one subdivision for
 *    a chosen day.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://hbesqtcjkcjmzowhgowe.supabase.co";
  var SUPABASE_KEY = "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y";
  var CLOSURE_FIELDS = "id,dot_number,road_name,city,state,railroad,subdivision,milepost,closure_start,closure_end,reopened_at,permit_status,status,posted_by";
  var loadedKey = "";
  var team = { people: [], closures: [], openId: "" };
  var subsLoaded = false;

  function byId(id) { return document.getElementById(id); }
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function token() {
    return window.RCAccounts && typeof window.RCAccounts.token === "function"
      ? window.RCAccounts.token()
      : Promise.resolve(null);
  }
  function rest(path) {
    return token().then(function (t) {
      return fetch(SUPABASE_URL + "/rest/v1/" + path, {
        headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + (t || SUPABASE_KEY) }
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
  function fmtDay(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  }
  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function permitText(p) {
    if (p === "requested") return "Permit requested";
    if (p === "approved") return "Permit approved";
    if (p === "not_requested") return "Permit not requested";
    return "No permit needed";
  }
  function stateText(c) {
    if (c.status === "cancelled") return "Cancelled";
    if (c.status === "completed" || c.reopened_at) return "Reopened";
    if (c.closure_end && new Date(c.closure_end).getTime() < Date.now()) return "Ended";
    return "Closed";
  }
  function typeText(t) {
    if (t === "office") return "Railroad office";
    if (t === "supervisor") return "Railroad supervisor";
    if (t === "agency") return "State / county agency";
    return "Closure company";
  }
  function closureRow(c) {
    var row = el("div", "rbc-row");
    var info = el("div", "rbc-row-info");
    var where = c.road_name || ("DOT #" + c.dot_number);
    if (c.city || c.state) where += " \u00b7 " + [c.city, c.state].filter(Boolean).join(", ");
    info.appendChild(el("div", "rbc-row-title", where));
    var metaBits = ["DOT #" + c.dot_number];
    if (c.subdivision) metaBits.push(c.subdivision + (c.milepost ? " MP " + c.milepost : ""));
    if (c.railroad) metaBits.push(c.railroad);
    info.appendChild(el("div", "rbc-row-meta", metaBits.join(" \u00b7 ")));
    var when = fmtDay(c.closure_start) + " " + fmtTime(c.closure_start) + " \u2013 " + fmtDay(c.closure_end) + " " + fmtTime(c.closure_end);
    info.appendChild(el("div", "rbc-row-sub", stateText(c) + " \u00b7 " + when + " \u00b7 " + permitText(c.permit_status)));
    row.appendChild(info);
    return row;
  }

  // My company's crew
  function renderTeam() {
    var list = byId("accTeamList");
    var detail = byId("accTeamDetail");
    if (!list || !detail) return;
    list.innerHTML = "";
    detail.innerHTML = "";
    list.hidden = false;
    var people = team.people;
    if (!people.length) {
      list.appendChild(el("p", "rbc-empty", "No one at this company yet. Add them under Add a user with the same company name."));
      return;
    }
    var counts = {};
    team.closures.forEach(function (c) {
      var k = c.posted_by || "";
      if (!counts[k]) counts[k] = { closures: 0, permits: 0 };
      counts[k].closures++;
      if (c.permit_status === "requested" || c.permit_status === "approved") counts[k].permits++;
    });
    people.forEach(function (p) {
      var row = el("div", "rbc-row");
      var info = el("div", "rbc-row-info");
      info.appendChild(el("div", "rbc-row-title", p.email));
      info.appendChild(el("div", "rbc-row-meta",
        (p.company_lead ? "Company lead \u00b7 " : "") + typeText(p.account_type) + " \u00b7 " + (p.status || "pending")));
      var cnt = counts[p.id] || { closures: 0, permits: 0 };
      info.appendChild(el("div", "rbc-row-sub",
        cnt.closures + (cnt.closures === 1 ? " closure" : " closures") + " \u00b7 " +
        cnt.permits + (cnt.permits === 1 ? " permit requested" : " permits requested")));
      row.appendChild(info);
      var actions = el("div", "rpc-row-actions");
      var b = el("button", "rbc-btn-small", "View closures");
      b.type = "button";
      b.addEventListener("click", function () { showPerson(p); });
      actions.appendChild(b);
      row.appendChild(actions);
      list.appendChild(row);
    });
  }

  function showPerson(p) {
    var list = byId("accTeamList");
    var detail = byId("accTeamDetail");
    if (!detail || !p) return;
    team.openId = p.id;
    detail.innerHTML = "";
    if (list) list.hidden = true;
    var mine = team.closures.filter(function (c) { return c.posted_by === p.id; });
    var permits = mine.filter(function (c) { return c.permit_status === "requested" || c.permit_status === "approved"; }).length;
    var head = el("div", "rbc-row");
    var hi = el("div", "rbc-row-info");
    hi.appendChild(el("div", "rbc-row-title", p.email));
    hi.appendChild(el("div", "rbc-row-meta",
      mine.length + (mine.length === 1 ? " closure posted" : " closures posted") + " \u00b7 " +
      permits + (permits === 1 ? " permit requested" : " permits requested")));
    head.appendChild(hi);
    var actions = el("div", "rpc-row-actions");
    var back = el("button", "rbc-btn-small", "Back");
    back.type = "button";
    back.addEventListener("click", function () {
      team.openId = "";
      detail.innerHTML = "";
      if (list) list.hidden = false;
    });
    actions.appendChild(back);
    head.appendChild(actions);
    detail.appendChild(head);
    if (!mine.length) {
      detail.appendChild(el("p", "rbc-empty", "No closures posted by " + p.email + " yet."));
      return;
    }
    mine.forEach(function (c) { detail.appendChild(closureRow(c)); });
  }

  function companyKey(v) {
    return String(v || "").toLowerCase().replace(/\s+/g, " ").trim()
      .replace(/[\s,.]+(llc|inc|incorporated|co|company|corp|corporation|ltd|limited)\.?$/, "").trim();
  }

  function loadTeam(acct) {
    var msg = byId("accTeamMsg");
    if (msg) msg.textContent = "";
    var company = acct.company || "";
    var key = companyKey(company);
    team.openId = "";
    var note = byId("accTeamNote");
    if (note) note.textContent = company
      ? "Everyone at " + company + ". Tap a person to see the closures they posted and the permits they requested."
      : "Everyone at your company. Tap a person to see the closures they posted and the permits they requested.";
    if (!key) {
      team.people = []; team.closures = [];
      renderTeam();
      if (msg) msg.textContent = "Add a company name to your account to see your crew.";
      return;
    }
    // The database only returns this person's own row plus the people at
    // their company. Match the company name here so small differences in
    // spelling ("Track Source" vs "Track Source LLC") still show everyone.
    rest("accounts?select=id,email,account_type,status,company,company_lead&order=email.asc&limit=200")
      .then(function (rows) {
        var people = (Array.isArray(rows) ? rows : []).filter(function (p) {
          return p && (p.id === acct.id || companyKey(p.company) === key);
        });
        team.people = people;
        var ids = people.map(function (p) { return p.id; });
        if (!ids.length) return [];
        return rest("planned_closures?select=" + CLOSURE_FIELDS + "&posted_by=in.(" + ids.join(",") +
          ")&order=closure_start.desc&limit=500");
      })
      .then(function (rows) {
        team.closures = Array.isArray(rows) ? rows : [];
        renderTeam();
        if (!team.people.length && msg) {
          msg.textContent = "No one is listed under \"" + company + "\" yet. Check that the company name is spelled the same for everyone.";
        }
      })
      .catch(function (err) {
        if (msg) msg.textContent = "Could not load your crew: " + (err && err.message ? err.message : String(err));
      });
  }

  // Closures by subdivision (railroad office)
  function loadSubs() {
    if (subsLoaded) return;
    subsLoaded = true;
    rest("planned_closures?select=subdivision&subdivision=not.is.null&order=subdivision.asc&limit=1000")
      .then(function (rows) {
        var list = byId("accOfficeSubs");
        if (!list) return;
        list.innerHTML = "";
        var seen = {};
        (rows || []).forEach(function (r) {
          var s = String(r.subdivision || "").trim();
          if (!s || seen[s.toLowerCase()]) return;
          seen[s.toLowerCase()] = true;
          var o = document.createElement("option");
          o.value = s;
          list.appendChild(o);
        });
      })
      .catch(function () { subsLoaded = false; });
  }

  function loadOffice() {
    var subEl = byId("accOfficeSub");
    var dateEl = byId("accOfficeDate");
    var listEl = byId("accOfficeList");
    var msg = byId("accOfficeMsg");
    if (!subEl || !dateEl || !listEl) return;
    var sub = subEl.value.trim();
    var day = dateEl.value;
    if (!sub) { if (msg) msg.textContent = "Pick a subdivision."; return; }
    if (!day) { if (msg) msg.textContent = "Pick a date."; return; }
    var start = new Date(day + "T00:00:00");
    if (isNaN(start.getTime())) { if (msg) msg.textContent = "Pick a date."; return; }
    var end = new Date(start.getTime() + 86400000);
    if (msg) msg.textContent = "Loading\u2026";
    listEl.innerHTML = "";
    var path = "planned_closures?select=" + CLOSURE_FIELDS +
      "&subdivision=ilike.*" + encodeURIComponent(sub) + "*" +
      "&status=neq.cancelled" +
      "&closure_start=lt." + encodeURIComponent(end.toISOString()) +
      "&closure_end=gt." + encodeURIComponent(start.toISOString()) +
      "&order=closure_start.asc&limit=200";
    rest(path).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      if (msg) msg.textContent = rows.length
        ? rows.length + (rows.length === 1 ? " crossing closed" : " crossings closed") + " on " + sub + " on " + fmtDay(start.toISOString()) + "."
        : "No crossings closed on " + sub + " on " + fmtDay(start.toISOString()) + ".";
      rows.forEach(function (c) { listEl.appendChild(closureRow(c)); });
    }).catch(function (err) {
      if (msg) msg.textContent = "Could not load closures: " + (err && err.message ? err.message : String(err));
    });
  }

  // Show / hide + wiring
  function update(force) {
    var cur = window.RCAccounts && typeof window.RCAccounts.current === "function" ? window.RCAccounts.current() : null;
    var acct = cur && cur.account;
    var signed = !!(cur && cur.session && cur.session.user && !cur.needsPassword);
    var teamEl = byId("accTeam");
    var officeEl = byId("accOffice");
    var officeBtn = byId("officeBtn");
    var showTeam = !!(signed && acct && (acct.company_lead || acct.is_admin));
    var showOffice = !!(signed && acct && (acct.account_type === "office" || acct.account_type === "supervisor" || acct.is_admin));
    if (teamEl) teamEl.hidden = !showTeam;
    if (officeEl) officeEl.hidden = !showOffice;
    if (officeBtn) officeBtn.hidden = !showOffice;
    if (showTeam) {
      var key = (acct.id || "") + "|" + (acct.company || "");
      if (force || key !== loadedKey) { loadedKey = key; loadTeam(acct); }
    } else {
      loadedKey = "";
    }
    if (showOffice) {
      loadSubs();
      var dateEl = byId("accOfficeDate");
      if (dateEl && !dateEl.value) {
        var d = new Date();
        dateEl.value = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
      }
    }
  }

  function openOffice() {
    var m = byId("officeModal");
    if (m) m.style.display = "flex";
    loadSubs();
    var dateEl = byId("accOfficeDate");
    if (dateEl && !dateEl.value) {
      var d = new Date();
      dateEl.value = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }
  }

  function closeOffice() {
    var m = byId("officeModal");
    if (m) m.style.display = "none";
  }

  function start() {
    var form = byId("accOfficeForm");
    if (form) form.addEventListener("submit", function (e) { e.preventDefault(); loadOffice(); });
    var officeBtn = byId("officeBtn");
    if (officeBtn) officeBtn.addEventListener("click", openOffice);
    var officeClose = byId("officeClose");
    if (officeClose) officeClose.addEventListener("click", closeOffice);
    var officeModal = byId("officeModal");
    if (officeModal) officeModal.addEventListener("click", function (e) { if (e.target === officeModal) closeOffice(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && officeModal && officeModal.style.display !== "none") closeOffice();
    });
    var btn = byId("accountBtn");
    if (btn) btn.addEventListener("click", function () { setTimeout(function () { update(true); }, 0); });
    var addForm = byId("accAddForm");
    if (addForm) addForm.addEventListener("submit", function () { setTimeout(function () { update(true); }, 1800); });
    if (window.RCAccounts && typeof window.RCAccounts.onChange === "function") {
      window.RCAccounts.onChange(function () { update(false); });
    }
    update(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
