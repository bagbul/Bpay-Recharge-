// Live checks for the v4 features (tickets incl. isolation, provider balance, WhatsApp, close day, backup).
// usage: MAINT_KEY=... node test/live-tests-v4.mjs BASE SECURITY_JSON OUTFILE   (reuses the test customers + admin session of live-tests.mjs)
import fs from 'node:fs';
const [BASE, SEC, OUT] = process.argv.slice(2);
const sec = JSON.parse(fs.readFileSync(SEC, 'utf8')); const jars = JSON.parse(fs.readFileSync(SEC.replace(/\.json$/, '.cookies.tmp'), 'utf8'));
class C {
  constructor(jar = {}) { this.jar = { ...jar }; }
  async req(method, path, body, headers = {}) {
    const h = { 'user-agent': 'bagbul-pay-live-test', ...headers };
    const ck = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); if (ck) h.cookie = ck;
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET') h.origin = BASE;
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) { const [kv, ...attrs] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (attrs.some((a) => /max-age=0/i.test(a))) delete this.jar[k]; else this.jar[k] = v; }
    const buf = Buffer.from(await res.arrayBuffer()); const text = buf.toString('utf8'); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, text, json, headers: res.headers, bom: buf[0] === 0xef };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b ?? {}); }
}
const ev = { base: BASE, started_at: new Date().toISOString(), tests: {} }; let failures = 0;
const snip = (r) => (r && (r.json ? JSON.stringify(r.json) : r.text) || '').slice(0, 220);
function check(test, label, cond, r, expect) {
  (ev.tests[test] = ev.tests[test] || { steps: [] }).steps.push({ label, pass: !!cond, expected: expect, status: r ? r.status : null, body: snip(r) });
  if (!cond) failures++; console.log(`${cond ? 'PASS' : 'FAIL'} [${test}] ${label} -> ${r ? r.status + ' ' + snip(r).slice(0, 110) : ''}`);
}
const utr = () => String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 900) + 100);
const anon = new C(); const M = new C(jars.M); const B = new C(jars.B); const A = new C();
const la = await A.post('/api/auth/login', { mobile: sec.customers.A, password: 'live-test-pass-A1' }); // A's session ended when the flow blocked it
check('setup', 'customer A logs in again', la.status === 200, la, '200');
const mm = await M.get('/admin/api/me'); check('setup', 'admin (temporary key) session still valid', mm.status === 200, mm, '200');

// ---- ticket isolation
const bReqs = (await B.get('/api/requests')).json.requests; const bRef = bReqs[0].ref;
const aReqs = (await A.get('/api/requests')).json.requests; const aRef = aReqs[0].ref;
const tb = await B.post('/api/tickets', { request_ref: bRef, category: 'not_received', message: 'B private: recharge not received' });
check('6_ticket_isolation', 'B opens a ticket on its own request', tb.status === 200, tb, '200');
const t1 = await A.get('/api/tickets/' + tb.json.ref); check('6_ticket_isolation', "A reads B's ticket by its id", t1.status === 404, t1, '404');
const t2 = await A.post(`/api/tickets/${tb.json.ref}/reply`, { message: 'hijack' }); check('6_ticket_isolation', "A replies to B's ticket", t2.status === 404, t2, '404');
const t3 = await A.post('/api/tickets', { request_ref: bRef, category: 'other', message: "ticket on B's request" }); check('6_ticket_isolation', "A opens a ticket on B's request", t3.status === 404, t3, '404');
const t4 = await A.get('/api/tickets?customer_id=1&id=1'); check('6_ticket_isolation', 'A lists tickets with other ids in the query', t4.status === 200 && t4.json.tickets.length === 0 && !t4.text.includes('B private'), t4, "only A's own (none)");
const t5 = await A.get('/admin/api/tickets'); check('6_ticket_isolation', 'customer A opens the admin Support API', t5.status === 404, t5, '404');
const t6 = await anon.get('/api/tickets'); check('6_ticket_isolation', 'logged out reads tickets', t6.status === 401, t6, '401');
const t7 = await anon.get('/admin/api/tickets'); check('6_ticket_isolation', 'logged out opens the admin Support API', t7.status === 404, t7, '404');
const bAfter = await B.get('/api/tickets/' + tb.json.ref); check('6_ticket_isolation', "B's ticket still has only B's message", bAfter.json.ticket.messages.length === 1, bAfter, '1 message');

// ---- tickets: validation + admin reply/close
const v1 = await A.post('/api/tickets', { request_ref: aRef, category: 'payment', message: 'x'.repeat(501) }); check('7_tickets', 'message over 500 characters refused', v1.status === 400, v1, '400');
const v2 = await A.post('/api/tickets', { request_ref: aRef, category: 'payment', message: 'Paid but <b>not</b> done' }); check('7_tickets', 'A opens a ticket on its own request', v2.status === 200, v2, '200');
const v3 = await A.post('/api/tickets', { request_ref: aRef, category: 'payment', message: 'again' }); check('7_tickets', 'second open ticket on the same request refused', v3.status === 409, v3, '409');
const ml = await M.get('/admin/api/tickets'); const mine = ml.json.tickets.find((t) => t.ref === v2.json.ref);
check('7_tickets', 'admin Support tab lists it with request details and an unread badge', !!mine && mine.admin_unread === 1 && ml.json.unread >= 2 && mine.account, ml, 'listed, unread');
const det = await M.get('/admin/api/tickets/' + mine.id); check('7_tickets', 'admin opens it: request beside the message', det.json.request.ref === aRef && det.json.messages[0].body === 'Paid but <b>not</b> done', det, 'request + message (stored as typed, escaped on screen)');
const rp = await M.post(`/admin/api/tickets/${mine.id}/reply`, { message: 'Checked, it is done.' }); check('7_tickets', 'admin replies', rp.status === 200, rp, '200');
const as = await A.get('/api/tickets/' + v2.json.ref); check('7_tickets', 'customer sees status Replied and the reply', as.json.ticket.status === 'replied' && as.json.ticket.messages[1].body === 'Checked, it is done.', as, 'replied');
const cl = await M.post(`/admin/api/tickets/${mine.id}/close`, {}); const as2 = await A.get('/api/tickets/' + v2.json.ref);
check('7_tickets', 'admin closes; customer sees Closed and cannot add more', cl.status === 200 && as2.json.ticket.status === 'closed' && (await A.post(`/api/tickets/${v2.json.ref}/reply`, { message: 'more' })).status === 409, as2, 'closed, reply 409');

// ---- provider balance + WhatsApp on Done
const ps = await M.post('/admin/api/provider/set', { balance: '1000', note: 'Live test opening' }); check('8_provider', 'set provider balance ₹1000', ps.status === 200 && ps.json.balance === 100000, ps, '100000');
const pt = await M.post('/admin/api/provider/topup', { amount: '200', note: 'Live test top up' }); check('8_provider', 'top up ₹200', pt.json.balance === 120000, pt, '120000');
const q = await M.get('/admin/api/queue'); const bItem = q.json.requests.find((r) => r.ref === bRef);
const dn = await M.post(`/admin/api/requests/${bItem.id}/done`, {});
const expect = 120000 - (bItem.amount - bItem.exp_earned);
check('8_provider', `Done ₹${bItem.amount / 100} reduces it by amount − commission (₹${(bItem.amount - bItem.exp_earned) / 100})`, dn.status === 200 && dn.json.provider.balance === expect, { status: dn.status, json: dn.json.provider }, String(expect));
check('9_whatsapp', 'Done returns a Send on WhatsApp link to 91 + customer mobile with URL-encoded text', dn.json.whatsapp.url === `https://wa.me/91${sec.customers.B}?text=` + encodeURIComponent(dn.json.whatsapp.text) && dn.json.whatsapp.text.includes(bRef), { status: 200, json: dn.json.whatsapp }, 'wa.me/91… link');
const ws = await M.post(`/admin/api/requests/${bItem.id}/whatsapp`, { template: 'custom', text: 'Live test custom message' });
const au = await M.get('/admin/api/audit?q=whatsapp'); check('9_whatsapp', 'a WhatsApp send is checked on the server and written to the audit log', ws.status === 200 && au.json.entries.some((e) => e.action === 'whatsapp.send' && e.target === bRef), au, 'whatsapp.send in audit');
const tl = await M.post('/admin/api/settings', { tpl_done: 'x'.repeat(1001) }); check('9_whatsapp', 'template over 1000 characters refused', tl.status === 400, tl, '400');
const neg = await M.post('/admin/api/provider/set', { balance: '1', note: 'Live test low' });
const an = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000012345', amount: '50', utr: utr() });
const aq = (await M.get('/admin/api/queue')).json.requests.find((r) => r.ref === an.json?.request?.ref);
const negDone = await M.post(`/admin/api/requests/${aq.id}/done`, {});
const pv = await M.get('/admin/api/provider');
check('8_provider', 'balance may go negative, is flagged, and never blocks a Done', neg.status === 200 && negDone.status === 200 && negDone.json.request.status === 'success' && pv.json.negative === true && pv.json.low === true && pv.json.balance < 0, { status: negDone.status, json: { balance: pv.json.balance, negative: pv.json.negative, low: pv.json.low } }, 'Done 200, balance < 0, negative + low flags');
const pa = await M.get('/admin/api/audit?q=provider'); check('8_provider', 'every provider change is in the audit log', ['provider.set', 'provider.topup', 'provider.done'].every((a) => pa.json.entries.some((e) => e.action === a)), pa, 'set, topup, done');
const pc = await A.post('/admin/api/provider/set', { balance: '99999' }); check('8_provider', 'customer cannot touch the provider balance', pc.status === 404, pc, '404');

// ---- close day + exports + backup
const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
const cd = await M.get('/admin/api/closeday?date=' + today); const R = cd.json.report;
check('10_closeday', 'close-day report has done, rejected, volume, commission, cashback, expenses, net, provider change', cd.status === 200 && R.done.count >= 2 && R.rejected.count >= 1 && R.expenses === 5000 && R.net === R.done.earned - R.done.cashback + R.other_income - R.expenses && R.provider.tracked, { status: cd.status, json: { done: R.done, rejected: R.rejected, expenses: R.expenses, net: R.net, provider: R.provider } }, 'numbers add up');
const cx = await M.get('/admin/api/backup/csv/closeday?date=' + today); check('10_closeday', 'Excel download (CSV with BOM)', cx.status === 200 && cx.bom && /Requests done/.test(cx.text), { status: cx.status, text: cx.text.slice(1, 160) }, 'BOM + rows');
const pr = await M.post('/admin/api/closeday/print', { date: today }); check('10_closeday', 'print / PDF is logged', pr.status === 200, pr, '200');
for (const k of ['tickets', 'provider', 'templates']) { const x = await M.get('/admin/api/backup/csv/' + k); check('11_backup', `Excel export: ${k}`, x.status === 200 && x.bom, { status: x.status, text: x.text.slice(1, 120) }, 'CSV with BOM'); }
const full = await M.get('/admin/api/backup/full');
check('11_backup', 'full backup includes tickets, ticket messages, provider history and templates', full.status === 200 && full.json.tables.tickets.length >= 2 && full.json.tables.ticket_msgs.length >= 3 && full.json.tables.provider_ledger.length >= 3 && full.json.tables.settings.some((s) => s.k === 'tpl_done'), { status: full.status, json: full.json.counts }, 'present');
ev.finished_at = new Date().toISOString(); ev.failures = failures;
fs.writeFileSync(OUT, JSON.stringify(ev, null, 1)); console.log('FAILURES', failures);
