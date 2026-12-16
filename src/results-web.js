// Public series results, replacing the published Overall Results sheets.
//   /results                          list of series
//   /results/series/:id?season=2026-27        the series table (add &embed=1 inside an iframe)
//   /results/series/:id.json?season=...       the same data
//   /results/embed.js                          optional helper: resizes iframes marked data-smmc-results
const express = require("express");
const D = require("./scoring/data");

const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(iso); };
const score = v => (typeof v === "number" ? String(Math.round(v * 100) / 100) : esc(v));

const CSS = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1b2733;--mute:#6b7785;--line:#dde3ea;--head:#0b3a66;--hi:#fff2cc;--alt:#f6f9fc}
@media (prefers-color-scheme:dark){:root{--bg:#10171f;--fg:#e6edf3;--mute:#93a1b0;--line:#26323f;--head:#1d5c99;--hi:#4a3f12;--alt:#16202a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.4 system-ui,Segoe UI,Roboto,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:12px}body.embed .wrap{padding:4px}
h1{font-size:1.25rem;margin:.2rem 0}.sub{color:var(--mute);margin:0 0 .8rem;font-size:.9rem}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:8px}
table{border-collapse:collapse;width:100%;min-width:480px}th,td{padding:7px 9px;text-align:center;border-bottom:1px solid var(--line);white-space:nowrap}
th{background:var(--head);color:#fff;font-weight:600;position:sticky;top:0}th small{display:block;font-weight:400;opacity:.8}
td.name,th.name{text-align:left}tr:nth-child(even) td{background:var(--alt)}td.rank{font-weight:700}
.drop{color:var(--mute);text-decoration:line-through}.a9{background:var(--hi)!important}.net{font-weight:700}
.empty{padding:2rem;text-align:center;color:var(--mute)}a{color:var(--head)}
select{font:inherit;padding:4px}.note{color:var(--mute);font-size:.8rem;margin-top:.6rem}`;

function page(title, body, embed) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head>
<body class="${embed ? "embed" : ""}"><div class="wrap">${body}</div>
<script>(function(){var last=0;function h(){var n=Math.ceil(document.querySelector(".wrap").getBoundingClientRect().height);if(n!==last){last=n;parent.postMessage({type:"smmc-results-height",height:n},"*")}}
addEventListener("load",h);addEventListener("resize",h);if(window.ResizeObserver)new ResizeObserver(h).observe(document.querySelector(".wrap"))})();</script></body></html>`;
}

function table(d) {
  if (!d.rounds.length) return `<div class="empty">No rounds have been scored yet.</div>`;
  const boat = d.series.entryType === "boat";
  const head = `<tr><th>Pos</th>${boat ? "<th>Sail</th>" : ""}<th class="name">Competitor</th><th>Att</th>` +
    d.rounds.map(r => `<th>Round ${esc(r.roundNo)}<small>${fmtDate(r.date)}</small></th>`).join("") + `<th>Discard</th><th>Net</th></tr>`;
  const rows = d.rows.map(r => `<tr><td class="rank">${r.rank}</td>${boat ? `<td>${esc(r.sail)}</td>` : ""}<td class="name">${esc(r.member)}</td><td>${r.att}</td>` +
    r.scores.map((v, j) => `<td class="${r.avg[j] ? "a9" : ""}${r.drops[j] ? " drop" : ""}" ${r.avg[j] ? 'title="RRS A9 average score"' : ""}>${score(v)}</td>`).join("") +
    `<td>${score(r.discardSum)}</td><td class="net">${score(r.net)}</td></tr>`).join("");
  return `<div class="scroll"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>
<p class="note">${d.discards ? `Worst ${d.discards} round${d.discards > 1 ? "s" : ""} dropped (struck through). ` : ""}Shaded scores are RRS A9 averages. ${d.scoringSystem === "highpoint" ? "Highest points win." : "Lowest points win."}</p>`;
}

function createResultsWeb({ db, config }) {
  const router = express.Router();
  const frame = () => {   // who may embed these pages: this site, ALLOWED_ORIGINS and EMBED_ORIGINS
    const list = ["'self'", ...(config.allowedOrigins || []), ...(config.embedOrigins || [])];
    return list.includes("*") ? "*" : list.join(" ");
  };
  router.use((req, res, next) => {
    res.set("Content-Security-Policy", `frame-ancestors ${frame()}`);
    res.set("Cache-Control", "public, max-age=60");
    next();
  });

  router.get("/", (req, res) => {
    const ctx = D.context(db), embed = req.query.embed === "1";
    const items = ctx.seriesList.filter(s => s.resolvedFormat).map(s =>
      `<li><a href="series/${encodeURIComponent(s.id)}${embed ? "?embed=1" : ""}">${esc(s.name)}</a></li>`).join("");
    res.type("html").send(page("Series results", `<h1>Series results</h1><p class="sub">Season ${esc(ctx.season)}</p><ul>${items}</ul>`, embed));
  });

  router.get("/embed.js", (_req, res) => res.type("js").send(
    `addEventListener("message",function(e){if(!e.data||e.data.type!=="smmc-results-height")return;` +
    `document.querySelectorAll("iframe[data-smmc-results]").forEach(function(f){if(f.contentWindow===e.source)f.style.height=(e.data.height+4)+"px"})});`));

  router.get("/series/:id", (req, res) => {
    const json = /\.json$/.test(req.params.id), id = req.params.id.replace(/\.json$/, ""), embed = req.query.embed === "1";
    try {
      const ctx = D.context(db), d = D.standings(db, id, req.query.season, ctx);
      if (json) return res.json(d);
      const seasons = db.prepare("SELECT DISTINCT season FROM rounds WHERE lower(trim(series_id)) = ? ORDER BY season DESC").all(id.toLowerCase()).map(r => String(r.season).trim()).filter(Boolean);
      const sel = seasons.length > 1 ? `<select onchange="location.search='?season='+this.value+'${embed ? "&embed=1" : ""}'">${seasons.map(x => `<option${x === d.season ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>` : esc(d.season);
      res.type("html").send(page(d.series.name + " results", `<h1>${esc(d.series.name)}</h1><p class="sub">Season ${sel}</p>${table(d)}`, embed));
    } catch (e) {
      if (json) return res.status(404).json({ error: e.message });
      res.status(404).type("html").send(page("Not found", `<div class="empty">${esc(e.message)}</div>`, embed));
    }
  });
  return router;
}

module.exports = { createResultsWeb };
