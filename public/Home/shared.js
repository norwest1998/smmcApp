const TOKEN_KEY = "SMMC_TOKEN";
const PUBLIC_PAGES = ["login.html"];
if (!PUBLIC_PAGES.some(p => location.pathname.endsWith(p)) && !localStorage.getItem(TOKEN_KEY)) {
    location.replace("login.html?next=" + encodeURIComponent(location.pathname + location.search));
}
function logout() { localStorage.clear(); location.replace("login.html"); }

const ADMIN_CACHE_KEY = "SMMC_ADMIN_DATA_v2";

function readAdminCache(...keys) {
    try {
        const all = JSON.parse(localStorage.getItem(ADMIN_CACHE_KEY));
        if (!all) return null;
        if (!keys.length) return all;
        return Object.fromEntries(keys.map(k => [k, all[k]]));
    } catch (e) {
        console.warn("Admin cache parse error", e);
        return null;
    }
}

const GATEWAY_URL = location.origin + "/gateway"; 
// Back-end web apps are reached only through dataGateway (its Forward.js). These are target names, not URLs:
// gw(payload, FILE_GATEWAY_URL) is sent to GATEWAY_URL as { action: "forward", target: "fileGateway", body: payload }.
const FILE_GATEWAY_URL = "fileGateway";
const TEMPLATE_GW_URL = "emailTemplates";
const EMAIL_GATEWAY_URL = "emailGateway";
const RESULT_PROCESSOR_URL = "resultsScheduler";

/** True when `url` names a back-end target (forwarded by dataGateway) rather than a real URL. */
const isTarget = url => !!url && url.indexOf("://") < 0;

const DOMAIN = {
    members:   "members",
    documents: "documents",
    calendar:  "calendar",
    apps:      "apps",
    notes:     "notes",
    audit:     "audit",
    tracking:  "tracking",
    results:   "results",
    requests:  "requests",
    media:     "media",
    racing:    "racing",
    users:     "users"  
};

// ===== Event Filters / Series metadata =====
const DEFAULT_INSIGNIA = "/Home/images/classes/smmc-logo.png";

const EventFilters = {
  series: {},            // lowercase ID -> {id,key,name,classes[],insignia,spreadsheetId}
  classes: [],           // ClassNames that at least one series uses
  classInsignia: {},     // lowercase ClassName -> image URL (from the Classes sheet)
  state: JSON.parse(localStorage.getItem("SMMC_EVF") || '{"cls":"all","series":"all"}'),
  _p: null,

  load() {
    return this._p || (this._p = (async () => {
      const safe = (d, s) => fetchSheet(d, s).catch(e => { console.warn("EventFilters:", s, e); return []; });
      const [cls, ser] = await Promise.all([safe(DOMAIN.members, "Classes"), safe(DOMAIN.racing, "Series")]);
      ser.forEach(s => {
        const id = String(s.ID || "").trim(); if (!id) return;
        this.series[id.toLowerCase()] = {
          id, key: id.toLowerCase(), name: s.SeriesName || id,
          classes: String(s.AllowedClasses || "").split(",").map(x => x.trim()).filter(Boolean),
          insignia: s.Insignia || DEFAULT_INSIGNIA,
          spreadsheetId: String(s.SpreadsheetID || s.SpreadsheetId || "").trim()
        };
      });
      cls.forEach(c => {
        const n = String(c.ClassName || "").trim().toLowerCase(), u = this._imgUrl(c.Insignia);
        if (n && u) this.classInsignia[n] = u;
      });
      console.info("EventFilters class insignia:", Object.keys(this.classInsignia).length + "/" + cls.length,
        cls.length ? "sample Insignia value: " + JSON.stringify(cls[0].Insignia) : "(Classes sheet returned no rows)");
      const used = new Set(Object.values(this.series).flatMap(s => s.classes));
      const names = cls.map(c => String(c.ClassName || "").trim()).filter(c => used.has(c));
      this.classes = names.length ? names : [...used];
      return this;
    })().catch(e => { this._p = null; throw e; }));   // don't cache a failure
  },

  get: id => EventFilters.series[String(id || "").toLowerCase()] || null,
  all: () => Object.values(EventFilters.series),
  withResults: () => EventFilters.all().filter(s => s.spreadsheetId),
  // blank AllowedClasses = open to all classes
  forClass: c => EventFilters.all().filter(s => c === "all" || !s.classes.length || s.classes.includes(c)),
  // Insignia cell may hold a full URL, a site path, or a bare Drive file ID
  _imgUrl(v) {
    if (v && typeof v === "object") v = v.url || v.src || "";   // not a usable value (e.g. an in-cell image)
    v = String(v || "").trim();
    if (!v || v === "CellImage" || v === "[object Object]") return "";
    if (/^<svg[\s>]/i.test(v)) {   // inline SVG markup (e.g. Marblehead) -> data URI; currentColor would render black
      v = v.replace(/currentColor/g, "#cfe8ee").replace(/width="1em"/, 'width="64"').replace(/height="1em"/, 'height="64"');
      return "data:image/svg+xml;utf8," + encodeURIComponent(v);
    }
    if (/^(https?:)?\/\//i.test(v) || v.startsWith("/") || v.startsWith("data:")) return v;
    if (/^[\w-]{20,}$/.test(v)) return "https://drive.google.com/thumbnail?id=" + v + "&sz=s128";
    return v;
  },
  classImage(name) {
    const n = String(name || "").trim().toLowerCase();
    if (this.classInsignia[n]) return this.classInsignia[n];   // the class's own insignia first
    const s = this.all().find(s => s.classes.length === 1 && s.classes[0].toLowerCase() === n);
     return s ? s.insignia : DEFAULT_INSIGNIA;
  },

  set(k, v) {
    this.state[k] = v;
    if (k === "cls" && this.state.series !== "all" &&
        !this.forClass(v).some(s => s.key === this.state.series)) this.state.series = "all";
    localStorage.setItem("SMMC_EVF", JSON.stringify(this.state));
  },

  // Events without a seriesId are not sailing events: shown only when unfiltered
  match(sid) {
    const { cls, series } = this.state, s = this.get(sid);
    if (!s) return cls === "all" && series === "all";
    return (series === "all" || s.key === series) &&
           (cls === "all" || !s.classes.length || s.classes.includes(cls));
  }
};

const STD_DISCARDS = { thresholds: [4, 8, 16, 24], repeat: 8 };

function parseDiscardRule(s) {
    const std = () => ({ thresholds: [...STD_DISCARDS.thresholds], repeat: STD_DISCARDS.repeat });
    if (s == null || String(s).trim() === "") return std();
    let o; try { o = typeof s === "string" ? JSON.parse(s) : s; } catch { return std(); }
    if (Array.isArray(o.thresholds))
        return { thresholds: o.thresholds.map(Number).filter(n => n > 0).sort((a, b) => a - b), repeat: Number(o.repeat) || 0 };
    if (o.drop > 0 && o.after > 0) return { thresholds: Array(Number(o.drop)).fill(Number(o.after)), repeat: 0 };
    return std();
}

function discardCount(rule, races) {
    const t = rule.thresholds;
    let n = t.filter(x => races >= x).length;
    if (rule.repeat > 0 && t.length) {
        const last = t[t.length - 1];
        if (races > last) n += Math.floor((races - last) / rule.repeat);
    }
    return n;
}

// scores = competitor's race scores; racesCompleted = races completed in the series
function applyDiscards(scores, rule, racesCompleted, scoringSystem) {
    const n = Math.min(discardCount(rule, racesCompleted), Math.max(scores.length - 1, 0)); // always keep 1
    const hi = scoringSystem === "high_point";
    const dropIdx = new Set(scores.map((v, i) => [v, i])
        .sort((a, b) => hi ? a[0] - b[0] : b[0] - a[0]).slice(0, n).map(x => x[1]));
    return { counted: scores.filter((_, i) => !dropIdx.has(i)), dropped: [...dropIdx] };
}

// READ OPERATIONS -> Switched to POST to avoid Google Apps Script redirecting GETs to HTML Auth Pages
async function fetchSheet(domain, sheetName, hexKey = null) {
    const action = hexKey ? "display" : "fetch";
    const data = await gw({ action: action, domain: domain, sheet: sheetName, hexKey: hexKey}); 
 
    const rows = data.values ?? [];
    return rows;   // schema drift is checked by the gateway's daily trigger, not on every page load
}

// One page of audit rows, newest first, filtered on the gateway. opts: { limit, filterDomain, from, to, offset, recordId }.
// Returns { values (oldest first), next } where next is the offset for the following page, or null.
async function fetchAuditPage(opts = {}) {
    const data = await gw({ action: "auditTail", domain: DOMAIN.audit, sheet: "AuditLog", limit: 300, ...opts });
    return { values: data.values ?? [], next: data.next ?? null };
}

async function searchSheet(domain, sheetName, filtersArray) {

    const data = (await gw({ action: "search", domain: domain, sheet: sheetName, filters: filtersArray  }));
    return data.values ?? [];
}

async function batchFetchSheets(requestsArray) {
     
    const data = await gw({ action: "batchFetch", requests: requestsArray });  

    return data.results;
}

async function viewRecordModal(domain, sheetName, encodedRowData) {
    let record;
    try {
        record = JSON.parse(decodeURIComponent(encodedRowData));
    } catch(e) {
        console.error("Could not parse record data:", e);
        alert("Invalid record data format.");
        return;
    }

    let overlay = document.getElementById("recordViewerModal");
    if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "recordViewerModal";
        overlay.className = "drawer-overlay";
        overlay.innerHTML = `
            <div class="drawer">
                <div class="drawer-header">
                    <h4 id="rvm-title">Record Details</h4>
                    <button class="drawer-close" onclick="document.getElementById('recordViewerModal').classList.remove('open')">✕</button>
                </div>
                <div class="drawer-body">
                    <div id="rvm-content" class="detail-grid"></div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        
        overlay.addEventListener("click", e => {
            if (e.target === overlay) overlay.classList.remove("open");
        });
    }

    document.getElementById("rvm-title").textContent = `${sheetName} Record`;
    document.getElementById("rvm-content").innerHTML = `
        <div style="grid-column: 1/-1; text-align:center; padding: 20px;">
            <span class="spinner"></span> Loading layout...
        </div>`;
    
    overlay.classList.add("open");

    try {
        const data = record;
        if (data.error) throw new Error(data.error);
        
        const layoutKeys = data.layout || Object.keys(record);

        const html = layoutKeys.map(key => {
            const val = record[key];
            const displayVal = (val !== undefined && val !== null && val !== "") ? val : "—";
            return `
            <div class="detail-item">
                <span class="detail-label">${escapeHtml(key)}</span>
                <span class="detail-value">${escapeHtml(displayVal)}</span>
            </div>`;
        }).join("");

        document.getElementById("rvm-content").innerHTML = html;

    } catch (err) {
        document.getElementById("rvm-content").innerHTML = `
            <div style="grid-column: 1/-1; color: #ff6b6b; padding: 10px;">
                Failed to load layout: ${escapeHtml(err.message)}
            </div>`;
    }
}


const _schemaSent = new Set();
async function registerSchema(domain, sheetName, rows) {
    const k = domain + "|" + sheetName;
    if (_schemaSent.has(k)) return;
    _schemaSent.add(k);
    if (!Array.isArray(rows) || rows.length === 0) return;
    const columns = Object.keys(rows[0]);
    try {
        await gw({ action: "registerSchema", domain: domain, sheet: sheetName, columns:  columns, rowCount: rows.length });
        return true;
    } catch (e) {
        // Silent — schema registration must never break the calling page
        console.warn("SchemaRegistry update failed:", e);
    }
}

function warnGateway(data) { (data && data.warnings || []).forEach(w => console.warn("Gateway:", w)); }

async function updateSheet(domain, sheetName, hexKey, updates) {
    warnGateway(await gw({ action: "update", domain: domain, sheet: sheetName, hexKey: hexKey, update: updates }));
    localStorage.removeItem(ADMIN_CACHE_KEY);   // admin dashboard re-reads fresh data
    return true;
}

async function appendSheet(domain, sheetName, rowData) {
    warnGateway(await gw({ action: "append", domain: domain, sheet: sheetName, rowData: rowData }));
    localStorage.removeItem(ADMIN_CACHE_KEY);   // admin dashboard re-reads fresh data
    return true;
}

// Several writes in ONE gateway request. ops: [{ op:"append"|"update"|"delete", domain, sheet, hexKey?, rowData?, updates? }]
// Runs in order, stops at the first failure (earlier ops stay applied). If the gateway predates batchWrite it
// answers exactly "Forbidden" before running anything, so we fall back to one request per op.
async function batchWrite(ops) {
    if (ops.length > 50) {                       // gateway limit is 50 ops per request
        let completed = 0;
        for (let i = 0; i < ops.length; i += 50) completed += (await batchWrite(ops.slice(i, i + 50))).completed || 0;
        return { success: true, completed };
    }
    try {
        const data = await gw({ action: "batchWrite", ops: ops });
        warnGateway(data);
        localStorage.removeItem(ADMIN_CACHE_KEY);
        return data;
    } catch (e) {
        if (e.message !== "Forbidden") throw e;
        for (const o of ops) {
            if (o.op === "append")      await appendSheet(o.domain, o.sheet, o.rowData);
            else if (o.op === "update") await updateSheet(o.domain, o.sheet, o.hexKey, o.updates);
            else if (o.op === "delete") await deleteRow(o.domain, o.sheet, o.hexKey);
        }
        return { success: true, completed: ops.length, fallback: true };
    }
}

// Reload after a save that has already succeeded, without making the user wait for it.
function inBackground(promise, label = "Background refresh") {
    Promise.resolve(promise).catch(e => console.warn(label + " failed:", e));
}

async function deleteRow(domain, sheetName, hexKey) {    
    await gw({ action: "delete", domain: domain, sheet: sheetName, hexKey: hexKey });
    localStorage.removeItem(ADMIN_CACHE_KEY);   // admin dashboard re-reads fresh data
    return true;
}

// RESTORED HTTP GET WRAPPER (Used strictly for external endpoints that don't support our POST structure)
async function gwGet(payload, url) {
    if (isTarget(url)) return gw({ action: "forward", target: url, method: "get", body: payload });
    const params = new URLSearchParams(payload);
    params.append("_ts", String(Date.now())); // Cache buster
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) params.append("token", token);
    
    const res = await fetch(`${url}?${params.toString()}`, { cache: "no-store" });
    const text = await res.text();
    let data; 
    try { 
        data = JSON.parse(text); 
    } catch(e) { 
        throw new Error("Invalid Server Response"); 
    }
    
    if (data.code === "AUTH" && !["login","requestCode","verifyCode","passwordLogin"].includes(payload.action)) {
        logout(); 
        throw new Error("Session expired");
    }
    if (data.error) throw new Error(data.error);
    return data;
}

// Drive Operations
async function fetchDriveFolder(folderKey) {
    return (await gwGet({ action: "listFolder", folder: folderKey }, FILE_GATEWAY_URL)).files || [];
}

async function fetchDriveFile(fileId) {
    return (await gwGet({ action: "readFile", file: fileId, fileId: fileId }, FILE_GATEWAY_URL)).content || null;
}

async function triggerResultsProcessing() {
    return (await gwGet({ action: "triggerResults"}, RESULT_PROCESSOR_URL));
}

async function apiGet(action, extra = {}) {  
    return (await gw({ action, ...extra }));
}

async function gw(payload, url = GATEWAY_URL) {
    if (isTarget(url)) return gw({ action: "forward", target: url, method: "post", body: payload });
    const clientPayload = {
        userAgent: navigator.userAgent.slice(0, 200),
        ...payload,
        token: localStorage.getItem(TOKEN_KEY)
    };
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(clientPayload)
    }); 
    const text = await res.text();
    let data; 
    try { 
        data = JSON.parse(text); 
    } catch(e) { 
        throw new Error("Invalid Server Response"); 
    }
    if (data.code === "AUTH" && !["login","requestCode","verifyCode","passwordLogin"].includes(payload.action)) {
        logout(); 
        throw new Error("Session expired");
    }
    if (data.error) throw new Error(data.error);
    return data;
}

// Level 2: Throttled Page-View Beacon
function initPageTelemetry() {
    const token = localStorage.getItem(TOKEN_KEY);
    const path = location.pathname.split("/").pop() || "index.html";
    if (!token || PUBLIC_PAGES.some(p => path.endsWith(p))) return;

    const key = "SMMC_PV_" + path;
    const last = Number(sessionStorage.getItem(key) || 0);
    const now = Date.now();
    
    // Client-side debounce: at most 1 beacon per page every 15 minutes
    if (now - last < 15 * 60 * 1000) return;

    sessionStorage.setItem(key, String(now));
    // Fire-and-forget: silently captures telemetry without hindering user execution
    gw({ action: "trackPageView", page: path }).catch(() => {});
}
document.addEventListener("DOMContentLoaded", initPageTelemetry);

// Utilities
const ROLE_RANK = JSON.parse(localStorage.getItem("SMMC_ROLES") || "null") || { viewer: 1, coord: 2, editor: 3, admin: 4 };
async function refreshRoles() {          // ranks are configured in Users > Access > Roles
  if (!localStorage.getItem(TOKEN_KEY) || Date.now() - Number(localStorage.getItem("SMMC_ROLES_AT") || 0) < 3600000) return;
  try {
    const d = await gw({ action: "getRoles" }), r = {};
    d.roles.filter(x => x.active).forEach(x => r[x.role] = x.rank);
    localStorage.setItem("SMMC_ROLES", JSON.stringify(r)); localStorage.setItem("SMMC_ROLES_AT", String(Date.now()));
    Object.keys(ROLE_RANK).forEach(k => delete ROLE_RANK[k]); Object.assign(ROLE_RANK, r); applyRoles();
  } catch (e) {}
}
document.addEventListener("DOMContentLoaded", refreshRoles);
function applyRoles() {
  const r = ROLE_RANK[(JSON.parse(localStorage.getItem("SMMC_USER") || "{}")).role] || 0;
  document.querySelectorAll("[data-min-role]").forEach(el => { if (r < ROLE_RANK[el.dataset.minRole]) el.style.display = "none"; });
}
document.addEventListener("DOMContentLoaded", applyRoles);

function fmtTime(iso){
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const yyyy = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}/${MM}/${dd} ${hh}:${mm}`;
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
}

// Account badge (top-right of .nav-glass)
const Account = {
  mount() {
    const hdr = document.querySelector(".nav-glass");
    if (!hdr || hdr.querySelector(".acct")) return;
    const u = JSON.parse(localStorage.getItem("SMMC_USER") || "null");
    if (!u) return;
    const src = (u.name || u.email || "?").trim();
    const parts = src.split(/[\s@.]+/).filter(Boolean);
    const ini = ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
    const role = u.role || "viewer", lvl = ROLE_RANK[role] || 0;
    const cap = role.charAt(0).toUpperCase() + role.slice(1);
    const el = document.createElement("div");
    el.className = "acct"; el.tabIndex = 0;
    el.innerHTML = `
      <div class="acct-icon">${escapeHtml(ini)}</div>
      <div class="acct-card">
        <strong>${escapeHtml(u.name || "—")}</strong>
        <div><span>Email</span>${escapeHtml(u.email || "—")}</div>
        <div><span>Role</span>${escapeHtml(cap)}</div>
        <div><span>Access</span>Level ${lvl} of ${Math.max(...Object.values(ROLE_RANK))}</div>
        <a href="#" onclick="logout();return false;">Sign out</a>
      </div>`;
    hdr.appendChild(el);
  }
};
document.addEventListener("DOMContentLoaded", () => Account.mount());

const _acctCss = document.createElement("style");
_acctCss.textContent = `
.acct{position:relative;padding-left:12px;flex:none}
.nav-glass .nav-links,.nav-glass .nav-toggle{margin-left:auto}
.acct-icon{width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  font-size:13px;font-weight:700;cursor:pointer;background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.3);color:#fff}
.acct-card{display:none;position:absolute;right:0;top:100%;min-width:230px;padding:12px 14px;border-radius:10px;z-index:1000;
  background:#12304a;border:1px solid rgba(255,255,255,.2);box-shadow:0 8px 24px rgba(0,0,0,.4);font-size:13px;color:#fff}
.acct:hover .acct-card,.acct:focus-within .acct-card{display:block}
.acct-card strong{display:block;font-size:14px;margin-bottom:6px}
.acct-card div{margin:3px 0}
.acct-card span{display:inline-block;width:56px;opacity:.6}
.acct-card a{display:block;margin-top:8px;color:#ff8b8b;font-size:12px}`;
document.head.appendChild(_acctCss);