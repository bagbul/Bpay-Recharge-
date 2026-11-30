// Security audit (v23): stored-XSS check in a real browser (local copy, fake data). Puts HTML payloads into every free-text field each role can
// write (manager plans, staff op ref/note/reject reason, customer ticket, owner reply/notes, Gemini answers) and looks for injected elements.
// usage: node test/seed-local.mjs /tmp/x.db <pw> ; DB_FILE=/tmp/x.db PORT=8791 node test/sec-xss-server.mjs ; node test/sec-xss-ui.mjs http://localhost:8791 <pw> /tmp/x.db

import { chromium, request } from '/home/user/devtools/node_modules/playwright/index.mjs';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
const [BASE, PW, DBF] = process.argv.slice(2);
const X = (t) => `"'><b id="xss-${t}">X</b><img src=x id="xssi-${t}">`;
const XS = (t) => `'"><b id=xss-${t}>X`; // short (for 40-char fields)
const db = new DatabaseSync(DBF);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const browser = await chromium.launch();
const mk = async () => browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
const ctx = await mk(); const p = await ctx.newPage(); const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/); await p.waitForTimeout(1200);
const A = (path, body) => p.evaluate(async ([path, body]) => { const r = await fetch('/admin/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { s: r.status, j: await r.json().catch(() => null) }; }, [path, body]);
const log = (...a) => console.log(...a);
log('fb', (await A('/security', { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: 'bagbul-pay-test', firebase_app_id: '1:123456789012:web:abcdef123456' })).s);
log('staff', (await A('/staff', { email: 'staff.x@gmail.com', role: 'staff', name: 'Staff X' })).s, (await A('/staff', { email: 'mgr.x@gmail.com', role: 'manager', name: 'Mgr X' })).s);
log('ops', (await A('/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' })).s);
log('settings', (await A('/settings', { allow_wallet_use: true, add_money_enabled: true, announcement: X('own-ann') })).s);
log('promo', (await A('/promos', { code: 'XSSCODE', kind: 'flat', value: 5, one_per_customer: false, active: true })).s);
log('happy', (await A('/happy', { kind: 'festival', title: 'Fest ' + "'\" & x", extra_pct: 2, start_date: '2026-01-01', end_date: '2027-01-01', active: true })).s);
log('offer', (await A('/offers', { title: X('own-offer').slice(0,60), subtitle: X('own-offsub'), color: 'blue', active: true })).s);
log('ai key', (await A('/ai/settings', { key: 'AIzaSyFAKEKEY-local-test-000000000000', team_on: true })).s);
// staff + manager sessions inserted directly (local DB file only)
const mkSess = (email) => { const tok = crypto.randomBytes(32).toString('hex'); const now = Date.now(); db.prepare(`INSERT INTO sess (id_hash,kind,subject_id,method,email,must_change,created_at,expires_at,idle_until,ip,ua,remembered,last_seen) VALUES (?,?,?,?,?,0,?,?,?,?,?,1,?)`).run(sha(tok), 'admin', 0, 'staff', email, now, now + 864e5, now + 864e5, '127.0.0.1', 'x', now); return tok; };
const sTok = mkSess('staff.x@gmail.com'), mTok = mkSess('mgr.x@gmail.com');
const api = async (tok, path, body) => { const c = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: '__Host-bpa=' + tok } }); const r = body ? await c.post('/admin/api' + path, { data: body }) : await c.get('/admin/api' + path); return { s: r.status(), j: await r.json().catch(() => null) }; };
log('mgr plan', (await api(mTok, '/plans', { operator_code: 'JIO', price: '299', validity: XS('pv'), data: XS('pd'), benefits: X('pb'), category: 'popular' })).s);
// customers
const custs = [];
for (const [mob, name] of [['9000070101', `Ab "q' & x`], ['9000070102', 'Normal Name']]) { const c = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-test-ip': '10.7.0.' + mob.slice(-1) } }); log('signup', (await c.post('/api/auth/signup', { data: { name, mobile: mob, dob: '1992-03-04', password: 'cust-pass-123' } })).status()); custs.push(c); }
const C = custs[0];
const cfg = await (await C.get('/api/plans?operator=JIO&circle=')).json().catch(() => ({}));
const planId = (cfg.plans || [])[0]?.id; log('plan id', planId);
let u = 712400000100; const refs = [];
for (let i = 0; i < 4; i++) { const r = await C.post('/api/requests', { data: { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '987650000' + i, ...(i === 0 && planId ? { plan_id: planId } : { amount: '149' }), utr: String(u++), ...(i === 1 ? { promo_code: 'XSSCODE' } : {}) } }); const j = await r.json(); log('req', r.status(), j.error || j.request.ref); if (j.request) refs.push(j.request.ref); }
const rid = (ref) => db.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
log('staff done', (await api(sTok, `/requests/${rid(refs[0])}/done`, { op_ref: X('opref').slice(0, 60), note: X('note') })).s);
log('staff reject', (await api(sTok, `/requests/${rid(refs[2])}/reject`, { reason: X('reason') })).s);
log('ticket', (await C.post('/api/tickets', { data: { request_ref: refs[3], category: 'not_received', message: X('tkt') } })).status());
const tk = db.prepare('SELECT id FROM tickets ORDER BY id DESC LIMIT 1').get();
if (tk) log('owner reply', (await A(`/tickets/${tk.id}/reply`, { message: X('reply') })).s);
const cid = db.prepare("SELECT id FROM customers WHERE mobile='9000070101'").get().id;
log('note', (await A(`/customers/${cid}/notes`, { note: X('cnote'), tags: ['vip'] })).s);
log('wallet', (await A(`/customers/${cid}/wallet`, { kind: 'add', amount: '20', reason: X('wreason').slice(0, 120) })).s);
log('cashbook', (await A('/cashbook', { kind: 'expense', amount: '10', note: X('cash') })).s);
log('chat', (await A('/ai/chat', { text: 'hello ' + X('ownchat') })).s);
for (const ag of ['ceo', 'report', 'pending', 'support', 'marketing']) log('run', ag, (await A('/ai/run', { agent: ag, brief: 'x' })).s);
// visit owner views
const found = new Set();
const seen = new Set(); const check = async (label, pg = p) => { const ids = await pg.evaluate(() => [...document.querySelectorAll('[id^=xss]')].map((e) => e.id)); for (const i of ids) found.add(label + ':' + i); const tx = await pg.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('textarea,input')].map((e) => e.value).join(' ')); for (const m of tx.matchAll(/xssi?-([a-z-]+)/g)) seen.add(label.split('/')[0] + ':' + m[1]); };
const VIEWS = ['home', 'pending', 'requests', 'customers', 'support', 'income', 'provider', 'closeday', 'more', 'rates', 'plans', 'offers', 'settings', 'audit', 'backup', 'promo', 'ai', 'aichat', 'aimkt', 'aisupport', 'aiset', 'stat?k=volume', 'stat?k=cashback', 'stat?k=rejected', 'lapu'];
for (const v of VIEWS) {
  await p.goto(BASE + '/admin#/' + v); await p.waitForTimeout(900); await check('owner/' + v);
  // open first detail sheet if any
  for (const sel of ['[data-cid]', '[data-tid]', '[data-code]', '[data-rid]', '[data-id]', '.qcard', '.row[data-k]']) {
    const n = await p.locator(sel).count(); if (!n) continue;
    try { await p.locator(sel).first().click({ timeout: 1500 }); await p.waitForTimeout(700); await check('owner/' + v + '>' + sel); } catch (_) {}
    break;
  }
}
await p.evaluate(() => { const b = document.createElement('b'); b.id = 'xss-control'; document.body.appendChild(b); }); await check('control'); 
// staff view of pending/requests
const sctx = await mk(); try { await sctx.addCookies([{ name: '__Host-bpa', value: sTok, domain: 'localhost', path: '/', secure: true }]); } catch (e) { log('cookie', e.message); } const sp = await sctx.newPage();
for (const v of ['pending', 'requests']) { await sp.goto(BASE + '/admin#/' + v); await sp.waitForTimeout(900); await check('staff/' + v, sp); }
// customer app
const cctx = await mk(); const cp = await cctx.newPage(); cp.on('pageerror', (e) => errs.push('cust: ' + e.message));
await cp.goto(BASE + '/'); await cp.waitForTimeout(800);
log('cust login', await cp.evaluate(async () => (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mobile: '9000070101', password: 'cust-pass-123' }) })).status));
for (const v of ['', 'history', 'tickets', 'wallet', 'profile', 'request?s=mobile']) { await cp.goto(BASE + '/#/' + v); await cp.waitForTimeout(900); await check('cust/' + v, cp);
  for (const sel of ['[data-ref]', '[data-t]', '.hist .row', '.tk']) { const n = await cp.locator(sel).count(); if (!n) continue; try { await cp.locator(sel).first().click({ timeout: 1500 }); await cp.waitForTimeout(600); await check('cust/' + v + '>' + sel, cp); } catch (_) {} break; } }
log('payloads seen rendered as TEXT:', JSON.stringify([...seen].sort())); log('INJECTED:', JSON.stringify([...found]));
log('page errors:', JSON.stringify(errs.slice(0, 8)));
await browser.close();
