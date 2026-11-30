// v22: Promo report ("promo hisab"). Owner only (the server refuses everyone else); loaded only when the screen is opened (speed).
// Uses the admin panel's helpers through window.__bpAdm. Buttons carry data-act and use the same finger-tap handling (ACTS).
(() => {
const { A, ACTS, api, chip, esc, ic, rs, sheet, toast } = window.__bpAdm;
const PR = { p: '30d', from: '', to: '' };
const PERIODS = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All'], ['custom', 'Custom']];
const istToday = () => new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
const qs = () => PR.p === 'custom' ? `from=${encodeURIComponent(PR.from)}&to=${encodeURIComponent(PR.to)}` : `period=${PR.p}`;
const dshort = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }); };
const dlong = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }); };
const fmtD = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : s; };
const stChip = (x) => !x.exists ? '<span class="prst del">Deleted</span>' : x.active ? '<span class="prst on">Active</span>' : x.expired ? '<span class="prst off">Expired</span>' : '<span class="prst off">Off</span>';
const grey = (x) => (x.rejected || x.pending) ? `<span class="prgrey">${x.rejected ? x.rejected + ' rejected' : ''}${x.rejected && x.pending ? ' · ' : ''}${x.pending ? x.pending + ' pending' : ''}</span>` : '';
const cell = (k, v, cls) => `<div class="prc"><span>${k}</span><b class="${cls || ''}">${v}</b></div>`;
function codeCard(x) {
  return `<a class="card prcard${x.used ? '' : ' none'}" href="#/promo" data-act="prcode" data-code="${esc(x.code)}" role="button">
    <div class="prhd"><b class="prcode" data-noi18n>${esc(x.code)}</b>${stChip(x)}<span class="grow"></span><i class="chev" aria-hidden="true" data-noi18n>›</i></div>
    ${x.offer ? `<div class="small muted">${esc(x.offer)} extra cashback</div>` : ''}
    <div class="prgrid">${cell('Used', x.used)}${cell('Customers', x.customers)}${cell('Volume', rs(x.volume))}${cell('Promo cost', '−' + rs(x.cost), 'negc')}${cell('My commission', '+' + rs(x.earned), 'pos')}${cell('Net', rs(x.net), x.net < 0 ? 'negc' : 'pos')}</div>
    <div class="prft"><span class="small muted">Last used ${esc(dshort(x.last_used))}${x.volume ? ' · cost ' + x.cost_pct + '%' : ''}</span>${grey(x)}</div></a>`;
}
async function viewPromo(v) {
  if (PR.p === 'custom' && (!PR.from || !PR.to)) { PR.to = istToday(); PR.from = PR.from || PR.to.slice(0, 8) + '01'; }
  const d = await api('/promo-report?' + qs()); const T = d.totals; A.promoRep = d;
  const period = d.from === '2000-01-01' ? 'All time' : d.from === d.to ? fmtD(d.from) : fmtD(d.from) + ' → ' + fmtD(d.to);
  const used = d.rows.filter((x) => x.used || x.rejected || x.pending), idle = d.rows.filter((x) => !(x.used || x.rejected || x.pending));
  v.innerHTML = `<div class="prtop"><a class="small" href="#/offers" data-go="#/offers">← Offers</a><a class="small" href="#/income" data-go="#/income">Income →</a></div>
    <h2 class="t">🎟️ Promo report</h2>
    <div class="filters prper">${PERIODS.map(([k, t]) => `<button data-act="prper" data-p="${k}" class="${PR.p === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="card" id="prcust" ${PR.p === 'custom' ? '' : 'hidden'}><div class="grid2"><div><label class="f" for="prfr">From</label><input class="in" type="date" id="prfr" value="${esc(PR.from || d.from)}"></div><div><label class="f" for="prto">To</label><input class="in" type="date" id="prto" value="${esc(PR.to || d.to)}"></div></div><button class="btn sm" data-act="prapply" style="margin-top:8px">Show</button></div>
    <div class="card prtot"><div class="prtl"><span>Promo cost · ${esc(period)}</span><b class="negc" id="prcost">−${rs(T.cost)}</b>
      <span class="small"><b>${T.cost_pct}%</b> of promo volume · ${T.cost_pct_all}% of all volume</span></div>
      <div class="prgrid">${cell('Done uses', T.used)}${cell('Customers', T.customers)}${cell('Promo volume', rs(T.volume))}${cell('My commission', '+' + rs(T.earned), 'pos')}${cell('Net', rs(T.net), T.net < 0 ? 'negc' : 'pos')}${cell('Not counted', `<span class="prgrey">${T.rejected} rej · ${T.pending} pend</span>`)}</div></div>
    ${used.length ? used.map(codeCard).join('') : `<div class="card"><div class="empty">No promo code was used in this period.</div></div>`}
    ${idle.length ? `<div class="small muted prsec">Not used in this period</div><div class="card"><div class="list">${idle.map((x) => `<div class="row"><div class="mid"><b data-noi18n>${esc(x.code)}</b><span>${esc(x.offer)} · last used ${esc(dshort(x.last_used))}</span></div>${stChip(x)}</div>`).join('')}</div></div>` : ''}
    <a class="btn ghost" href="/admin/api/backup/csv/promo_report?${qs()}">${ic('download')}Export Excel</a>
    <details class="card prhelp"><summary><b>What the numbers mean</b></summary><div class="small">
      <p><b>Used</b>: requests with this code that you marked Done. <b>Customers</b>: different customers among them.</p>
      <p><b>Volume</b>: the recharge amount of those Done requests. <b>Promo cost</b>: the cashback actually credited to the wallet at Done for those requests.</p>
      <p><b>My commission</b>: what you earned on them. <b>Net</b> = commission − promo cost.</p>
      <p>Rejected and pending uses are shown in grey and are not counted: a rejected request pays no cashback. Done dates are when you marked Done (India time).</p></div></details>`;
}
ACTS.prper = (el) => { PR.p = el.getAttribute('data-p'); if (PR.p === 'custom') { const c = document.getElementById('prcust'); if (c) { c.hidden = false; document.querySelectorAll('.prper button').forEach((b) => b.classList.toggle('on', b === el)); return; } } return viewPromo(document.getElementById('view')); };
ACTS.prapply = () => { const f = document.getElementById('prfr').value, t = document.getElementById('prto').value; if (!f || !t) { toast('Choose both dates'); return; } if (f > t) { toast('From date is after To date'); return; } PR.p = 'custom'; PR.from = f; PR.to = t; return viewPromo(document.getElementById('view')); };
ACTS.prcode = async (el) => {
  const code = el.getAttribute('data-code'); const x = (A.promoRep && A.promoRep.rows.find((r) => r.code === code)) || {};
  sheet(`<h3 data-noi18n>${esc(code)}</h3><div class="empty">Loading…</div>`);
  const d = await api(`/promo-report/uses?code=${encodeURIComponent(code)}&${qs()}`);
  sheet(`<h3><span data-noi18n>${esc(code)}</span> ${x.code ? stChip(x) : ''}</h3>
    <p class="small muted" style="margin:2px 0 8px">${x.used || 0} done · cost −${rs(x.cost || 0)} · net ${rs(x.net || 0)}${x.rejected || x.pending ? ` · <span class="prgrey">${x.rejected || 0} rejected · ${x.pending || 0} pending (not counted)</span>` : ''}</p>
    <div class="list pruses">${d.uses.length ? d.uses.map((u) => `<div class="row ${u.status === 'success' ? '' : 'prdim'}"><div class="mid"><b class="mono" data-noi18n>${esc(u.ref)}</b><span data-noi18n>${esc(u.customer)}</span><span>${esc(dlong(u.date))}</span></div>
      <div class="prr"><b>${rs(u.amount)}</b><span class="small ${u.status === 'success' ? 'negc' : 'muted'}">${u.status === 'success' ? '−' + rs(u.discount) + ' cashback' : rs(u.discount) + ' not paid'}</span>${chip(u.status)}</div></div>`).join('') : '<div class="empty">No uses in this period.</div>'}</div>
    <button class="btn ghost" data-close style="margin-top:10px">Close</button>`);
};
window.__bpPromo = { viewPromo };
})();
