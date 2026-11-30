// Live security tests + one full flow against the published site. usage: MAINT_KEY=... node test/live-tests.mjs BASE OUTFILE
// The maintenance key is read from the environment only; it is never written to any file.
import fs from 'node:fs';
const [BASE, OUT] = [process.argv[2], process.argv[3]];
const ev = { base: BASE, started_at: new Date().toISOString(), tests: {} };
class C {
  constructor(name) { this.name = name; this.jar = {}; }
  async req(method, path, body, headers = {}) {
    const h = { 'user-agent': 'bagbul-pay-live-test', ...headers };
    const ck = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); if (ck) h.cookie = ck;
    if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
    if (method !== 'GET' && !h.origin) h.origin = BASE;
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) { const [kv, ...attrs] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (attrs.some((a) => /max-age=0/i.test(a))) delete this.jar[k]; else this.jar[k] = v; }
    const buf = Buffer.from(await res.arrayBuffer()); const text = buf.toString('utf8');
    let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, text, json, headers: res.headers, bom: buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf };
  }
  get(p, h) { return this.req('GET', p, undefined, h); }
  post(p, b, h) { return this.req('POST', p, b ?? {}, h); }
}
const snip = (r) => (r.json ? JSON.stringify(r.json) : r.text).slice(0, 220);
let failures = 0;
function check(test, label, cond, r, expect) {
  ev.tests[test] = ev.tests[test] || { steps: [] };
  const step = { label, pass: !!cond, expected: expect, status: r ? r.status : null, body: r ? snip(r) : null };
  ev.tests[test].steps.push(step); if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'} [${test}] ${label} -> ${r ? r.status + ' ' + snip(r).slice(0, 120) : ''}`);
}
const stamp = String(Date.now()).slice(-6);
const MA = '69999' + stamp.slice(0, 5), MB = '68888' + stamp.slice(0, 5);
const utr = () => String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 900) + 100);

// ---- headers
const anon = new C('anon');
const home = await anon.get('/');
check('headers', 'security headers on /', /frame-ancestors 'none'/.test(home.headers.get('content-security-policy') || '') && home.headers.get('x-frame-options') === 'DENY' && home.headers.get('x-content-type-options') === 'nosniff' && !!home.headers.get('referrer-policy') && !!home.headers.get('strict-transport-security'), { status: home.status, json: { csp: home.headers.get('content-security-policy').slice(0, 80) + '…', xfo: home.headers.get('x-frame-options'), nosniff: home.headers.get('x-content-type-options'), referrer: home.headers.get('referrer-policy'), hsts: home.headers.get('strict-transport-security') } }, 'CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, HSTS');

// ---- TEST 1
const unknown = await anon.get('/no-such-page-' + stamp);
for (const p of ['/admin', '/admin/', '/admin/admin.js', '/admin/index.html', '/admin/api/me', '/admin/api/queue', '/admin/api/backup/full']) {
  const r = await anon.get(p);
  check('1_admin_logged_out', `GET ${p}`, r.status === 404 && r.text === unknown.text && !/admin|Pending|Reject/i.test(r.text.replace('Not found', '')), r, '404 "Not found", byte-identical to an unknown page');
}
const pst = await anon.post('/admin/api/settings', { upi_id: 'attacker@ybl' });
check('1_admin_logged_out', 'POST /admin/api/settings (change UPI)', pst.status === 404, pst, '404, nothing changed');
const staffPage = await anon.get('/staff-login');
check('1_admin_logged_out', 'staff login page has only the form (no admin UI / admin JS)', staffPage.status === 200 && !/admin\.js|admin\/api|viewPending|doneSheet/.test(staffPage.text), { status: staffPage.status, text: 'contains admin.js? ' + /admin\.js/.test(staffPage.text) + ', admin API paths? ' + /admin\/api/.test(staffPage.text) }, 'form only');

// ---- customers A and B
const A = new C('A'), B = new C('B');
const sa = await A.post('/api/auth/signup', { name: 'Live Test A', mobile: MA, dob: '1990-01-15', password: 'live-test-pass-A1' });
const sb = await B.post('/api/auth/signup', { name: 'Live Test B', mobile: MB, dob: '1992-02-20', password: 'live-test-pass-B1' });
check('setup', 'sign up test customer A', sa.status === 200, sa, '200'); check('setup', 'sign up test customer B', sb.status === 200, sb, '200');
ev.customers = { A: MA, B: MB };

// ---- TEST 2
for (const p of ['/admin', '/admin/admin.js', '/admin/api/me', '/admin/api/customers', '/admin/api/queue']) {
  const r = await A.get(p); check('2_customer_opens_admin', `customer A GET ${p}`, r.status === 404 && r.text === 'Not found', r, '404 Not found');
}
const forged = new C('forged'); forged.jar['__Host-bpa'] = A.jar['__Host-bpc'];
const fr = await forged.get('/admin'); check('2_customer_opens_admin', 'customer token put in the admin cookie', fr.status === 404, fr, '404');

// ---- TEST 3
const bUtr = utr();
const rb = await B.post('/api/requests', { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9123400000', amount: '199', utr: bUtr });
check('3_A_cannot_read_B', 'B submits a request', rb.status === 200, rb, '200');
const bRef = rb.json?.request?.ref;
const t31 = await A.get('/api/requests/' + bRef); check('3_A_cannot_read_B', `A GET /api/requests/${bRef} (B's request id)`, t31.status === 404, t31, '404');
const t32 = await A.get('/api/requests?customer_id=2&user_id=2&id=2'); check('3_A_cannot_read_B', 'A lists requests with B ids in the query', t32.status === 200 && t32.json.requests.length === 0, t32, 'empty list (only A\'s own)');
const t33 = await A.get('/api/wallet?customer_id=2'); check('3_A_cannot_read_B', 'A reads wallet with B id', t33.status === 200 && t33.json.holds.length === 0 && t33.json.tx.length === 0 && t33.json.balance === 0, t33, "A's own empty wallet");
const t34 = await A.get('/api/me?id=2'); check('3_A_cannot_read_B', 'A /api/me with B id', t34.json?.me?.mobile === MA, t34, "A's own profile");
const t35 = await B.get('/api/requests/' + bRef); check('3_A_cannot_read_B', 'B can read own request', t35.status === 200, t35, '200');

// ---- TEST 4
const aUtr = utr();
const ta = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000012345', amount: '149', utr: aUtr, status: 'success', cashback: 5000, exp_cashback: 99999, balance: 100000, customer_id: 2, wallet_used: 14900, pay_amount: 0, earned: 1 });
check('4_tampering', 'submit with fake status/cashback/balance/customer_id/wallet_used', ta.status === 200 && ta.json.request.status === 'pending' && ta.json.request.amount === 14900 && ta.json.request.wallet_used === 0 && ta.json.request.pay_amount === 14900 && ta.json.request.exp_cashback === 0, ta, 'fake fields ignored: status pending, cashback from DB rate (0), wallet 0');
const aRef = ta.json?.request?.ref;
for (const [p, b] of [['/admin/api/requests/1/done', { earned: '999' }], ['/admin/api/customers/1/wallet', { kind: 'add', amount: '5000', reason: 'hack' }], ['/admin/api/settings', { add_money_enabled: true, upi_id: 'attacker@ybl' }], ['/admin/api/customers/1/block', { blocked: false }], ['/admin/api/operators', { code: 'JIO', cust_comm: 100 }], ['/admin/api/reset', { confirm: 'DELETE ALL' }]]) {
  const r = await A.post(p, b); check('4_tampering', `customer A calls admin API POST ${p}`, r.status === 404, r, '404');
}
const st = await A.post('/api/requests/' + aRef, { status: 'success' }); check('4_tampering', 'customer tries to set own request status', st.status === 404, st, '404 (no such customer endpoint)');
const tw = await A.post('/api/wallet', { balance: 100000 }); check('4_tampering', 'customer tries to write wallet balance', tw.status === 404, tw, '404');
const tu = await A.post('/api/wallet/topup', { amount: '500', utr: utr() }); check('4_tampering', 'customer tries Add money (setting is OFF)', tu.status === 403, tu, '403 Add money is turned off');
const xo = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', account: '9000012345', amount: '10', utr: utr() }, { origin: 'https://evil.example' }); check('4_tampering', 'cross-site POST (other origin)', xo.status === 403, xo, '403');
const after4 = await A.get('/api/me'); check('4_tampering', "A's balance after all attempts", after4.json.me.balance === 0 && after4.json.me.on_hold === 0, after4, 'balance 0, on hold 0');

// ---- TEST 5
const d5 = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000012345', amount: '149', utr: bUtr });
check('5_same_utr_twice', "A submits B's UTR again", d5.status === 409 && /already used/.test(d5.json.error), d5, '409 already used');
const d6 = await B.post('/api/requests', { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9123400000', amount: '199', utr: bUtr });
check('5_same_utr_twice', 'B submits its own UTR a second time', d6.status === 409, d6, '409');
const d7 = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000012345', amount: '149', utr: '12345' });
check('5_same_utr_twice', 'UTR that is not 12 digits', d7.status === 400, d7, '400');

// ---- plans: none
const pl = [];
for (const op of ['JIO', 'AIRTEL', 'VI', 'BSNL']) for (const circ of ['West Bengal', 'Kolkata']) { const r = await A.get(`/api/plans?operator=${op}&circle=${encodeURIComponent(circ)}`); pl.push(r.json.plans.length); }
check('plans', 'no sample plans for Jio/Airtel/Vi/BSNL in WB/Kolkata', pl.every((n) => n === 0), { status: 200, json: { counts: pl } }, 'all 0 → customers see only "Enter amount"');

// ---- admin (temporary maintenance key) + full flow
const M = new C('admin');
const ml = await M.post('/api/staff/maint', { key: process.env.MAINT_KEY });
check('flow', 'temporary key opens an admin session', ml.status === 200, ml, '200');
const cat = await M.get('/admin/api/catalog');
const jio = cat.json.operators.find((o) => o.code === 'JIO'); ev.jio_before = { commission: jio.commission, comm_type: jio.comm_type, cust_comm: jio.cust_comm, cust_type: jio.cust_type };
const setr = await M.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' });
check('flow', 'temporarily set Jio: my commission 3%, cashback 1%', setr.status === 200, setr, '200');
const q = await A.get('/api/quote?operator=JIO&amount=349'); check('flow', 'customer sees "You will earn ₹3.49 cashback" before paying', q.json.cashback === 349, q, '349 paise');
const fUtr = utr();
const fr1 = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000012345', amount: '349', utr: fUtr });
check('flow', 'customer A submits Jio ₹349 with a 12-digit UTR', fr1.status === 200 && fr1.json.request.exp_cashback === 349, fr1, 'pending, cashback 349 paise promised');
const mid = await A.get('/api/me'); check('flow', 'no cashback on submit', mid.json.me.balance === 0, mid, 'balance 0');
const queue = await M.get('/admin/api/queue'); const item = queue.json.requests.find((r) => r.ref === fr1.json.request.ref);
check('flow', 'request appears in the admin Pending queue with You earn / Cashback', !!item && item.exp_earned === 1047 && item.exp_cashback === 349, { status: queue.status, json: item }, 'earn 1047, cashback 349 paise');
const dn = await M.post(`/admin/api/requests/${item.id}/done`, { earned: '10.50', op_ref: 'LIVE-TEST' });
check('flow', 'admin taps Done (commission edited to ₹10.50)', dn.status === 200 && dn.json.request.status === 'success' && dn.json.request.earned === 1050 && dn.json.request.cashback === 349, dn, 'success, earned 1050, cashback 349');
const dn2 = await M.post(`/admin/api/requests/${item.id}/done`, {}); check('flow', 'second Done refused (no double cashback)', dn2.status === 409, dn2, '409');
const wal = await A.get('/api/wallet'); check('flow', 'cashback is in the customer wallet', wal.json.balance === 349 && wal.json.tx[0].kind === 'cashback', wal, 'balance 349 paise, history: cashback');
const rj = await M.post(`/admin/api/requests/${queue.json.requests.find((r) => r.ref === aRef).id}/reject`, { reason: 'Payment not received / UTR not found' });
check('flow', 'admin rejects the tampered request', rj.status === 200 && rj.json.request.status === 'rejected', rj, 'rejected, no cashback');
const exp = await M.post('/admin/api/cashbook', { kind: 'expense', amount: '50', note: 'Live test expense' }); check('flow', 'add a ₹50 expense', exp.status === 200, exp, '200');
const inc = await M.get('/admin/api/income'); const T = inc.json.totals;
check('flow', 'Income today: volume 349, earned +10.50, cashback −3.49, expense −50, net −42.99', T.volume === 34900 && T.earned === 1050 && T.cashback === 349 && T.expenses === 5000 && T.net === 1050 - 349 - 5000, inc, 'net −4299 paise');
// wallet adjust on D1 (atomic, never negative)
const cid = (await M.get('/admin/api/customers?q=' + MA)).json.customers[0].id;
const add = await M.post(`/admin/api/customers/${cid}/wallet`, { kind: 'add', amount: '5', reason: 'live test' });
const ded = await M.post(`/admin/api/customers/${cid}/wallet`, { kind: 'deduct', amount: '100', reason: 'live test overdraw' });
const ded2 = await M.post(`/admin/api/customers/${cid}/wallet`, { kind: 'deduct', amount: '5', reason: 'live test' });
const cust = await M.get('/admin/api/customers/' + cid);
check('flow', 'admin wallet add ₹5, deduct ₹100 refused, deduct ₹5 ok; balance never negative', add.status === 200 && ded.status === 409 && ded2.status === 200 && cust.json.customer.balance === 349 && cust.json.wallet_tx.length === 3, { status: ded.status, json: { add: add.json, deduct100: ded.json, deduct5: ded2.json, balance: cust.json.customer.balance, wallet_rows: cust.json.wallet_tx.map((t) => t.kind + ' ' + t.amount) } }, 'balance stays 349 paise');
// blocked customer cannot submit
await M.post(`/admin/api/customers/${cid}/block`, { blocked: true });
const blk = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000012345', amount: '20', utr: utr() });
check('flow', 'blocked customer cannot submit', blk.status === 401 || blk.status === 403, blk, '401/403');
await M.post(`/admin/api/customers/${cid}/block`, { blocked: false });
// backup on live
const csv = await M.get('/admin/api/backup/csv/requests'); check('flow', 'Excel CSV download has a UTF-8 BOM', csv.status === 200 && csv.bom, { status: csv.status, text: csv.text.slice(1, 120) }, 'BOM present');
const full = await M.get('/admin/api/backup/full'); check('flow', 'full backup downloads (JSON, no admin password)', full.status === 200 && full.json.format === 3 && !full.text.includes('pass_hash":"' ), { status: full.status, json: { counts: full.json.counts } }, 'format 3');
// restore his Jio rates
const back = await M.post('/admin/api/operators', { code: 'JIO', ...ev.jio_before });
const cat2 = await M.get('/admin/api/catalog'); const jio2 = cat2.json.operators.find((o) => o.code === 'JIO');
check('flow', "Jio rates put back to Bagbul's values", back.status === 200 && jio2.commission === ev.jio_before.commission && jio2.cust_comm === ev.jio_before.cust_comm, { status: back.status, json: { before: ev.jio_before, now: { commission: jio2.commission, cust_comm: jio2.cust_comm } } }, 'same as before');
ev.finished_at = new Date().toISOString(); ev.failures = failures;
ev.admin_cookie_for_followup = '(not stored)';
fs.writeFileSync(OUT, JSON.stringify(ev, null, 1));
fs.writeFileSync(OUT.replace(/\.json$/, '.cookies.tmp'), JSON.stringify({ A: A.jar, B: B.jar, M: M.jar }));
console.log('FAILURES', failures);
