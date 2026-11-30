// Live checks for v4 batch 2 + 3 (promo codes, happy hours, saved numbers, language, PWA, staff matrix (non-Google part), fraud flags,
// receipt isolation, private notes, brand, backup/Excel). Self-contained: makes its own 'Live Test' customers, purged afterwards.
// usage: MAINT_KEY=... node test/live-tests-v4bc.mjs BASE MOBILE_PREFIX(7 digits) OUTFILE
import fs from 'node:fs';
const [BASE, PFX, OUT] = process.argv.slice(2);
class C {
  constructor() { this.jar = {}; }
  async req(method, path, body, headers = {}) {
    const h = { 'user-agent': 'bagbul-pay-live-test', ...headers };
    const ck = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); if (ck) h.cookie = ck;
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET') h.origin = BASE;
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) { const [kv, ...attrs] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (attrs.some((a) => /max-age=0/i.test(a))) delete this.jar[k]; else this.jar[k] = v; }
    const buf = Buffer.from(await res.arrayBuffer()); const text = buf.toString('utf8'); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, text, json, headers: res.headers, size: buf.length };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b ?? {}); }
}
const ev = { base: BASE, started_at: new Date().toISOString(), tests: {} }; let failures = 0;
const snip = (r) => (r && (r.json ? JSON.stringify(r.json) : r.text) || '').slice(0, 200);
function check(test, label, cond, r, expect) {
  (ev.tests[test] = ev.tests[test] || { steps: [] }).steps.push({ label, pass: !!cond, expected: expect, status: r ? r.status : null, body: snip(r) });
  if (!cond) failures++; console.log(`${cond ? 'PASS' : 'FAIL'} [${test}] ${label} -> ${r ? r.status + ' ' + snip(r).slice(0, 100) : ''}`);
}
let un = 0; const utr = () => String(Date.now()).slice(-8) + String(1000 + (un++ % 9000));
const ist = (ms = 0) => new Date(Date.now() + 330 * 60e3 + ms).toISOString();
const M = new C(), anon = new C();
let r = await M.post('/api/staff/maint', { key: process.env.MAINT_KEY }); check('setup', 'maintenance admin session', r.status === 200, r, 200);
const mk = async (n, name) => { const c = new C(); const x = await c.post('/api/auth/signup', { name, mobile: PFX + n, dob: '1990-02-02', password: 'live-test-pass-9' }); check('setup', 'signup ' + name, x.status === 200, x, 200); return c; };
const P1 = await mk('101', 'Live Test P1'), P2 = await mk('102', 'Live Test P2'), P3 = await mk('103', 'Live Test P3');
const sub = (c, extra = {}) => c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000055501', amount: '100', utr: utr(), ...extra });
const idOf = async (ref) => (await M.get('/admin/api/requests?q=' + ref)).json.requests[0].id;

// brand + PWA
r = await anon.get('/api/config'); check('brand', 'app name is B Pay', r.json && r.json.config.app_name === 'B Pay', r, 'B Pay');
r = await M.get('/admin/api/audit?q=brand'); check('brand', 'brand change is in the audit log', r.status === 200 && /brand/.test(r.text), r, 'settings.update brand');
for (const [p, type] of [['/manifest.webmanifest', 'manifest'], ['/sw.js', 'javascript'], ['/offline.html', 'text/html'], ['/icon-192.png', 'image/png'], ['/icon-512.png', 'image/png'], ['/icon-maskable-512.png', 'image/png'], ['/apple-touch-icon.png', 'image/png'], ['/logo-h.svg', 'svg'], ['/favicon-32.png', 'image/png']]) {
  r = await anon.get(p); check('pwa', p, r.status === 200 && (r.headers.get('content-type') || '').includes(type) && !!r.headers.get('content-security-policy'), r, '200 ' + type + ' + CSP');
}
r = await anon.get('/manifest.webmanifest'); check('pwa', 'manifest name B Pay, 192+512+maskable icons', r.json && r.json.name === 'B Pay' && r.json.icons.length === 3 && r.json.icons.some((i) => i.purpose === 'maskable'), r);
r = await anon.get('/sw.js'); check('pwa', 'service worker never caches /api, /admin, /staff-login, sign-in pages', /startsWith\('\/api\/'\)/.test(r.text) && /'\/admin'/.test(r.text) && /'\/staff-login'/.test(r.text) && /'\/__\/'/.test(r.text) && /bpay-static-[0-9a-f]{12}/.test(r.text), r);

// promo codes + happy hours
r = await M.post('/admin/api/promos', { code: 'LIVETEST5', kind: 'flat', value: 5, max_cashback: '', min_amount: '50', usage_limit: 2, one_per_customer: true, services: ['mobile'], active: true }); check('promo', 'owner creates a promo', r.status === 200, r, 200);
r = await M.post('/admin/api/promos', { code: 'LIVETESTOLD', kind: 'pct', value: 5, valid_to: ist(-3600e3).slice(0, 16), one_per_customer: true, active: true }); check('promo', 'expired promo created', r.status === 200, r, 200);
r = await M.post('/admin/api/happy', { kind: 'festival', title: 'Live Test Festival', extra_pct: 1, service_key: 'mobile', start_date: ist().slice(0, 10), end_date: ist().slice(0, 10), active: true }); check('promo', 'festival offer live today', r.status === 200, r, 200);
r = await anon.get('/api/config'); check('promo', 'offer banner data in config', r.json.config.active_offers.some((o) => o.title === 'Live Test Festival'), r);
r = await P1.get('/api/promo/check?service=mobile&operator=JIO&amount=100&code=livetest5'); check('promo', 'promo check: +₹5 and +1% offer shown', r.status === 200 && r.json.promo === 500 && r.json.offer === 100, r, 'promo 500, offer 100');
r = await P1.get('/api/promo/check?service=mobile&operator=JIO&amount=40&code=LIVETEST5'); check('promo', 'below minimum refused', r.status === 400, r, 400);
r = await P1.get('/api/promo/check?service=mobile&operator=JIO&amount=100&code=LIVETESTOLD'); check('promo', 'expired code refused', r.status === 400 && /expired/.test(r.text), r, 400);
r = await P1.get('/api/promo/check?service=dth&operator=TATAPLAY&amount=100&code=LIVETEST5'); check('promo', 'wrong service refused', r.status === 400, r, 400);
const pr1 = await sub(P1, { promo_code: 'LIVETEST5', cashback: 99999 }); check('promo', 'submit with promo; cashback decided by the server', pr1.status === 200 && pr1.json.request.promo_cashback === 500 && pr1.json.request.exp_cashback >= 600, pr1);
r = await sub(P1, { promo_code: 'LIVETEST5', account: '9000055502' }); check('promo', 'one per customer', r.status === 400 && /already used/.test(r.text), r, 400);
const pr2 = await sub(P2, { promo_code: 'LIVETEST5' }); check('promo', 'second customer uses it (limit 2)', pr2.status === 200, pr2, 200);
r = await sub(P3, { promo_code: 'LIVETEST5' }); check('promo', 'total limit reached', r.status === 400 && /fully used/.test(r.text), r, 400);
const id1 = await idOf(pr1.json.request.ref);
r = await M.post(`/admin/api/requests/${id1}/done`, {}); check('promo', 'Done credits cashback once', r.status === 200 && r.json.request.cashback === pr1.json.request.exp_cashback, r);
r = await M.post(`/admin/api/requests/${id1}/done`, {}); check('promo', 'double Done refused', r.status === 409, r, 409);
r = await P1.get('/api/me'); check('promo', 'wallet credited exactly once', r.json.me.balance === pr1.json.request.exp_cashback, r);
r = await M.post(`/admin/api/requests/${await idOf(pr2.json.request.ref)}/reject`, { reason: 'Duplicate request' }); check('promo', 'reject releases the use', r.status === 200, r, 200);
r = await sub(P3, { promo_code: 'LIVETEST5' }); check('promo', 'released use can be used again', r.status === 200, r, 200);
r = await P1.post('/admin/api/promos', { code: 'LIVETESTX', value: 50 }); check('promo', 'customer cannot reach promo admin', r.status === 404, r, 404);

// saved numbers + language
r = await P1.post('/api/my-numbers', { service: 'mobile', account: '9000055601', nickname: 'Maa', operator: 'JIO', circle: 'West Bengal' }); check('numbers', 'save a number', r.status === 200, r, 200);
r = await P2.get('/api/my-numbers'); check('numbers', 'other customer sees none of them', r.status === 200 && r.json.numbers.length === 0, r, '[]');
r = await P2.post('/api/my-numbers/delete', { service: 'mobile', account: '9000055601' }); check('numbers', "other customer cannot delete it", r.status === 404, r, 404);
for (let i = 2; i <= 10; i++) await P1.post('/api/my-numbers', { service: 'mobile', account: '90000556' + String(i).padStart(2, '0'), nickname: 'N' + i });
r = await P1.post('/api/my-numbers', { service: 'mobile', account: '9000055611', nickname: 'Eleven' }); check('numbers', 'max 10', r.status === 409, r, 409);
r = await anon.get('/api/my-numbers'); check('numbers', 'logged out refused', r.status === 401, r, 401);
r = await P1.post('/api/lang', { lang: 'bn' }); const me1 = await P1.get('/api/me'); check('lang', 'language saved on the account', r.status === 200 && me1.json.me.lang === 'bn', me1, 'bn');

// receipt
r = await P1.get(`/api/requests/${pr1.json.request.ref}/receipt`); check('receipt', 'own Done request', r.status === 200 && r.json.receipt.ref === pr1.json.request.ref && r.json.receipt.earned === undefined, r, 200);
r = await P2.get(`/api/requests/${pr1.json.request.ref}/receipt`); check('receipt', "another customer's request", r.status === 404, r, 404);
r = await P3.get(`/api/requests/${(await sub(P3, { account: '9000055701' })).json.request.ref}/receipt`); check('receipt', 'pending request', r.status === 409, r, 409);
r = await P2.get(`/api/requests/${pr2.json.request.ref}/receipt`); check('receipt', 'rejected request', r.status === 409, r, 409);
r = await anon.get(`/api/requests/${pr1.json.request.ref}/receipt`); check('receipt', 'logged out', r.status === 401, r, 401);

// fraud flags + notes
await sub(P2, { account: '9000055801', amount: '77' }); await sub(P2, { account: '9000055801', amount: '77' });
r = await M.get('/admin/api/queue'); check('flags', 'repeat number+amount flagged on Pending', r.status === 200 && r.json.requests.some((q) => q.account === '9000055801' && q.flags.some((f) => f.code === 'repeat')), r);
const cid = (await M.get('/admin/api/customers?q=' + PFX + '102')).json.customers[0].id;
r = await M.post(`/admin/api/customers/${cid}/notes`, { note: 'Live test private note', tags: ['Watch'] }); check('notes', 'owner sets note + Watch tag', r.status === 200, r, 200);
r = await M.get('/admin/api/customers?tag=Watch'); check('notes', 'filter by tag', r.json.customers.some((c) => c.id === cid), r);
r = await M.get('/admin/api/queue'); check('flags', 'Watch shows on that customer\'s pending requests', r.json.requests.filter((q) => q.customer_id === cid).every((q) => q.flags.some((f) => f.code === 'watch')), r);
r = await M.get('/admin/api/dashboard'); check('flags', 'Needs attention list on the dashboard', r.json.attention.length > 0, r);
let leak = false; for (const p of ['/api/me', '/api/history', '/api/wallet', '/api/my-numbers', '/api/tickets', '/api/config']) { const x = await P2.get(p); if (/Live test private note|"tags"|"flags"|Watch/.test(x.text)) leak = p; }
check('notes', 'customer responses never carry notes, tags or flags', leak === false, null, 'no leak');
r = await P2.post(`/admin/api/customers/${cid}/notes`, { note: 'x' }); check('notes', 'customer cannot write notes', r.status === 404, r, 404);

// staff (the Google part is covered by unit tests; live: the owner-only list and the doors)
r = await M.post('/admin/api/staff', { email: 'live.test.staff@gmail.com', role: 'staff', name: 'Live Test Staff' }); check('staff', 'owner adds staff', r.status === 200, r, 200);
r = await M.get('/admin/api/staff'); check('staff', 'staff list + permission table', r.status === 200 && r.json.staff.some((s) => s.email === 'live.test.staff@gmail.com') && r.json.permissions.length >= 10, r);
r = await P1.get('/admin/api/staff'); check('staff', 'customer session on staff list', r.status === 404, r, 404);
r = await anon.get('/admin'); check('staff', '/admin without owner/staff session is Not found', r.status === 404, r, 404);
r = await P1.get('/admin'); check('staff', '/admin with a customer session is Not found', r.status === 404, r, 404);
r = await anon.post('/api/auth/firebase', { idToken: 'eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImxpdmUudGVzdC5zdGFmZkBnbWFpbC5jb20ifQ.AAAA' }); check('staff', 'forged staff token refused', r.status >= 400 && r.status < 500, r, '4xx');

// backup + Excel
r = await M.get('/admin/api/backup/full'); check('backup', 'full backup has the new tables', r.status === 200 && ['promo_codes', 'promo_uses', 'happy_hours', 'saved_numbers', 'customer_notes', 'staff'].every((t) => Array.isArray(r.json.tables[t])), r);
for (const k of ['promos', 'promo_uses', 'happy_hours', 'saved_numbers', 'staff', 'customers', 'requests']) { r = await M.get('/admin/api/backup/csv/' + k); check('backup', 'Excel ' + k, r.status === 200 && r.size > 10, r, 200); }
ev.finished_at = new Date().toISOString(); ev.failures = failures; ev.passes = Object.values(ev.tests).reduce((n, t) => n + t.steps.filter((s) => s.pass).length, 0);
fs.writeFileSync(OUT, JSON.stringify(ev, null, 1)); console.log(`\n${ev.passes} passed, ${failures} failed`);
