/* Committee Formation panel for memberManagement.html — runs the committee election cycle.
   Talks to the Committee nominations (election) web app with the admin's SMMC login token; the server checks the role.
   Needs shared.js (fetchSheet, DOMAIN, escapeHtml?) and the host page's showMsg. */
(function () {
  const ELECTION_URL = "https://script.google.com/macros/s/AKfycbwRHXQLc8xvCAkML6tF5utVQDlz_VineYKjsJPT-ZiKbEIPdLTPqhCg6A5191hgtUI0hA/exec";
  const root = document.getElementById("committeeFormation");
  if (!root) return;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dt = iso => iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";
  const local = iso => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const STEPS = ["DRAFT", "NOMINATIONS", "VOTING", "REVIEW", "FINAL"];
  let C = null, filter = "all", sort = { key: null, dir: 1 };
  const HEAD = `<div class="section-head" id="committee-formation"><h2>Committee Formation</h2><p>Nominations, seconding, voting and appointment for the current season.</p></div>`;
  const sortVal = (v, k) => { if (k === "status") return statusInfo(v).rank; if (/^[✅❌]/u.test(String(v))) return String(v).startsWith("✅") ? 1 : 0; const n = parseFloat(v); return v !== "" && v != null && !isNaN(n) && isFinite(v) ? n : String(v ?? "").replace(/^[^\w]+/u, "").toLowerCase(); };
  const sorted = rows => !sort.key ? rows : rows.slice().sort((a, b) => { const x = sortVal(a[sort.key], sort.key), y = sortVal(b[sort.key], sort.key);
    return (typeof x === typeof y ? (x > y) - (x < y) : typeof x === "number" ? -1 : 1) * sort.dir; });

  async function call(action, extra = {}) {
    const r = await fetch(ELECTION_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, token: localStorage.getItem("SMMC_TOKEN"), ...extra }) });
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    return d;
  }

  document.head.insertAdjacentHTML("beforeend", `<style>
#committeeFormation .cf-steps{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 14px}
#committeeFormation .cf-step{padding:4px 12px;border-radius:999px;border:1px solid var(--glass-border);font-size:12px;color:var(--foam-dim)}
#committeeFormation .cf-step.on{color:var(--foam);border-color:var(--glow);background:var(--glass-fill-hi)}
#committeeFormation .cf-step.done{color:var(--foam)}
#committeeFormation .cf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px}
#committeeFormation .cf-grid label{display:block;font-size:11px;color:var(--foam-dim);margin-bottom:4px;letter-spacing:.04em}
#committeeFormation .cf-grid input{width:100%;box-sizing:border-box}
#committeeFormation .mm-input{height:40px;padding:0 12px;font:13px var(--font-body);color:var(--foam);background:rgba(0,0,0,.25);border:1px solid var(--glass-border);border-radius:8px;color-scheme:dark}
#committeeFormation .mm-input:focus{outline:none;border-color:var(--glow)}
#committeeFormation .mm-input:disabled{color:var(--foam-dim);background:var(--glass-fill)}
@media (max-width:860px){#committeeFormation .mm-input{font-size:16px;height:44px}}
#committeeFormation .cf-acts .btn{padding:10px 18px}
#committeeFormation .btn:disabled{opacity:.45;cursor:not-allowed;transform:none;box-shadow:none}
#committeeFormation .cf-acts .cf-danger{margin-left:auto;color:var(--signal);border-color:var(--alert);background:rgba(255,106,61,.12)}
#committeeFormation table th,#committeeFormation table td{padding:10px 12px;vertical-align:middle}
#committeeFormation table th:nth-child(n+6),#committeeFormation table td:nth-child(n+6){text-align:center}
#committeeFormation .cf-kpis{display:flex;gap:18px;flex-wrap:wrap;margin:6px 0 14px;font-size:13px;color:var(--foam-dim)}
#committeeFormation .cf-kpis b{color:var(--foam);font-size:18px;margin-right:4px}
#committeeFormation .cf-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 24px;margin-bottom:16px}
#committeeFormation .cf-bar .cf-steps,#committeeFormation .cf-bar .cf-kpis{margin:0}
#committeeFormation .cf-bar .cf-kpis{margin-left:auto}
#committeeFormation .cf-acts{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
#committeeFormation .cf-chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
#committeeFormation .cf-chips button{background:none;border:1px solid var(--glass-border);color:var(--foam-dim);border-radius:8px;padding:3px 10px;font-size:12px;cursor:pointer}
#committeeFormation .cf-chips button.on{color:var(--foam);border-color:var(--foam)}
#committeeFormation tr.cf-win td{background:rgba(80,200,120,.18);font-weight:600}
#committeeFormation tr.cf-tie td{background:rgba(255,200,80,.15)}
#committeeFormation th[data-sort]{cursor:pointer;user-select:none}
#committeeFormation th[data-sort]:hover{color:var(--glow)}
#committeeFormation th.asc::after{content:" ▲";font-size:10px}#committeeFormation th.desc::after{content:" ▼";font-size:10px}
#committeeFormation td.cf-strong{font-weight:700;font-size:15px}
#committeeFormation .cf-ctr,#committeeFormation th[data-sort="seconded"],#committeeFormation th[data-sort="accepted"]{text-align:center}
#committeeFormation .cf-loading{text-align:center;padding:28px;color:var(--foam-dim)}
#committeeFormation .cf-log{font-size:12px;color:var(--foam-dim);max-height:180px;overflow:auto;margin-top:10px}
</style>`);

  const th = ([k, label]) => `<th data-sort="${k}" class="${sort.key === k ? (sort.dir > 0 ? "asc" : "desc") : ""}">${label}</th>`;
  function loading(text) {
    root.hidden = false;
    root.innerHTML = `${HEAD}<div class="panel"><div class="cf-loading"><span class="spinner spinner-lg"></span><div style="margin-top:10px">${esc(text)}</div></div></div>`;
  }
  function render() {
    const e = C.election, ph = e.phase, i = STEPS.indexOf(ph);
    const can = { start: ph === "DRAFT" || ph === "FINAL" || !e.season, remind: ph === "NOMINATIONS" || ph === "VOTING",
                  closeNom: ph === "NOMINATIONS", closeVote: ph === "VOTING", dates: ph !== "FINAL" && !!e.season };
    const rows = sorted(C.board.map(r => ({ ...r, seconded: r.seconder ? "✅" : "❌" }))).filter(r => filter === "all" || (filter === "valid" ? /VALID|ELECTED|APPOINTED/.test(r.status) && !/INVALID|NOT/.test(r.status)
      : filter === "pending" ? /Incomplete/.test(r.status) : /DECLINED|INVALID|LAPSED|NOT/.test(r.status)));
    root.innerHTML = `
${HEAD}
<div class="panel">
  <div class="panel-header"><div class="panel-title-left"><span class="dot"></span><h3>Season ${esc(e.season || "—")}</h3></div>
    <a class="btn btn-ghost" href="nominations.html" target="_blank">Open member dashboard</a></div>
  <div class="tab-content active">
  <div class="cf-bar">
    <div class="cf-steps">${STEPS.map((s, k) => `<span class="cf-step ${k === i ? "on" : k < i ? "done" : ""}">${k < i ? "✓ " : ""}${s[0] + s.slice(1).toLowerCase()}</span>`).join("")}</div>
    <div class="cf-kpis"><span><b>${C.counts.nominations}</b>nominations</span><span><b>${C.counts.valid}</b>valid &amp; locked</span>
    <span><b>${C.counts.contested}</b>on the ballot</span><span><b>${C.counts.votes}</b>votes cast</span></div>
  </div>
  <div class="cf-grid">
    <div><label>SEASON</label><input id="cfSeason" class="mm-input" value="${esc(can.start ? (Number(e.season) || new Date().getFullYear()) + (ph === "FINAL" ? 1 : 0) : e.season)}" ${can.start ? "" : "disabled"}></div>
    <div><label>NOMINATIONS CLOSE</label><input id="cfNom" class="mm-input" type="datetime-local" value="${can.start && ph === "FINAL" ? "" : local(e.nomCloseAt)}"></div>
    <div><label>VOTING CLOSES</label><input id="cfVote" class="mm-input" type="datetime-local" value="${can.start && ph === "FINAL" ? "" : local(e.voteCloseAt)}"></div>
    <div><label>TERM START</label><input id="cfTs" class="mm-input" type="date" value="${esc(can.start && ph === "FINAL" ? "" : e.termStart)}"></div>
    <div><label>TERM END</label><input id="cfTe" class="mm-input" type="date" value="${esc(can.start && ph === "FINAL" ? "" : e.termEnd)}"></div>
  </div>
  <div class="cf-acts">
    <button class="btn ${can.start ? "btn-primary" : "btn-ghost"}" data-a="start" ${can.start ? "" : "disabled"}>Start nominations</button>
    <button class="btn btn-ghost" data-a="dates" ${can.dates ? "" : "disabled"}>Save dates</button>
    <button class="btn btn-ghost" data-a="remind" ${can.remind ? "" : "disabled"}>Send reminder</button>
    <button class="btn ${can.closeNom ? "btn-primary" : "btn-ghost"}" data-a="closeNom" ${can.closeNom ? "" : "disabled"}>Close nominations now</button>
    <button class="btn ${can.closeVote ? "btn-primary" : "btn-ghost"}" data-a="closeVote" ${can.closeVote ? "" : "disabled"}>Close voting now</button>
    ${ph === "NOMINATIONS" || ph === "VOTING" ? `<button class="btn btn-ghost cf-danger" data-a="restart" title="Archive this season and start again">Archive &amp; restart</button>` : ""}
  </div>
  ${C.ties.length ? `<div class="glass" style="padding:12px;margin-bottom:14px"><b>Tie needs a decision.</b> Tick the winner(s), then resolve.
     ${C.ties.map(t => `<label style="display:block;margin-top:6px"><input type="checkbox" class="cfTie" value="${esc(t.id)}"> ${esc(t.position)}: ${esc(t.nominee)} (${esc(t.votes)} votes)</label>`).join("")}
     <button class="btn btn-primary" data-a="tie" style="margin-top:8px">Resolve tie and finalise</button></div>` : ""}
  ${ph === "FINAL" ? `<div class="cf-kpis"><span>Nominations close <b style="font-size:13px">${dt(e.nomCloseAt)}</b></span><span>Voting closes <b style="font-size:13px">${dt(e.voteCloseAt)}</b></span></div>` : ""}
  <div class="cf-chips">${["all", "valid", "pending", "out"].map(f => `<button data-f="${f}" class="${f === filter ? "on" : ""}">${{ all: "All", valid: "Valid / elected", pending: "In progress", out: "Declined / lapsed" }[f]}</button>`).join("")}</div>
  <div style="overflow-x:auto"><table class="boat-table">
    <thead><tr><th>ID</th>${[["position","Position"],["nominee","Nominee"]].map(th).join("")}<th>Nominator</th>${[["seconder","Seconder"],["seconded","Seconded"],["accepted","Accepted"],["votes","Votes"],["status","Status"]].map(th).join("")}</tr></thead>
    <tbody>${rows.map(r => `<tr class="${/ELECTED|APPOINTED/.test(r.status) && !/NOT/.test(r.status) ? "cf-win" : /TIE/.test(r.status) ? "cf-tie" : ""}">
      <td>${esc(r.id)}</td><td class="cf-strong">${esc(r.position)}</td><td class="cf-strong">${esc(r.nominee)}</td><td>${esc(r.nominator)}</td><td>${esc(r.seconder)}</td>
      <td class="cf-ctr">${ynIcon(r.seconded)}</td><td class="cf-ctr">${ynIcon(r.accepted)}</td><td>${esc(r.votes)}</td><td title="${esc(statusInfo(r.status).label)}" style="font-size:16px;cursor:help">${statusInfo(r.status).icon}</td></tr>`).join("")
      || `<tr><td colspan="9"><div class="empty-state">No nominations this season yet.</div></td></tr>`}</tbody></table></div>
  <div class="cf-log" id="cfLog">Loading activity…</div>
  <div class="fn-message" id="cfMsg"></div>
  </div>
</div>`;
    root.querySelectorAll("th[data-sort]").forEach(h => h.onclick = () => { sort = { key: h.dataset.sort, dir: sort.key === h.dataset.sort ? -sort.dir : 1 }; render(); });
    root.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { filter = b.dataset.f; render(); });
    root.querySelectorAll("[data-a]").forEach(b => b.onclick = () => act(b.dataset.a, b));
    if (window.lucide) lucide.createIcons();
    loadActivity();
  }

  const val = id => root.querySelector("#" + id).value;
  const dates = () => ({ nomCloseAt: val("cfNom"), voteCloseAt: val("cfVote"), termStart: val("cfTs"), termEnd: val("cfTe") });
  const ACTS = {
    start:     { ask: () => `Start season ${val("cfSeason")} nominations? The current sheets are archived and every active member is emailed.`,
                 run: () => call("startSeason", { season: val("cfSeason"), ...dates() }), ok: d => `Nominations open. ${d.invited} members emailed.` },
    restart:   { ask: () => `Archive season ${C.election.season} as it stands and start season ${val("cfSeason")} from scratch? All members are emailed again.`,
                 run: () => call("startSeason", { season: val("cfSeason"), force: true, ...dates() }), ok: d => `Restarted. ${d.invited} members emailed.` },
    dates:     { run: () => call("updateDates", dates()), ok: () => "Dates saved." },
    remind:    { ask: () => C.election.phase === "VOTING" ? "Email members who haven't voted yet?" : "Re-send the nominations invite to all active members?",
                 run: () => call("sendReminder"), ok: d => `Reminder sent to ${d.sent} members.` },
    closeNom:  { ask: () => "Close nominations now? Incomplete nominations lapse and voting opens for contested positions.",
                 run: () => call("closeNominations"), ok: () => "Nominations closed." },
    closeVote: { ask: () => "Close voting now? Votes are counted, the dashboard is frozen and winners are emailed.",
                 run: () => call("closeVoting"), ok: () => "Voting closed and results finalised." },
    tie:       { ask: () => "Finalise with the ticked winner(s)?",
                 run: () => call("resolveTie", { ids: [...root.querySelectorAll(".cfTie:checked")].map(x => x.value) }), ok: () => "Tie resolved and results finalised." }
  };
  async function act(a, btn) {
    const A = ACTS[a];
    if (A.ask && !confirm(A.ask())) return;
    btn.disabled = true;
    const label = btn.textContent;
    btn.innerHTML = `<span class="spinner"></span> ` + esc(label);
    try { const d = await A.run(); await load(); showMsg("cfMsg", A.ok(d), false); }
    catch (err) { showMsg("cfMsg", err.message, true); btn.textContent = label; btn.disabled = false; }
  }

  async function loadActivity() {
    const box = root.querySelector("#cfLog");
    try {
      const rows = (await fetchSheet(DOMAIN.audit, "AuditLog")).filter(r => r.Domain === "election").slice(-20).reverse();
      box.innerHTML = rows.length ? rows.map(r => `<div>${esc(dt(r.Timestamp))} · <b>${esc(r.Action)}</b> ${esc(r.HexCode)} ${esc(r.Detail)} ${esc(r["New Value"])}</div>`).join("")
        : "No election activity yet.";
    } catch (_) { box.textContent = ""; }
  }

  async function load() {
    C = await call("adminCtx");
    root.hidden = false; render();
  }
  const role0 = (JSON.parse(localStorage.getItem("SMMC_USER") || "{}").role || "").toLowerCase();
  if (role0 === "admin") loading("Loading election…");   // only admins can ever see this panel
  load().catch(err => {                                 // admins see why it failed; everyone else sees nothing
    const role = (JSON.parse(localStorage.getItem("SMMC_USER") || "{}").role || "").toLowerCase();
    if (role !== "admin") { root.hidden = true; return; }
    root.hidden = false;
    root.innerHTML = `<div class="section-head" id="committee-formation"><h2>Committee Formation</h2><p>Nominations, seconding, voting and appointment.</p></div>
<div class="panel"><div class="fn-message visible error">Can't load the election: ${esc(err.message)}.
${/Unknown action/i.test(err.message) ? "The Committee nominations web app is still running the old version. Push and redeploy it (New version) on the same deployment." : ""}</div></div>`;
  });
})();
