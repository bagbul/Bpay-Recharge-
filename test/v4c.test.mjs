// v4 batch 3 tests: staff accounts and the server-side permission matrix, fraud flags, receipts, private customer notes/tags,
// one-time brand change; plus backup/Excel/reset coverage.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-3', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-3', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
async function env3() {
  const e = await freshEnv(); mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(e.env); assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' });
  return { ...e, admin };
}
let ipn = 1;
async function staffLogin(env, email, claims = {}) { const c = new Client(env, '10.77.0.' + (ipn++)); const r = await c.post('/api/auth/firebase', { idToken: tok({ email, ...claims }) }); return { c, r }; }
const submit = (c, extra = {}) => c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '200', utr: nextUtr(), ...extra });
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;

// every owner-only admin route, with the method a browser would use
const OWNER_ONLY = [['GET', '/dashboard'], ['GET', '/income'], ['POST', '/cashbook', {}], ['GET', '/settings'], ['POST', '/settings', { app_name: 'Hacked' }], ['POST', '/security', {}],
  ['GET', '/audit'], ['GET', '/backup/full'], ['GET', '/backup/csv/customers'], ['POST', '/restore', {}], ['POST', '/reset', { confirm: 'DELETE ALL' }],
  ['POST', '/services', {}], ['POST', '/operators', { code: 'JIO', commission: 50 }], ['POST', '/customers/1/wallet', { amount: '100', note: 'x' }], ['POST', '/customers/1/delete', {}],
  ['POST', '/customers/1/notes', { note: 'x', tags: ['VIP'] }], ['GET', '/staff'], ['POST', '/staff', { email: 'evil@gmail.com', role: 'manager' }], ['POST', '/staff/1', { role: 'manager' }], ['POST', '/staff/1/delete', {}],
  ['GET', '/promos'], ['POST', '/promos', { code: 'HACK10', value: 10 }], ['POST', '/happy', {}], ['POST', '/offers', { title: 'x' }], ['GET', '/tickets'], ['GET', '/provider'], ['POST', '/provider/set', {}],
  ['GET', '/closeday'], ['POST', '/topups/1/approve', {}], ['POST', '/password', {}]];
const MANAGER_EXTRA = [['GET', '/customers'], ['GET', '/customers/1'], ['POST', '/customers/1/block', { blocked: true }], ['GET', '/catalog'], ['POST', '/plans', {}]];

test('staff: Google sign-in only, verified email on the active list, permission matrix enforced on every route', async () => {
  const { env, DB, admin } = await env3();
  const A = await signup(env, '9000003001', 'Alice');
  assert.equal((await admin.post('/admin/api/staff', { email: 'Rahim.Staff@Gmail.com', role: 'staff', name: 'Rahim' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'bagbulshops@gmail.com', role: 'staff' })).status, 400);
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 409);
  // not verified / not Google / not on the list => no staff session (at most a customer one), /admin stays "Not found"
  for (const [email, claims] of [['rahim.staff@gmail.com', { email_verified: false }], ['rahim.staff@gmail.com', { firebase: { sign_in_provider: 'password' } }], ['stranger@gmail.com', {}]]) {
    const { c, r } = await staffLogin(env, email, claims); assert.notEqual(r.json && r.json.staff, true, email);
    assert.equal((await c.get('/admin')).status, 404); assert.equal((await c.get('/admin/api/me')).status, 404);
  }
  // a staff password at /staff-login does not exist: only the owner's password works there
  assert.equal((await new Client(env, '10.78.0.1').post('/api/staff/login', { password: 'rahim' })).status, 401);
  const { c: S, r: sr } = await staffLogin(env, 'RAHIM.staff@gmail.com'); assert.equal(sr.status, 200); assert.equal(sr.json.staff, true);
  const { c: M } = await staffLogin(env, 'mina.manager@gmail.com');
  assert.equal((await S.get('/admin')).status, 200);
  const me = (await S.get('/admin/api/me')).json; assert.equal(me.role, 'staff'); assert.equal(me.admin.email, 'rahim.staff@gmail.com'); assert.equal(me.provider, undefined);
  // forbidden for both roles
  for (const [m, p, b] of OWNER_ONLY) {
    for (const [who, c] of [['staff', S], ['manager', M]]) { const r = m === 'GET' ? await c.get('/admin/api' + p) : await c.post('/admin/api' + p, b); assert.equal(r.status, 403, `${who} ${m} ${p}`); }
  }
  for (const [m, p, b] of MANAGER_EXTRA) { const r = m === 'GET' ? await S.get('/admin/api' + p) : await S.post('/admin/api' + p, b); assert.equal(r.status, 403, `staff ${m} ${p}`); }
  for (const [m, p] of MANAGER_EXTRA.filter(([m]) => m === 'GET')) assert.equal((await M.get('/admin/api' + p)).status, 200, `manager ${p}`);
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='app_name'`).get().v, 'B Pay'); // nothing changed by the refused calls
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM staff`).get().n, 2);
  // manager sees no commission rates
  const cat = (await M.get('/admin/api/catalog')).json; assert.equal(cat.operators[0].commission, undefined); assert.deepEqual(cat.offers, []);
  // staff can do Done / Reject; cannot change the cashback or commission; the audit and done_by name them
  const r1 = await submit(A); const r2 = await submit(A, { account: '9876543211' });
  const q = (await S.get('/admin/api/queue')).json; assert.equal(q.requests.length, 2); assert.equal(q.requests[0].exp_earned, undefined); assert.deepEqual(q.topups, []);
  const dn = await S.post(`/admin/api/requests/${reqId(DB, r1.json.request.ref)}/done`, { cashback: '150', earned: '0' }); assert.equal(dn.status, 200, dn.text);
  assert.equal(dn.json.request.cashback, 200); assert.equal(dn.json.provider, undefined); assert.equal(dn.json.request.done_by, 'staff (Google rahim.staff@gmail.com)');
  assert.equal((await M.post(`/admin/api/requests/${reqId(DB, r2.json.request.ref)}/reject`, { reason: 'Duplicate request' })).status, 200);
  const acts = DB.raw.prepare(`SELECT actor, action FROM audit WHERE action IN ('request.done','request.reject','staff.denied','login.staff.google')`).all();
  assert.ok(acts.some((a) => a.action === 'request.done' && a.actor === 'staff (Google rahim.staff@gmail.com)'));
  assert.ok(acts.some((a) => a.action === 'request.reject' && a.actor === 'manager (Google mina.manager@gmail.com)'));
  assert.ok(acts.filter((a) => a.action === 'staff.denied').length > 20);
  // disabling kills the session at once; enabling does not bring the old session back
  const sid = DB.raw.prepare(`SELECT id FROM staff WHERE email='rahim.staff@gmail.com'`).get().id;
  assert.equal((await admin.post(`/admin/api/staff/${sid}`, { active: false })).status, 200);
  assert.equal((await S.get('/admin/api/queue')).status, 404); assert.equal((await S.get('/admin')).status, 404);
  assert.notEqual((await staffLogin(env, 'rahim.staff@gmail.com')).r.json.staff, true);
  await admin.post(`/admin/api/staff/${sid}`, { active: true }); assert.equal((await S.get('/admin/api/queue')).status, 404);
  // removing kills it too; role change ends the session
  const { c: S2 } = await staffLogin(env, 'rahim.staff@gmail.com'); assert.equal((await S2.get('/admin/api/queue')).status, 200);
  await admin.post(`/admin/api/staff/${sid}`, { role: 'manager' }); assert.equal((await S2.get('/admin/api/queue')).status, 404);
  const mid = DB.raw.prepare(`SELECT id FROM staff WHERE email='mina.manager@gmail.com'`).get().id;
  await admin.post(`/admin/api/staff/${mid}/delete`, {}); assert.equal((await M.get('/admin/api/customers')).status, 404);
  // v24: the 8-hour limit is back by the owner's rule: a staff session older than 8 hours is signed out
  const { c: S3 } = await staffLogin(env, 'rahim.staff@gmail.com'); assert.equal((await S3.get('/admin/api/me')).status, 200);
  DB.raw.exec(`UPDATE sess SET created_at = created_at - ${8 * 3600e3 + 1000} WHERE method='staff'`);
  assert.equal((await S3.get('/admin/api/me')).status, 404);
  for (const a of ['staff.add', 'staff.disable', 'staff.enable', 'staff.change', 'staff.remove']) assert.ok(DB.raw.prepare(`SELECT 1 FROM audit WHERE action=?`).get(a), a);
});

test('fraud flags: rejected x3 in 30 days, same number+amount within 10 min, >5 an hour, used-UTR tries, Watch tag; never shown to customers', async () => {
  const { env, DB, admin } = await env3();
  const A = await signup(env, '9000003002', 'Alice'), B = await signup(env, '9000003003', 'Bob');
  for (let i = 0; i < 3; i++) { const r = await submit(A, { account: '98000000' + (10 + i) }); await admin.post(`/admin/api/requests/${reqId(DB, r.json.request.ref)}/reject`, { reason: 'Duplicate request' }); }
  const used = nextUtr(); await submit(B, { utr: used, account: '9811111111' });
  assert.equal((await submit(A, { utr: used, account: '9822222222' })).status, 409); // UTR rule unchanged
  const a1 = await submit(A, { account: '9833333333', amount: '149' });
  const b1 = await submit(B, { account: '9833333333', amount: '149' }); // same number + amount, other customer, within 10 min
  for (let i = 0; i < 5; i++) await submit(B, { account: '98444444' + (10 + i), amount: String(10 + i) });
  const q = (await admin.get('/admin/api/queue')).json.requests;
  const fa = q.find((r) => r.ref === a1.json.request.ref).flags.map((f) => f.code);
  assert.ok(fa.includes('rejected') && fa.includes('repeat') && fa.includes('utr'), fa.join());
  const fb = q.find((r) => r.ref === b1.json.request.ref).flags.map((f) => f.code); assert.ok(fb.includes('repeat'));
  const last = q.filter((r) => r.customer_name === 'Bob').sort((x, y) => y.id - x.id)[0].flags.map((f) => f.code); assert.ok(last.includes('burst'), last.join());
  // Watch tag (owner only) shows on every pending request of that customer
  const bid = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9000003003'`).get().id;
  assert.equal((await admin.post(`/admin/api/customers/${bid}/notes`, { note: 'Paid late twice <b>', tags: ['Watch', 'Regular'] })).status, 200);
  assert.equal((await admin.post(`/admin/api/customers/${bid}/notes`, { tags: ['Gold'] })).status, 400);
  const q2 = (await admin.get('/admin/api/queue')).json.requests; assert.ok(q2.filter((r) => r.customer_name === 'Bob').every((r) => r.flags.some((f) => f.code === 'watch')));
  const dash = (await admin.get('/admin/api/dashboard')).json; assert.ok(dash.attention.length >= 3);
  assert.deepEqual((await admin.get('/admin/api/customers?tag=Watch')).json.customers.map((c) => c.id), [bid]);
  assert.equal((await admin.get('/admin/api/customers?tag=VIP')).json.customers.length, 0);
  // customers never see flags, notes or tags anywhere
  for (const p of ['/api/me', '/api/history', '/api/wallet', '/api/my-numbers', '/api/tickets', '/api/config', '/api/requests/' + b1.json.request.ref]) {
    const r = await B.get(p); assert.ok(r.status < 500, p);
    assert.ok(!/Paid late|Watch|"tags"|"flags"|"note"/.test(r.text), p + ' leaked: ' + r.text.slice(0, 200));
  }
  const c2 = (await admin.get('/admin/api/backup/csv/customers')).text; assert.match(c2, /Watch,Regular/); assert.match(c2, /Paid late twice/);
  const bk = (await admin.get('/admin/api/backup/full')).json; assert.equal(bk.tables.customer_notes.length, 1);
});

test('receipt: own Done request only; not for pending, rejected or another customer', async () => {
  const { env, DB, admin } = await env3();
  const A = await signup(env, '9000003004', 'Alice'), B = await signup(env, '9000003005', 'Bob');
  const r1 = await submit(A), r2 = await submit(A, { account: '9876543219' }), r3 = await submit(A, { account: '9876543218' });
  assert.equal((await A.get(`/api/requests/${r1.json.request.ref}/receipt`)).status, 409); // pending
  await admin.post(`/admin/api/requests/${reqId(DB, r1.json.request.ref)}/done`, {});
  await admin.post(`/admin/api/requests/${reqId(DB, r2.json.request.ref)}/reject`, { reason: 'Duplicate request' });
  const ok = await A.get(`/api/requests/${r1.json.request.ref}/receipt`); assert.equal(ok.status, 200);
  assert.equal(ok.json.receipt.ref, r1.json.request.ref); assert.equal(ok.json.receipt.amount, 20000); assert.equal(ok.json.receipt.cashback, 200); assert.equal(ok.json.receipt.shop, 'B Pay');
  assert.equal(ok.json.receipt.earned, undefined);
  assert.equal((await A.get(`/api/requests/${r2.json.request.ref}/receipt`)).status, 409);
  assert.equal((await B.get(`/api/requests/${r1.json.request.ref}/receipt`)).status, 404);
  assert.equal((await new Client(env).get(`/api/requests/${r1.json.request.ref}/receipt`)).status, 401);
  assert.equal((await A.get(`/api/requests/R0000000000/receipt`)).status, 404);
  void r3;
});

test('brand: old shop names become "B Pay" once, audited; a name the owner sets later is kept', async () => {
  const { env, DB } = await freshEnv({ v2: true });
  DB.raw.exec(`INSERT INTO settings VALUES ('shop_name','BAGBUL SHOPS'),('app_name','Bagbul Pay')`);
  const admin = await adminLogin(env);
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='shop_name'`).get().v, 'B Pay');
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='app_name'`).get().v, 'B Pay');
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='upi_name'`).get().v, 'Bagbul Pay'); // payment name untouched
  const a = DB.raw.prepare(`SELECT * FROM audit WHERE action='settings.update' AND target='brand'`).get(); assert.ok(a); assert.match(a.before, /BAGBUL SHOPS/);
  await admin.post('/admin/api/settings', { shop_name: 'My Shop' });
  mod._internals.resetForTests(); await new Client(env).get('/api/config');
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='shop_name'`).get().v, 'My Shop');
});

test('reset keeps staff accounts and wipes notes; restore brings notes back and signs staff out', async () => {
  const { env, DB, admin } = await env3();
  await signup(env, '9000003006', 'Alice');
  await admin.post('/admin/api/staff', { email: 'keep.me@gmail.com', role: 'staff' });
  await admin.post('/admin/api/customers/1/notes', { note: 'good customer', tags: ['VIP'] });
  const { c: S } = await staffLogin(env, 'keep.me@gmail.com'); assert.equal((await S.get('/admin/api/queue')).status, 200);
  const bk = (await admin.get('/admin/api/backup/full')).json; assert.equal(bk.tables.staff.length, 1);
  assert.match((await admin.get('/admin/api/backup/csv/staff')).text, /keep\.me@gmail\.com/);
  await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' });
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM customer_notes').get().n, 0); assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM staff').get().n, 1);
  const rs = await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: bk }); assert.equal(rs.status, 200, rs.text);
  assert.equal(DB.raw.prepare('SELECT note FROM customer_notes').get().note, 'good customer');
  assert.equal((await S.get('/admin/api/queue')).status, 404);
});
