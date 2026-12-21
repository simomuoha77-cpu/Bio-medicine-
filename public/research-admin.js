// Master Research Hub screens inside the admin panel. Uses aFetch() and toast() from the admin page.
(function () {
  var API = "/api/mbx9k/research";
  var TABS = [["dash","Dashboard"],["cohort","Cohort Oversight"],["students","Students"],["supervisors","Supervisors"],["projects","Research Projects"],["areas","Research Areas"],["programmes","Programmes"],["campuses","Campuses"],["community","Community Suggestions"],["departments","Departments"],["facilities","Healthcare Facilities"],["feedback","Feedback"]];
  var ENT = {
    supervisors: { one: "Supervisor", f: [["name","Name"],["email","Email"],["department","Department"]] },
    areas: { one: "Research Area", f: [["name","Research area"],["description","Description"]] },
    programmes: { one: "Programme", f: [["name","Name"],["code","Code"],["level","Level"],["department","Department"],["campuses","Campuses (comma separated, empty = all)"]] },
    campuses: { one: "Campus", f: [["name","Name"],["code","Code"],["county","County"],["location","Location"]] },
    departments: { one: "Department", f: [["name","Department name"],["code","Code"]] },
    facilities: { one: "Facility", f: [["name","Facility name"],["level","Facility level"],["county","County"],["subCounty","Sub-county"],["equipment","Equipment and services"]] }
  };
  var STAGES = [["profile","Profile"],["topic","Topic Selected"],["drafting","In Progress"],["review","Under Review"],["complete","Completed"]];
  var state = { tab: "dash", q: {}, status: {}, group: "programme", quiet: 14, stage: "all", filter: {}, data: null, edit: null };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function day(d) { return d ? new Date(d).toLocaleDateString() : "-"; }
  function quietDays(p) { return Math.floor((Date.now() - new Date(p.updatedAt)) / 86400000); }
  function btn(act, label, extra) { return '<button class="btn btn-ghost" data-act="' + act + '" ' + (extra || "") + ">" + label + "</button>"; }
  function icon(act, id, ic, title) { return '<button class="icon-btn" data-act="' + act + '" data-id="' + esc(id) + '" title="' + title + '" aria-label="' + title + '"><i class="fa-solid ' + ic + '"></i></button>'; }
  function cards(list) { return '<div class="stat-grid">' + list.map(function (c) { return '<div class="scard"><div class="scard-val">' + esc(c[0]) + '</div><div class="scard-lbl">' + c[1] + "</div></div>"; }).join("") + "</div>"; }
  function table(heads, rows) { return '<div class="panel"><div class="table-wrap"><table><thead><tr>' + heads.map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr></thead><tbody>" + (rows.join("") || '<tr><td colspan="' + heads.length + '" style="color:var(--muted)">Nothing to show</td></tr>') + "</tbody></table></div></div>"; }
  function row(cells) { return "<tr>" + cells.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>"; }
  function chips(act, options, current) { return '<div class="acts" style="margin-bottom:12px">' + options.map(function (o) { return '<button class="btn ' + (o[0] === current ? "btn-primary" : "btn-ghost") + '" data-act="' + act + '" data-id="' + o[0] + '">' + o[1] + "</button>"; }).join("") + "</div>"; }
  function search(hint) { return '<div class="fg" style="margin-bottom:12px"><input type="search" id="rh-q" aria-label="' + hint + '" placeholder="' + hint + '" value="' + esc(state.q[state.tab] || "") + '"></div>'; }
  function match(text) { var q = (state.q[state.tab] || "").toLowerCase(); return !q || text.toLowerCase().indexOf(q) > -1; }

  async function api(path, method, body) {
    try {
      var r = await aFetch(API + path, { method: method || "GET", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
      var d = await r.json();
      if (!d.success) toast(d.message || "Request failed", "er");
      return d;
    } catch (e) { toast("Connection error", "er"); return { success: false }; }
  }
  var PATHS = { dash: "/overview", cohort: "/cohort", students: "/students", projects: "/projects", community: "/community", feedback: "/suggestions" };

  async function load() {
    var tab = state.tab;
    var d = await api(PATHS[tab] || "/" + tab);
    if (tab !== state.tab) return;
    if (!d.success) { $("rh-body").innerHTML = '<p style="color:var(--muted)">Could not load. If this is new, run database migration 0005.</p>'; return; }
    state.data = d; draw();
  }
  function open(tab) {
    state.tab = tab; state.edit = null; state.data = null;
    $("rh-tabs").innerHTML = chips("tab", TABS, tab);
    $("rh-body").innerHTML = '<p style="color:var(--muted)">Loading...</p>';
    load();
  }
  // Redraw only the results while typing, so the search box keeps focus.
  function draw() {
    var d = state.data; if (!d) return;
    var parts = (ENT[state.tab] ? entity : VIEWS[state.tab])(d);
    $("rh-body").innerHTML = parts[0] + '<div id="rh-results">' + parts[1] + "</div>";
  }

  var VIEWS = {
    dash: function (d) {
      var s = d.stats, max = Math.max.apply(null, d.monthly.map(function (m) { return m.n; }).concat(1));
      var chart = '<div class="panel"><div class="ph"><span class="ph-ttl">New projects per month</span></div><div class="pb" style="display:flex;gap:12px;align-items:flex-end;height:180px">' +
        (d.monthly.map(function (m) { return '<div style="flex:1;text-align:center;font-size:11px">' + m.n + '<div style="height:' + Math.round(100 * m.n / max) + 'px;background:var(--accent);border-radius:4px 4px 0 0"></div>' + esc(m.month) + "</div>"; }).join("") || "No projects yet") + "</div></div>";
      return [cards([[s.students,"Students"],[s.projects,"Research projects"],[s.topics,"Research topics"],[s.sectionsWritten,"Sections written"],[s.programmes,"Active programmes"],[s.campuses,"Active campuses"],[s.departments,"Departments"],[s.areas,"Research areas"],[s.facilities,"Facilities"],[s.supervisors,"Supervisors"],[s.pendingCommunity,"Pending suggestions"],[s.newSuggestions,"New feedback"]]), chart];
    },
    cohort: function (d) {
      var all = d.projects, quiet = function (p) { return p.stage !== "complete" && quietDays(p) >= state.quiet; };
      var shown = all.filter(function (p) { return match([p.student, p.regNo, p.title].join(" ")); });
      var ready = function (p) { return p.stage === "complete"; };
      var groups = {};
      shown.forEach(function (p) { var k = p[state.group] || "Unspecified"; (groups[k] = groups[k] || []).push(p); });
      var head = cards([[all.length,"Projects tracked"],[all.filter(ready).length,"Submission ready"],[all.length - all.filter(ready).length,"Still in progress"],[all.filter(quiet).length,"Quiet " + state.quiet + "+ days"]]) +
        search("Search student, admission no. or topic...") + chips("group", [["programme","By programme"],["department","By department"],["campus","By campus"]], state.group) +
        '<div class="fg" style="max-width:200px;margin-bottom:12px"><label for="rh-quiet">Quiet after</label><select id="rh-quiet">' + [7,14,30,60].map(function (n) { return '<option value="' + n + '"' + (n === state.quiet ? " selected" : "") + ">" + n + " days</option>"; }).join("") + "</select></div>";
      var body = Object.keys(groups).sort(function (a, b) { return groups[b].length - groups[a].length; }).map(function (k) {
        var g = groups[k], pct = Math.round(100 * g.filter(ready).length / g.length);
        return '<div class="panel"><div class="pb"><b>' + esc(k) + '</b><b style="float:right;color:var(--accent)">' + pct + '% ready</b><div style="font-size:12px;color:var(--muted)">' + g.length + ' project(s)</div><div class="prog-bar" style="margin:10px 0"><div class="prog-fill" style="width:' + pct + '%"></div></div><div class="acts">' +
          [["profile","Profile"],["topic","Topic"],["drafting","Drafting"],["review","Review"],["complete","Complete"]].map(function (s) { return '<span class="tag tag-user">' + s[1] + " · " + g.filter(function (p) { return p.stage === s[0]; }).length + "</span>"; }).join("") +
          '</div><div style="font-size:12px;color:var(--orange);margin-top:8px">' + g.filter(quiet).length + " quiet for " + state.quiet + "+ days</div></div></div>";
      }).join("") || '<p style="color:var(--muted)">No projects found</p>';
      body += '<h3 style="margin:16px 0 8px;font-size:15px">Gone quiet</h3>' + table(["Student","Programme · Department","Stage","Last active","Quiet"], shown.filter(quiet).sort(function (a, b) { return quietDays(b) - quietDays(a); }).map(function (p) {
        return row([esc(p.student) + "<br><small>" + esc(p.regNo) + "</small>", esc([p.programme, p.department].filter(Boolean).join(" · ") || "-"), esc(p.stage), day(p.updatedAt), quietDays(p) + "d"]);
      }));
      return [head, body];
    },
    students: function (d) {
      return [search("Search by name or email..."), table(["Name","Email","Role","Projects","Joined"], d.students.filter(function (s) { return match(s.username + " " + s.email); }).map(function (s) {
        return row([esc(s.username), esc(s.email), '<span class="tag tag-user">' + esc(s.role) + "</span>", s.projectCount, day(s.createdAt)]);
      }))];
    },
    projects: function (d) {
      var all = d.projects;
      var selects = [["programme","All programmes"],["department","All departments"],["campus","All campuses"]].map(function (f) {
        var values = Array.from(new Set(all.map(function (p) { return p[f[0]]; }).filter(Boolean))).sort();
        return '<div class="fg"><select data-filter="' + f[0] + '" aria-label="' + f[1] + '"><option value="">' + f[1] + "</option>" + values.map(function (v) { return "<option" + (state.filter[f[0]] === v ? " selected" : "") + ">" + esc(v) + "</option>"; }).join("") + "</select></div>";
      }).join("");
      var shown = all.filter(function (p) {
        return match([p.student, p.title, p.programme, p.regNo].join(" ")) && (state.stage === "all" || p.stage === state.stage) &&
          Object.keys(state.filter).every(function (k) { return !state.filter[k] || p[k] === state.filter[k]; });
      });
      return [search("Search student, topic, programme...") + chips("stage", [["all","All"]].concat(STAGES), state.stage) + '<div class="frow three">' + selects + "</div>",
        table(["Student","Research topic","Programme","Campus","Stage","Deadline","Updated",""], shown.map(function (p) {
          return row([esc(p.student) + "<br><small>" + esc(p.email) + "</small>", esc(p.title), esc(p.programme), esc(p.campus), esc(p.stage), esc(p.deadline || "-"), day(p.updatedAt), icon("delProject", p.id, "fa-trash", "Delete project")]);
        }))];
    },
    community: function (d) {
      var c = d.config;
      var head = '<div class="panel"><div class="ph"><span class="ph-ttl">System Configuration</span></div><div class="pb"><div class="frow"><div class="fg"><label for="rh-th">Community auto-add threshold</label><input type="number" min="1" id="rh-th" value="' + c.threshold + '"></div><div class="fg"><label for="rh-days">Deadline reminders (days before)</label><input id="rh-days" value="' + esc(c.reminderDays) + '"></div></div>' + btn("saveConfig", "Save configuration") + "</div></div>";
      var body = d.items.map(function (s) {
        return '<div class="panel"><div class="pb"><b>' + esc(s.name) + '</b> <span class="tag tag-user">' + esc(s.kind) + '</span> <span class="tag tag-active">' + (s.status === "active" ? "Community recognized" : esc(s.status)) + "</span>" + (s.verified ? ' <span class="tag tag-active">Officially verified</span>' : "") +
          '<div style="font-size:12px;color:var(--muted);margin:6px 0 10px">' + s.votes + " unique student submission(s)</div><div class=\"acts\">" +
          (s.verified ? "" : btn("community", "Verify", 'data-id="' + s.id + '" data-to="verify"')) + btn("community", "Deactivate", 'data-id="' + s.id + '" data-to="deactivate"') + btn("community", "Reject", 'data-id="' + s.id + '" data-to="reject"') + "</div></div></div>";
      }).join("") || '<p style="color:var(--muted)">No suggestions yet</p>';
      return [head, body];
    },
    feedback: function (d) {
      return ["", table(["Student","Message","Status","Sent",""], d.suggestions.map(function (s) {
        return row([esc(s.username) + "<br><small>" + esc(s.email) + "</small>", esc(s.message), esc(s.status), day(s.createdAt), (s.status === "new" ? icon("reviewed", s.id, "fa-check", "Mark reviewed") : "") + icon("delFeedback", s.id, "fa-trash", "Delete")]);
      }))];
    }
  };

  function entity(d) {
    var e = ENT[state.tab], status = state.status[state.tab] || "active", head = "";
    var item = state.edit === "new" ? {} : d.items.find(function (x) { return x._id === state.edit; });
    if (item) head += '<div class="panel"><div class="ph"><span class="ph-ttl">' + (state.edit === "new" ? "Add " : "Edit ") + e.one + '</span></div><div class="pb"><div class="frow">' + e.f.map(function (f) { return '<div class="fg"><label for="rh-f-' + f[0] + '">' + f[1] + '</label><input id="rh-f-' + f[0] + '" maxlength="500" value="' + esc(item[f[0]]) + '"></div>'; }).join("") + '</div><div class="acts">' + btn("save", "Save") + btn("cancel", "Cancel") + "</div></div></div>";
    head += '<div style="margin-bottom:12px"><button class="btn btn-primary" data-act="add"><i class="fa-solid fa-plus"></i> Add ' + e.one + "</button></div>" + search("Search records...") + chips("status", [["active","Active"],["inactive","Inactive"],["archived","Archived"],["all","All"]], status);
    var shown = d.items.filter(function (x) { return (status === "all" || x.status === status) && match(e.f.map(function (f) { return x[f[0]] || ""; }).join(" ")); });
    return [head, table(e.f.map(function (f) { return f[1].split(" (")[0]; }).concat(["Status","Actions"]), shown.map(function (x) {
      return row(e.f.map(function (f) { return esc(x[f[0]] || (f[0] === "campuses" ? "All" : "-")); }).concat([
        '<span class="tag ' + (x.status === "active" ? "tag-active" : "tag-user") + '">' + esc(x.status) + "</span>",
        '<div class="acts">' + icon("edit", x._id, "fa-pen", "Edit") + icon("toggle", x._id, "fa-power-off", x.status === "active" ? "Turn off" : "Turn on") + (x.status === "archived" ? "" : icon("archive", x._id, "fa-box-archive", "Archive")) + "</div>"]));
    }))];
  }

  async function change(path, method, body) { var d = await api(path, method, body); if (d.success) { state.edit = null; toast(d.message || "Done", "ok"); await load(); } }
  async function click(ev) {
    var b = ev.target.closest("[data-act]"); if (!b) return;
    var act = b.dataset.act, id = b.dataset.id, tab = state.tab;
    if (act === "tab") return open(id);
    if (act === "group" || act === "stage") { state[act] = id; return draw(); }
    if (act === "status") { state.status[tab] = id; return draw(); }
    if (act === "add" || act === "edit") { state.edit = act === "add" ? "new" : id; draw(); return $("rh-f-name").focus(); }
    if (act === "cancel") { state.edit = null; return draw(); }
    if (act === "save") {
      var body = {}; ENT[tab].f.forEach(function (f) { body[f[0]] = $("rh-f-" + f[0]).value; });
      return change("/" + tab + (state.edit === "new" ? "" : "/" + state.edit), state.edit === "new" ? "POST" : "PUT", body);
    }
    if (act === "toggle") { var x = state.data.items.find(function (i) { return i._id === id; }); return change("/" + tab + "/" + id, "PUT", { status: x.status === "active" ? "inactive" : "active" }); }
    if (act === "archive") return confirm("Archive this entry?") && change("/" + tab + "/" + id, "PUT", { status: "archived" });
    if (act === "delProject") return confirm("Delete this research project and everything in it?") && change("/projects/" + id, "DELETE");
    if (act === "saveConfig") return change("/config", "PUT", { threshold: Number($("rh-th").value), reminderDays: $("rh-days").value });
    if (act === "community") return change("/community/" + id, "PUT", { action: b.dataset.to });
    if (act === "reviewed") return change("/suggestions/" + id, "PUT", { status: "reviewed" });
    if (act === "delFeedback") return confirm("Delete this feedback?") && change("/suggestions/" + id, "DELETE");
  }

  var ready = false;
  window.initResearchHub = function () {
    if (!ready) {
      ready = true;
      var root = $("sec-research");
      root.addEventListener("click", click);
      root.addEventListener("input", function (e) {
        if (e.target.id !== "rh-q") return;
        state.q[state.tab] = e.target.value;
        var parts = (ENT[state.tab] ? entity : VIEWS[state.tab])(state.data);
        $("rh-results").innerHTML = parts[1];
      });
      root.addEventListener("change", function (e) {
        if (e.target.id === "rh-quiet") { state.quiet = Number(e.target.value); draw(); }
        else if (e.target.dataset.filter) { state.filter[e.target.dataset.filter] = e.target.value; draw(); }
      });
    }
    open(state.tab);
  };
})();
