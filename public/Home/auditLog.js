// auditLog.js — shared audit log module
// Requires: GATEWAY_URL, DOMAIN, fetchSheet, escapeHtml, fmtTime to be defined in host page
// Each page should include: <meta name="smmc-domain" content="members">
// Valid values: any DOMAIN key, or "all" for no default filter.

const AuditLog = {
    entries: [],
    domainFilter: 'all',
    limit: 300,                       // page size; "Load older" fetches the next page (90 days live, then archive)
    next: null,

    init() {
        const meta        = document.querySelector('meta[name="smmc-domain"]');
        const domain      = meta?.content?.toLowerCase() || 'all';
        const label       = domain === 'all' ? 'All' : domain.charAt(0).toUpperCase() + domain.slice(1);

        this.domainFilter  = domain;
        this.primaryDomain = domain;
        document.getElementById('auditFilterMembers').textContent = label;
        document.getElementById('auditSearch').addEventListener('input', () => this.render());
        document.getElementById('refreshLogBtn').addEventListener('click', () => this.load());
        document.getElementById('auditOlderBtn').addEventListener('click', () => this.load(true));
        ['auditFrom', 'auditTo'].forEach(id => document.getElementById(id).addEventListener('change', () => this.load()));
        document.getElementById('auditFilterMembers').addEventListener('click', () => this.setFilter(this.primaryDomain));
        const ddWrap = this._buildDomainDropdown();
        document.getElementById('auditFilterAll').replaceWith(ddWrap);
        this.load();
    },

    setFilter(filter) {
        this.domainFilter = filter === 'all' ? 'all' : filter;
        document.getElementById('auditFilterMembers').classList.toggle('active', filter === this.primaryDomain);
        const dd = document.getElementById('auditFilterAllBtn');
        if (dd) dd.classList.toggle('active', filter !== this.primaryDomain);
        this.load();                  // filtered on the gateway, so quiet domains still fill a page
    },

    _buildDomainDropdown() {
        const allDomains = Object.keys(DOMAIN).filter(k => this.primaryDomain === 'all' || k !== this.primaryDomain);
        const wrapper = document.createElement('div');
        wrapper.className = 'audit-dropdown-wrap';
        wrapper.style.cssText = 'position:relative;display:inline-block;';
        wrapper.innerHTML = `
            <button id="auditFilterAllBtn">All ▾</button>
            <div id="auditDomainMenu" style="display:none;position:absolute;top:100%;left:0;z-index:100;
                background:var(--ocean-mid);border:1px solid var(--glass-border);border-radius:6px;min-width:120px;padding:4px 0;margin-top:2px;">
                <div class="audit-domain-item" style="padding:6px 12px;cursor:pointer;font-size:12px;">All</div>
                ${allDomains.map(k => `
                <div class="audit-domain-item" data-domain="${k}"
                    style="padding:6px 12px;cursor:pointer;font-size:12px;text-transform:capitalize;">${k}</div>
                `).join('')}
            </div>`;

        wrapper.querySelector('#auditFilterAllBtn').addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleDropdown();
        });
        wrapper.querySelector('#auditDomainMenu').addEventListener('click', (e) => {
            e.stopPropagation();
        });

        wrapper.querySelector('.audit-domain-item').addEventListener('click', () => {
            this.setFilter('all');
            this._toggleDropdown();
        });

        wrapper.querySelectorAll('.audit-domain-item[data-domain]').forEach(el => {
            el.addEventListener('click', () => {
                this.setFilter(el.dataset.domain);
                this._toggleDropdown();
            });
        });

        // Close on outside click
        document.addEventListener('click', () => {
            const menu = document.getElementById('auditDomainMenu');
            if (menu) menu.style.display = 'none';
        });

        return wrapper;
    },

    _toggleDropdown() {
        const menu = document.getElementById('auditDomainMenu');
        if (menu) menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
    },

    async load(older = false) {
        const btn = document.getElementById('auditOlderBtn');
        try {
            const page = await fetchAuditPage({
                limit:        this.limit,
                filterDomain: this.domainFilter === 'all' ? '' : this.domainFilter,
                from:         document.getElementById('auditFrom').value,
                to:           document.getElementById('auditTo').value,
                offset:       older ? this.next : 0
            });
            const rows = page.values.map(r => {
                const user = String(r["User"] || "");
                const sid  = r["SessionID"] || (user.match(/\[([^\]]+)\]\s*$/) || [])[1] || "";
                return {
                    hexCode:    r["HexCode"]   || "",
                    timestamp:  r["Timestamp"] || "",
                    memberName: user.replace(/\s*\[[^\]]+\]\s*$/, ""),
                    email:      r["Email"]     || "",
                    sessionId:  sid,
                    action:     r["Action"]    || "",
                    domain:     r["Domain"]    || "",
                    sheet:      r["Sheet"]     || "",
                    field:      r["Detail"]    || "",
                    before:     r["Old Value"] || "",
                    after:      r["New Value"] || "",
                    success:    r["Success"]   || ""
                };
            }).reverse();
            this.entries = older ? this.entries.concat(rows) : rows;
            this.next = page.next;
            btn.style.display = this.next != null ? '' : 'none';
            this.render();
        } catch (err) {
            if (older) { btn.textContent = 'Load older (failed, retry)'; return; }
            document.getElementById('auditBody').innerHTML = '';
            document.getElementById('auditEmpty').style.display = 'block';
            document.getElementById('auditEmpty').textContent = 'Error loading audit log: ' + err.message;
        }
        btn.textContent = 'Load older';
    },

    // Shared overlay for the entry and session modals. Click outside or press Esc to close.
    _modal(title, html) {
        let ov = document.getElementById('auditModal');
        if (!ov) {
            ov = document.createElement('div');
            ov.id = 'auditModal';
            ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:1000;display:flex;align-items:center;justify-content:center;';
            ov.addEventListener('click', e => { if (e.target === ov || e.target.dataset.close) ov.remove(); });
            document.addEventListener('keydown', e => { if (e.key === 'Escape') document.getElementById('auditModal')?.remove(); });
            document.body.appendChild(ov);
        }
        ov.innerHTML = `<div class="panel" style="max-width:760px;width:94%;max-height:80vh;overflow:auto;padding:16px 18px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                <h3 style="margin:0;">${escapeHtml(title)}</h3>
                <button class="btn btn-ghost" data-close="1" style="padding:3px 10px;font-size:11px;">Close</button>
            </div>${html}</div>`;
    },

    // Page views for one session (admins only; others get the gateway's refusal as a message).
    async showSession(sid) {
        this._modal('Session ' + sid, '<span class="spinner"></span> Loading page views…');
        try {
            const res = await apiGet("getSessionPageViews", { sessionId: sid });
            const v = res.values || [];
            this._modal('Session ' + sid, v.length ? `<table class="log-table"><thead><tr><th>Time</th><th>Page</th><th>User</th></tr></thead><tbody>${
                v.map(x => `<tr><td style="white-space:nowrap;">${fmtTime(x.Timestamp)}</td><td>${escapeHtml(x.Page)}</td><td>${escapeHtml(x.Email)}</td></tr>`).join('')
            }</tbody></table>` : '<p>No page views recorded for this session.</p>');
        } catch (err) {
            this._modal('Session ' + sid, `<p>${escapeHtml(err.message)}</p>`);
        }
    },

    _json(v) {
        const t = String(v ?? '').trim();
        if (!t.startsWith('{')) return null;
        try { const o = JSON.parse(t); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (_) { return null; }
    },

    _cell(v) {
        const t = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
        return t === '' ? '<span style="opacity:.4">—</span>' : escapeHtml(t);
    },

    // Full entry: details, then Old vs New. JSON records are compared field by field with changes highlighted.
    showEntry(i) {
        const e = this._shown[i];
        if (!e) return;
        const isError = this._isError(e);
        const meta = [
            ['Time', fmtTime(e.timestamp)], ['User', escapeHtml(e.memberName)], ['Email', escapeHtml(e.email)],
            ['Session', e.sessionId ? `<a href="#" onclick="event.preventDefault();AuditLog.showSession('${escapeHtml(e.sessionId)}')">${escapeHtml(e.sessionId)}</a>` : ''],
            ['Domain / Sheet', escapeHtml([e.domain, e.sheet].filter(Boolean).join(' / '))], ['Action', escapeHtml(e.action)],
            ['Key', `<span style="font-family:monospace;">${escapeHtml(e.hexCode)}</span>`], ['Field', escapeHtml(e.field)],
            ['Status', `<span class="badge ${isError ? 'badge-expired' : 'badge-full'}">${isError ? 'Fail' : 'OK'}</span>`]
        ].filter(([, v]) => v).map(([k, v]) =>
            `<div style="font-size:11px;color:var(--foam-dim);">${k}</div><div style="word-break:break-word;">${v}</div>`).join('');

        const ob = this._json(e.before), na = this._json(e.after);
        let cmp;
        if (ob || na) {
            const keys = [...new Set([...Object.keys(ob || {}), ...Object.keys(na || {})])];
            cmp = `<table class="log-table"><thead><tr><th>Field</th>${ob ? '<th>Old Record</th>' : ''}${na ? '<th>New Record</th>' : ''}</tr></thead><tbody>${
                keys.map(k => {
                    const changed = ob && na && JSON.stringify(ob[k]) !== JSON.stringify(na[k]);
                    return `<tr style="${changed ? 'background:rgba(255,200,0,.12);' : ''}"><td><strong>${escapeHtml(k)}</strong></td>${
                        ob ? `<td style="word-break:break-word;">${this._cell(ob[k])}</td>` : ''}${
                        na ? `<td style="word-break:break-word;">${this._cell(na[k])}</td>` : ''}</tr>`;
                }).join('')}</tbody></table>`;
        } else {
            const box = (label, v, err) => `<div style="flex:1;min-width:220px;"><div style="font-size:11px;color:var(--foam-dim);margin-bottom:4px;">${label}</div>
                <div style="white-space:pre-wrap;word-break:break-word;background:rgba(0,0,0,.25);border:1px solid var(--glass-border);border-radius:8px;padding:8px 10px;">${
                err ? `<span class="val-error">${this._cell(v)}</span>` : this._cell(v)}</div></div>`;
            cmp = `<div style="display:flex;gap:12px;flex-wrap:wrap;">${box('Old Value', e.before)}${box('New Value', e.after, isError)}</div>`;
        }
        this._modal('Audit entry', `<div style="display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin-bottom:14px;">${meta}</div>${cmp}`);
    },

    _isError(e) {
        return String(e.success || '').toLowerCase() === 'failed' || String(e.after || '').startsWith('ERROR:');
    },

    // One-line preview for the table; the modal shows everything.
    _preview(e) {
        const ob = this._json(e.before), na = this._json(e.after);
        if (ob || na) {
            const n = Object.keys(na || ob).length;
            const ch = ob && na ? Object.keys({ ...ob, ...na }).filter(k => JSON.stringify(ob[k]) !== JSON.stringify(na[k])).length : null;
            return ch != null ? `${ch} field${ch === 1 ? '' : 's'} changed` : `${na ? 'New' : 'Old'} record · ${n} fields`;
        }
        const cut = v => { const t = String(v ?? ''); return t.length > 40 ? t.slice(0, 40) + '…' : t; };
        const b = cut(e.before), a = cut(e.after);
        return b && a ? `${escapeHtml(b)} → ${escapeHtml(a)}` : escapeHtml(a || b) || '<span style="opacity:.4">—</span>';
    },

    render() {
        const q = document.getElementById('auditSearch').value.trim().toLowerCase();
        let entries = this.entries;

        if (this.domainFilter !== 'all') {
            entries = entries.filter(e => String(e.domain || '').toLowerCase() === String(this.domainFilter).toLowerCase());
        }
        if (q) {
            entries = entries.filter(e =>
                ['memberName','action','hexCode','domain','sheet','field','before','after']
                .some(k => String(e[k] || '').toLowerCase().includes(q))
            );
        }

        this._shown = entries;
        document.getElementById('auditBody').innerHTML = entries.map((e, i) => {
            const isError = this._isError(e);
            return `
            <tr class="${isError ? 'audit-error' : ''}" style="cursor:pointer;" title="View details" onclick="AuditLog.showEntry(${i})">
                <td style="white-space:nowrap;">${fmtTime(e.timestamp)}</td>
                <td>${escapeHtml(e.memberName)}</td>
                <td style="font-size:11px;color:var(--foam-dim);">${escapeHtml(e.domain)}</td>
                <td style="font-size:11px;color:var(--foam-dim);">${escapeHtml(e.sheet)}</td>
                <td>${escapeHtml(e.action)}</td>
                <td style="font-size:11px;font-family:monospace;color:var(--foam-dim);">${escapeHtml(e.hexCode)}</td>
                <td>${escapeHtml(e.field)}</td>
                <td style="font-size:11px;">${this._preview(e)}</td>
                <td><span class="badge ${isError ? 'badge-expired' : 'badge-full'}">${isError ? 'Fail' : 'OK'}</span></td>
            </tr>`;
        }).join('');
        document.getElementById('auditEmpty').style.display = entries.length ? 'none' : 'block';
    }
};
window.AuditLog = AuditLog;