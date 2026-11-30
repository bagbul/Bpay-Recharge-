import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mod, freshEnv, Client, signup, adminLogin, nextUtr, ADMIN_PW, v2Tables, pbkdf2Hex } from './helpers.mjs';

async function setRates(admin, code, commission, cust, ct = 'pct', cy = 'pct') {
  const r = await admin.post('/admin/api/operators', { code, commission, cust_comm: cust, comm_type: ct, cust_type: cy });
  assert.equal(r.status, 200, r.text);
}
async function submit(c, extra = {}) {
  return c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '299', utr: nextUtr(), ...extra });
}

test('security headers on pages and API', async () => {
  const { env } = await freshEnv();
  const c = new Client(env);
  for (const p of ['/', '/api/config', '/admin', '/nope']) {
    const r = await c.get(p);
    assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/, p);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('referrer-policy'));
  }
});

test('TEST 1: /admin logged out shows nothing (same plain 404 as any unknown page)', async () => {
  const { env } = await freshEnv();
  const c = new Client(env);
  const unknown = await c.get('/this-page-does-not-exist');
  for (const p of ['/admin', '/admin/', '/admin/admin.js', '/admin/admin.css', '/admin/index.html', '/admin/api/me', '/admin/api/queue', '/admin/api/backup/full']) {
    const r = await c.get(p);
    assert.equal(r.status, 404, p); assert.equal(r.text, unknown.text, p); assert.equal(r.text, 'Not found');
  }
  const post = await c.post('/admin/api/settings', { upi_id: 'hacker@ybl' });
  assert.equal(post.status, 404);
  // the public pages contain no admin code or hints
  for (const p of ['/', '/app.js', '/staff-login', '/staff-login.js']) {
    const r = await c.get(p);
    assert.doesNotMatch(r.text, /admin\/api|admin\.js|viewPending|doneSheet|reject_reasons/, p);
  }
});

test('TEST 2: a customer opening /admin is refused', async () => {
  const { env } = await freshEnv();
  const cu = await signup(env, '9000000001');
  for (const p of ['/admin', '/admin/admin.js', '/admin/api/me', '/admin/api/customers']) assert.equal((await cu.get(p)).status, 404, p);
  // a customer cookie copied into the admin cookie name is not an admin session either
  const forged = new Client(env); forged.jar['__Host-bpa'] = cu.jar['__Host-bpc'];
  assert.equal((await forged.get('/admin')).status, 404);
});

test('TEST 3: customer A cannot read customer B\'s requests or wallet', async () => {
  const { env } = await freshEnv();
  const A = await signup(env, '9000000011', 'Alice'); const B = await signup(env, '9000000022', 'Bob');
  const rb = await submit(B, { account: '9123456780' }); assert.equal(rb.status, 200, rb.text);
  const bRef = rb.json.request.ref;
  assert.equal((await A.get('/api/requests/' + bRef)).status, 404);
  const listA = await A.get('/api/requests'); assert.equal(listA.json.requests.length, 0);
  const walletA = await A.get('/api/wallet'); assert.equal(walletA.json.holds.length, 0); assert.equal(walletA.json.tx.length, 0);
  // trying to pass B's id in query/body does nothing — everything is scoped by the session
  const meA = await A.get('/api/me?customer_id=2&id=2'); assert.equal(meA.json.me.name, 'Alice');
  assert.equal((await A.get('/api/requests?customer_id=2')).json.requests.length, 0);
  assert.equal((await B.get('/api/requests/' + bRef)).status, 200);
});

test('TEST 4: tampered requests are refused / ignored', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env);
  await setRates(admin, 'JIO', 2, 1);
  const c = await signup(env, '9000000033');
  // client-sent price/cashback/status/balance/customer fields are ignored
  const r = await submit(c, { amount: '299', cashback: 9999, exp_cashback: 99999, status: 'success', balance: 100000, customer_id: 99, wallet_used: 50000, pay_amount: 1 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.request.status, 'pending'); assert.equal(r.json.request.amount, 29900); assert.equal(r.json.request.exp_cashback, 299); assert.equal(r.json.request.wallet_used, 0);
  // plan price comes from the DB, not the browser
  await admin.post('/admin/api/plans', { operator_code: 'JIO', circle: '', category: 'popular', price: '349', validity: '28 days' });
  const plan = (await c.get('/api/plans?operator=JIO&circle=West%20Bengal')).json.plans[0];
  const rp = await submit(c, { plan_id: plan.id, amount: '1' }); assert.equal(rp.json.request.amount, 34900);
  // use_wallet with an empty wallet holds nothing; balance can't be set by the customer
  const rw = await submit(c, { use_wallet: true }); assert.equal(rw.json.request.wallet_used, 0);
  const me = await c.get('/api/me'); assert.equal(me.json.me.balance, 0);
  // admin APIs with a customer session: all refused
  for (const [p, b] of [['/admin/api/requests/1/done', {}], ['/admin/api/customers/1/wallet', { kind: 'add', amount: '1000', reason: 'x' }], ['/admin/api/settings', { add_money_enabled: true }], ['/admin/api/customers/1/block', { blocked: false }], ['/admin/api/plans', { operator_code: 'JIO', price: '1' }]]) {
    assert.equal((await c.post(p, b)).status, 404, p);
  }
  assert.equal(DB.raw.prepare(`SELECT balance FROM customers WHERE mobile='9000000033'`).get().balance, 0);
  // customer endpoints that change status do not exist
  assert.equal((await c.post('/api/requests/' + r.json.request.ref, { status: 'success' })).status, 404);
  // cross-site POST is refused
  assert.equal((await c.post('/api/requests', {}, { origin: 'https://evil.example' })).status, 403);
  // non-JSON body refused
  assert.equal((await c.req('POST', '/api/requests', 'a=b', { 'content-type': 'application/x-www-form-urlencoded' })).status, 415);
});

test('TEST 5: the same UTR twice is refused (requests and top-ups share one UTR list)', async () => {
  const { env, DB } = await freshEnv();
  const a = await signup(env, '9000000044'); const b = await signup(env, '9000000055');
  const utr = nextUtr();
  assert.equal((await submit(a, { utr })).status, 200);
  const dup = await submit(b, { utr }); assert.equal(dup.status, 409); assert.match(dup.json.error, /already used/);
  const dupSelf = await submit(a, { utr }); assert.equal(dupSelf.status, 409);
  for (const bad of ['12345', '1234567890123', 'abcdefghijkl', '12345678901a', ' ']) assert.equal((await submit(a, { utr: bad })).status, 400, bad);
  const admin = await adminLogin(env);
  await admin.post('/admin/api/settings', { add_money_enabled: true });
  const top = await b.post('/api/wallet/topup', { amount: '100', utr }); assert.equal(top.status, 409);
  // DB-level unique constraint backs the server check
  assert.throws(() => DB.raw.prepare(`INSERT INTO utrs (utr,kind,ref,created_at) VALUES (?,?,?,?)`).run(utr, 'request', 'X', 'now'), /UNIQUE/);
});

test('full flow: request -> UTR -> admin Done -> cashback in wallet -> income', async () => {
  const { env } = await freshEnv();
  const admin = await adminLogin(env);
  await setRates(admin, 'JIO', 3, 1);
  const c = await signup(env, '9000000066');
  const q = await c.get('/api/quote?operator=JIO&amount=349'); assert.equal(q.json.cashback, 349);
  const r = await submit(c, { amount: '349' }); assert.equal(r.status, 200);
  const queue = await admin.get('/admin/api/queue'); assert.equal(queue.json.requests.length, 1);
  const item = queue.json.requests[0]; assert.equal(item.exp_earned, 1047); assert.equal(item.exp_cashback, 349);
  // cashback is NOT credited on submit
  assert.equal((await c.get('/api/me')).json.me.balance, 0);
  const done = await admin.post(`/admin/api/requests/${item.id}/done`, { earned: '10.50' }); assert.equal(done.status, 200, done.text);
  assert.equal(done.json.request.status, 'success'); assert.equal(done.json.request.earned, 1050); assert.equal(done.json.request.cashback, 349);
  const w = await c.get('/api/wallet'); assert.equal(w.json.balance, 349); assert.equal(w.json.tx[0].kind, 'cashback');
  // second Done is refused (no double cashback)
  assert.equal((await admin.post(`/admin/api/requests/${item.id}/done`, {})).status, 409);
  assert.equal((await c.get('/api/wallet')).json.balance, 349);
  await admin.post('/admin/api/cashbook', { kind: 'expense', amount: '50', note: 'Rent share' });
  const inc = await admin.get('/admin/api/income');
  assert.deepEqual([inc.json.totals.volume, inc.json.totals.earned, inc.json.totals.cashback, inc.json.totals.expenses, inc.json.totals.net], [34900, 1050, 349, 5000, 1050 - 349 - 5000]);
  const dash = await admin.get('/admin/api/dashboard'); assert.equal(dash.json.today.net, 1050 - 349 - 5000);
});

test('wallet use: held at submit, released on reject, used on Done, never negative', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env);
  const c = await signup(env, '9000000077');
  const cid = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9000000077'`).get().id;
  assert.equal((await admin.post(`/admin/api/customers/${cid}/wallet`, { kind: 'add', amount: '100', reason: 'goodwill' })).status, 200);
  const r1 = await submit(c, { amount: '60', use_wallet: true, utr: undefined }); assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.request.wallet_used, 6000); assert.equal(r1.json.request.pay_amount, 0); assert.equal(r1.json.request.utr, null);
  let me = (await c.get('/api/me')).json.me; assert.equal(me.on_hold, 6000); assert.equal(me.available, 4000);
  // second request can only hold what is left (40), the rest is paid by UPI
  const r2 = await submit(c, { amount: '100', use_wallet: true }); assert.equal(r2.json.request.wallet_used, 4000); assert.equal(r2.json.request.pay_amount, 6000);
  me = (await c.get('/api/me')).json.me; assert.equal(me.available, 0);
  // admin cannot deduct money that is on hold
  const ded = await admin.post(`/admin/api/customers/${cid}/wallet`, { kind: 'deduct', amount: '1', reason: 'x' }); assert.equal(ded.status, 409);
  const q = (await admin.get('/admin/api/queue')).json.requests;
  assert.equal((await admin.post(`/admin/api/requests/${q[0].id}/reject`, { reason: 'Wrong number or operator' })).status, 200);
  me = (await c.get('/api/me')).json.me; assert.equal(me.on_hold, 4000); assert.equal(me.balance, 10000);
  assert.equal((await admin.post(`/admin/api/requests/${q[1].id}/done`, {})).status, 200);
  me = (await c.get('/api/me')).json.me; assert.equal(me.on_hold, 0); assert.equal(me.balance, 6000);
  // DB CHECK constraints: a balance can never go negative, hold never above balance
  assert.throws(() => DB.raw.prepare(`UPDATE customers SET balance = -1 WHERE id=?`).run(cid), /CHECK/);
  assert.throws(() => DB.raw.prepare(`UPDATE customers SET on_hold = balance + 1 WHERE id=?`).run(cid), /CHECK/);
  const big = await admin.post(`/admin/api/customers/${cid}/wallet`, { kind: 'deduct', amount: '61', reason: 'x' }); assert.equal(big.status, 409);
  assert.equal((await admin.post(`/admin/api/customers/${cid}/wallet`, { kind: 'deduct', amount: '60', reason: 'x' })).status, 200);
  assert.equal((await c.get('/api/me')).json.me.balance, 0);
  // wallet use switched off -> nothing is held
  await admin.post(`/admin/api/customers/${cid}/wallet`, { kind: 'add', amount: '50', reason: 'x' });
  await admin.post('/admin/api/settings', { allow_wallet_use: false });
  assert.equal((await submit(c, { use_wallet: true })).json.request.wallet_used, 0);
});

test('add money is OFF by default and refused by the server', async () => {
  const { env } = await freshEnv();
  const c = await signup(env, '9000000088');
  const cfg = (await c.get('/api/config')).json.config; assert.equal(cfg.wallet.add_money, false);
  const r = await c.post('/api/wallet/topup', { amount: '100', utr: nextUtr() }); assert.equal(r.status, 403);
  const admin = await adminLogin(env);
  await admin.post('/admin/api/settings', { add_money_enabled: true });
  const ok = await c.post('/api/wallet/topup', { amount: '100', utr: nextUtr() }); assert.equal(ok.status, 200);
  const t = (await admin.get('/admin/api/queue')).json.topups[0];
  assert.equal((await admin.post(`/admin/api/topups/${t.id}/approve`, {})).status, 200);
  assert.equal((await c.get('/api/me')).json.me.balance, 10000);
});

test('shop closed, min/max and blocked customers are enforced on the server', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env);
  const c = await signup(env, '9000000099');
  assert.equal((await submit(c, { amount: '5' })).status, 400);
  assert.equal((await submit(c, { amount: '10001' })).status, 400);
  assert.equal((await submit(c, { amount: '-50' })).status, 400);
  assert.equal((await submit(c, { amount: '1e3' })).status, 400);
  await admin.post('/admin/api/settings', { shop_closed: true });
  assert.equal((await submit(c)).status, 403);
  await admin.post('/admin/api/settings', { shop_closed: false });
  const cid = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9000000099'`).get().id;
  await admin.post(`/admin/api/customers/${cid}/block`, { blocked: true });
  assert.equal((await submit(c)).status, 401); // blocked = logged out
  const again = new Client(env); const l = await again.post('/api/auth/login', { mobile: '9000000099', password: 'cust-pass-123' }); assert.equal(l.status, 403);
});

test('admin password: lockout after 5 wrong tries, escalates, audit-logged', async () => {
  const { env, DB } = await freshEnv();
  const x = new Client(env, '10.5.5.5');
  for (let i = 0; i < 4; i++) assert.equal((await x.post('/api/staff/login', { password: 'wrong-' + i })).status, 401);
  const fifth = await x.post('/api/staff/login', { password: 'wrong-5' }); assert.equal(fifth.status, 429); assert.match(fifth.json.error, /15 min/);
  // even the right password is refused while locked, from any IP (account lock)
  assert.equal((await new Client(env, '10.6.6.6').post('/api/staff/login', { password: ADMIN_PW })).status, 429);
  const rows = DB.raw.prepare(`SELECT action FROM audit WHERE action LIKE 'login.admin%'`).all().map((r) => r.action);
  assert.equal(rows.filter((a) => a === 'login.admin.fail').length, 5); assert.ok(rows.includes('login.admin.locked'));
  // escalation: expire the lock, 5 more wrong -> 30 min
  DB.raw.exec(`UPDATE guard SET locked_until = 0`);
  for (let i = 0; i < 4; i++) await x.post('/api/staff/login', { password: 'nope' });
  const esc2 = await x.post('/api/staff/login', { password: 'nope' }); assert.equal(esc2.status, 429); assert.match(esc2.json.error, /30 min/);
  // per-IP lock: a different IP with the account unlocked still locked from that IP
  DB.raw.exec(`UPDATE guard SET locked_until = 0 WHERE k LIKE 'a:acct:%'`);
  assert.equal((await x.post('/api/staff/login', { password: ADMIN_PW })).status, 429);
  assert.equal((await new Client(env, '10.7.7.7').post('/api/staff/login', { password: ADMIN_PW })).status, 200);
});

test('short admin password: accepted once, then forced to set a new 12+ char password', async () => {
  const { env, DB } = await freshEnv({ adminPw: 'short123' });
  const oldHash = DB.raw.prepare(`SELECT pass_hash FROM admins`).get().pass_hash;
  const a = new Client(env, '10.8.8.8');
  const r = await a.post('/api/staff/login', { password: 'short123' }); assert.equal(r.status, 200); assert.equal(r.json.must_change, true);
  const page = await a.get('/admin'); assert.equal(page.status, 200); assert.match(page.text, /Set a new password/); assert.doesNotMatch(page.text, /admin\.js/);
  assert.equal((await a.get('/admin/admin.js')).status, 404);
  assert.equal((await a.get('/admin/api/queue')).status, 403);
  assert.equal((await a.post('/admin/api/password', { current: 'short123', next: 'tooshort' })).status, 400);
  assert.equal((await a.post('/admin/api/password', { current: 'wrong', next: 'a much longer passphrase 9' })).status, 401);
  assert.equal((await a.post('/admin/api/password', { current: 'short123', next: 'a much longer passphrase 9' })).status, 200);
  assert.notEqual(DB.raw.prepare(`SELECT pass_hash FROM admins`).get().pass_hash, oldHash);
  assert.equal((await a.get('/admin/api/queue')).status, 200);
  const page2 = await a.get('/admin'); assert.match(page2.text, /admin\.js/);
  assert.equal((await new Client(env, '10.8.8.9').post('/api/staff/login', { password: 'short123' })).status, 401);
  assert.equal((await new Client(env, '10.8.8.9').post('/api/staff/login', { password: 'a much longer passphrase 9' })).json.must_change, false);
});

test('sessions: HttpOnly Secure SameSite=Lax cookies, stored hashed, logout revokes server-side', async () => {
  const { env, DB } = await freshEnv();
  const a = new Client(env, '10.3.3.3');
  const r = await a.req('POST', '/api/staff/login', { password: ADMIN_PW });
  const ck = r.headers.getSetCookie()[0];
  assert.match(ck, /^__Host-bpa=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800$/); // v24: owner/staff sessions 8 h
  const token = a.jar['__Host-bpa'];
  const row = DB.raw.prepare(`SELECT * FROM sess`).get();
  assert.notEqual(row.id_hash, token); assert.equal(row.id_hash, crypto.createHash('sha256').update(token).digest('hex'));
  const stolen = new Client(env); stolen.jar['__Host-bpa'] = token;
  assert.equal((await stolen.get('/admin/api/me')).status, 200);
  await a.post('/admin/api/logout', {});
  assert.equal((await stolen.get('/admin/api/me')).status, 404);
  // expired session refused
  const b = await adminLogin(env);
  DB.raw.exec(`UPDATE sess SET idle_until = 1`);
  assert.equal((await b.get('/admin')).status, 404);
});

test('maintenance key is disabled in the normal build', async () => {
  const { env } = await freshEnv();
  const c = new Client(env);
  assert.equal((await c.post('/api/staff/maint', { key: 'anything' })).status, 404);
  assert.equal((await c.get('/api/staff/maint-dump', { 'x-maint-key': 'anything' })).status, 404);
});

test('customer login lockout', async () => {
  const { env } = await freshEnv();
  await signup(env, '9000000111');
  const x = new Client(env, '10.4.4.4');
  for (let i = 0; i < 4; i++) assert.equal((await x.post('/api/auth/login', { mobile: '9000000111', password: 'bad' })).status, 401);
  assert.equal((await x.post('/api/auth/login', { mobile: '9000000111', password: 'bad' })).status, 429);
  assert.equal((await x.post('/api/auth/login', { mobile: '9000000111', password: 'cust-pass-123' })).status, 429); // locked from that IP
  // v24 (owner's rule): the lock is per number AND IP, so the real customer on another phone/network still gets in
  assert.equal((await new Client(env, '10.4.4.5').post('/api/auth/login', { mobile: '9000000111', password: 'cust-pass-123' })).status, 200);
});

// ---------------- Firebase ID tokens, verified against a locally generated RSA key and a mocked JWKS
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function fbToken(claims = {}, key = privateKey, kid = 'test-kid') {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid, typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-1001', user_id: 'uid-1001', auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email: 'someone@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  const sig = crypto.sign('sha256', Buffer.from(h + '.' + p), key).toString('base64url');
  return `${h}.${p}.${sig}`;
}
const ADMIN_CLAIMS = { sub: 'uid-admin', email: 'bagbulshops@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
async function fbEnv() {
  const e = await freshEnv();
  mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(e.env);
  return { ...e, admin };
}
const tryTok = async (env, tok) => new Client(env, '10.20.' + Math.floor(Math.random() * 200) + '.' + Math.floor(Math.random() * 200)).post('/api/auth/firebase', { idToken: tok });

test('Firebase verifier: built-in default until admin overrides; config is validated; config is public, no secrets', async () => {
  const { env, admin } = await fbEnv();
  // admin fields empty -> the built-in bagbul-shops config is live, so a token for another project is refused as wrong project
  assert.equal((await tryTok(env, fbToken())).status, 401);
  const def = (await new Client(env).get('/api/config')).json.config.login;
  assert.equal(def.google, true);
  assert.deepEqual(def.firebase, { apiKey: 'AIzaSyBWjrxJ0kU4czdZWE0mljfgRdHoIP84fpw', authDomain: 'bagbul-shops.firebaseapp.com', projectId: 'bagbul-shops', appId: '1:759141886970:web:679aa6d04d149e28bf5243' });
  assert.equal(def.phone_otp, false);
  assert.equal(def.password, true);
  assert.equal((await admin.post('/admin/api/security', { ...FBCFG, firebase_api_key: 'nope' })).status, 400);
  assert.equal((await admin.post('/admin/api/security', { ...FBCFG, firebase_project_id: 'Bad Project' })).status, 400);
  assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  const cfg = (await new Client(env).get('/api/config')).json.config.login;
  assert.deepEqual(cfg.firebase, { apiKey: FBCFG.firebase_api_key, authDomain: FBCFG.firebase_auth_domain, projectId: PROJECT, appId: FBCFG.firebase_app_id });
  assert.equal(cfg.phone_otp, false);
  await admin.post('/admin/api/security', { phone_otp_enabled: true });
  assert.equal((await new Client(env).get('/api/config')).json.config.login.phone_otp, true);
});

test('Firebase verifier: built-in project bagbul-shops (aud bagbul-shops, iss securetoken.google.com/bagbul-shops)', async () => {
  const { env, admin, DB } = await fbEnv();
  const BP = 'bagbul-shops', ISS = 'https://securetoken.google.com/bagbul-shops';
  const st = (await admin.get('/admin/api/settings')).json.settings;
  assert.equal(st.firebase_builtin, '1');
  assert.equal(st.firebase_project_id, BP);
  // a customer with the right aud/iss signs in
  const c = new Client(env, '10.50.0.1');
  const r = await c.post('/api/auth/firebase', { idToken: fbToken({ aud: BP, iss: ISS, sub: 'uid-bs-1', email: 'cust@gmail.com' }) });
  assert.equal(r.status, 200);
  assert.equal((await c.get('/admin')).status, 404);
  // the admin email (Google, verified) becomes admin
  const g = new Client(env, '10.50.0.2');
  assert.equal((await g.post('/api/auth/firebase', { idToken: fbToken({ ...ADMIN_CLAIMS, aud: BP, iss: ISS }) })).status, 200);
  assert.equal((await g.get('/admin')).status, 200);
  // admin email but unverified -> not admin
  const u = new Client(env, '10.50.0.3');
  await u.post('/api/auth/firebase', { idToken: fbToken({ ...ADMIN_CLAIMS, sub: 'uid-unv', email_verified: false, aud: BP, iss: ISS }) });
  assert.equal((await u.get('/admin')).status, 404);
  // wrong aud or wrong iss for bagbul-shops is refused
  assert.equal((await tryTok(env, fbToken({ aud: 'bagbul-pay', iss: ISS }))).status, 401);
  assert.equal((await tryTok(env, fbToken({ aud: BP, iss: 'https://securetoken.google.com/bagbul-pay' }))).status, 401);
  assert.equal((await tryTok(env, fbToken({ aud: BP, iss: 'https://accounts.google.com' }))).status, 401);
  // an admin override replaces the built-in: bagbul-shops tokens then no longer pass
  assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  assert.equal((await tryTok(env, fbToken({ aud: BP, iss: ISS, sub: 'uid-bs-2' }))).status, 401);
  assert.equal((await tryTok(env, fbToken({ sub: 'uid-test-ok' }))).status, 200);
});

test('Firebase verifier: wrong aud, wrong iss, expired, future iat/auth_time, empty sub, bad signature, tampered payload, unknown kid', async () => {
  const { env, admin, DB } = await fbEnv();
  await admin.post('/admin/api/security', FBCFG);
  const now = Math.floor(Date.now() / 1000);
  const cases = {
    'wrong aud': fbToken({ aud: 'some-other-project' }),
    'wrong iss': fbToken({ iss: 'https://securetoken.google.com/some-other-project' }),
    'google iss (not firebase)': fbToken({ iss: 'https://accounts.google.com' }),
    'expired': fbToken({ exp: now - 120 }),
    'iat in future': fbToken({ iat: now + 600 }),
    'auth_time in future': fbToken({ auth_time: now + 600 }),
    'no auth_time': fbToken({ auth_time: undefined }),
    'empty sub': fbToken({ sub: '' }),
    'bad signature': fbToken(ADMIN_CLAIMS, other.privateKey),
    'unknown kid': fbToken(ADMIN_CLAIMS, privateKey, 'other-kid'),
    'garbage': 'a.b.c',
    'alg none': b64u({ alg: 'none', kid: 'test-kid' }) + '.' + b64u({ ...ADMIN_CLAIMS, aud: PROJECT, iss: 'https://securetoken.google.com/' + PROJECT }) + '.',
  };
  const good = fbToken({ sub: 'uid-x' }).split('.');
  cases['tampered payload'] = good[0] + '.' + b64u({ ...JSON.parse(Buffer.from(good[1], 'base64url')), ...ADMIN_CLAIMS }) + '.' + good[2];
  for (const [name, tok] of Object.entries(cases)) {
    const r = await tryTok(env, tok);
    assert.equal(r.status, 401, name + ' → ' + r.text);
  }
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='admin' AND method='google'`).get().n, 0);
  assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='login.firebase.fail'`).get().n >= 12);
});

test('Firebase: only Google sign-in with verified bagbulshops@gmail.com is admin; non-admin emails trying admin get a customer account', async () => {
  const { env, admin, DB } = await fbEnv();
  await admin.post('/admin/api/security', FBCFG);
  let mob = 9100000100;
  const asCust = async (claims) => {
    const c = new Client(env, '10.30.' + Math.floor(Math.random() * 200) + '.1'); const tok = fbToken(claims);
    const r1 = await c.post('/api/auth/firebase', { idToken: tok });
    assert.equal(r1.json.step, 'profile', JSON.stringify(claims)); assert.equal(r1.json.admin, undefined); assert.equal((await c.get('/admin')).status, 404);
    const r = await c.post('/api/auth/firebase', { idToken: tok, profile: { name: 'Some One', mobile: String(mob++), dob: '1995-03-03' } });
    return { c, r };
  };
  // non-admin Google email
  let { c, r } = await asCust({ sub: 'uid-friend', email: 'friend@gmail.com', name: 'Friend' });
  assert.equal(r.status, 200); assert.equal(r.json.admin, false); assert.equal((await c.get('/admin')).status, 404); assert.equal((await c.get('/admin/api/me')).status, 404);
  // look-alike emails, unverified admin email, admin email via another provider: all customers, never admin
  for (const claims of [{ sub: 'u2', email: 'bagbulshops@gmail.com.evil.com' }, { sub: 'u3', email: 'bagbulshops@gmail.co' }, { sub: 'u4', email: 'bagbulshops@gmail.com', email_verified: false },
    { sub: 'u5', email: 'bagbulshops@gmail.com', firebase: { sign_in_provider: 'password' } }, { sub: 'u6', email: 'bagbulshops@gmail.com', firebase: { sign_in_provider: 'custom' } }]) {
    ({ c, r } = await asCust(claims));
    assert.equal(r.status, 200, JSON.stringify(claims)); assert.equal(r.json.admin, false, JSON.stringify(claims)); assert.equal((await c.get('/admin')).status, 404);
  }
  assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='login.admin.google.refused'`).get().n >= 3);
  // the real admin
  const g = new Client(env, '10.31.0.1'); const ga = await g.post('/api/auth/firebase', { idToken: fbToken({ ...ADMIN_CLAIMS, email: 'BagbulShops@gmail.com' }) });
  assert.equal(ga.status, 200); assert.equal(ga.json.admin, true); assert.equal((await g.get('/admin')).status, 200); assert.match((await g.get('/admin')).text, /admin\.js/);
  // "Disable admin password login": a password session cannot flip it, a Firebase-Google admin session can
  assert.equal((await admin.post('/admin/api/security', { admin_password_login_disabled: true })).status, 403);
  assert.equal((await g.post('/admin/api/security', { admin_password_login_disabled: true })).status, 200);
  assert.equal((await admin.get('/admin/api/me')).status, 404);
  assert.equal((await new Client(env, '10.32.0.1').post('/api/staff/login', { password: ADMIN_PW })).status, 403);
  assert.equal((await g.post('/admin/api/security', { firebase_project_id: '' })).status, 400); // cannot remove Firebase while it is the only admin door
  assert.equal((await g.get('/admin/api/me')).status, 200);
  // customer password login can be turned off once Firebase is set
  assert.equal((await g.post('/admin/api/security', { customer_password_login: false })).status, 200);
  assert.equal((await new Client(env).post('/api/auth/login', { mobile: '9000000001', password: 'x' })).status, 403);
});

test('Firebase phone OTP: customer keyed by uid; an existing customer with the same mobile is linked, not duplicated', async () => {
  const { env, admin, DB } = await fbEnv();
  await admin.post('/admin/api/security', FBCFG);
  const old = await signup(env, '9000000444', 'Old Password User');
  await submit(old);
  const c = new Client(env, '10.40.0.1');
  const r = await c.post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-phone-1', email: undefined, email_verified: undefined, phone_number: '+919000000444', firebase: { sign_in_provider: 'phone' } }) });
  assert.equal(r.status, 200); assert.equal(r.json.admin, false);
  const me = (await c.get('/api/me')).json; assert.equal(me.me.name, 'Old Password User'); assert.equal(me.recent.length, 1);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, 1);
  assert.equal(DB.raw.prepare(`SELECT firebase_uid FROM customers`).get().firebase_uid, 'uid-phone-1');
  // same uid again -> same customer; another uid with the same phone -> refused (already linked)
  assert.equal((await new Client(env, '10.40.0.2').post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-phone-1', email: undefined, phone_number: '+919000000444', firebase: { sign_in_provider: 'phone' } }) })).status, 200);
  assert.equal((await new Client(env, '10.40.0.3').post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-phone-2', email: undefined, phone_number: '+919000000444', firebase: { sign_in_provider: 'phone' } }) })).status, 409);
  // new phone user -> new customer with that mobile
  const n = new Client(env, '10.40.0.4'); await n.post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-phone-3', email: undefined, phone_number: '+919000000555', firebase: { sign_in_provider: 'phone' } }) });
  assert.equal((await n.get('/api/me')).json.me.mobile, '9000000555');
});

test('audit log: every admin action recorded with who/what/before/after/ip; append-only', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env, ADMIN_PW, '10.77.1.2');
  await admin.post('/admin/api/settings', { announcement: 'Diwali offer!' });
  const row = DB.raw.prepare(`SELECT * FROM audit WHERE action='settings.update'`).get();
  assert.match(row.actor, /admin/); assert.equal(row.ip, '10.77.1.2'); assert.match(row.after, /Diwali/); assert.ok(row.at);
  assert.throws(() => DB.raw.exec(`DELETE FROM audit`), /append-only/);
  assert.throws(() => DB.raw.exec(`UPDATE audit SET actor='x'`), /append-only/);
  const reset = await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' }); assert.equal(reset.status, 200);
  assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM audit`).get().n > 1);
  assert.equal((await admin.post('/admin/api/audit/1/delete', {})).status, 404);
});

test('backup: CSV has BOM, full backup records the time, restore round-trips and is all-or-nothing', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env);
  const c = await signup(env, '9000000222', 'রহিম Backup');
  await submit(c);
  let me = (await admin.get('/admin/api/me')).json; assert.equal(me.backup.due, true);
  const csv = await admin.get('/admin/api/backup/csv/customers'); assert.equal(csv.text.charCodeAt(0), 0xfeff); assert.match(csv.text, /রহিম/);
  assert.match(csv.headers.get('content-disposition'), /attachment/);
  const full = await admin.get('/admin/api/backup/full'); const bk = JSON.parse(full.text);
  assert.equal(bk.format, 3); assert.equal(bk.tables.customers.length, 1); assert.ok(!JSON.stringify(bk).includes('pass_hash":"' + DB.raw.prepare('SELECT pass_hash FROM admins').get().pass_hash));
  assert.equal((await admin.get('/admin/api/me')).json.backup.due, false);
  await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' });
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, 0);
  assert.equal((await admin.post('/admin/api/restore', { confirm: 'restore', backup: bk })).status, 400);
  const bad = JSON.parse(JSON.stringify(bk)); bad.tables.customers[0].balance = -500;
  assert.equal((await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: bad })).status, 400);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, 0);
  assert.equal((await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: bk })).status, 200);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM requests`).get().n, 1);
  const again = new Client(env); assert.equal((await again.post('/api/auth/login', { mobile: '9000000222', password: 'cust-pass-123' })).status, 200);
});

test('plans: none by default; only admin-added plans show; operator suggestion is a guess with memory', async () => {
  const { env } = await freshEnv();
  const c = await signup(env, '9000000333');
  assert.equal((await c.get('/api/plans?operator=JIO&circle=West%20Bengal')).json.plans.length, 0);
  assert.equal((await c.get('/api/plans?operator=AIRTEL&circle=Kolkata')).json.plans.length, 0);
  const admin = await adminLogin(env);
  await admin.post('/admin/api/plans', { operator_code: 'AIRTEL', circle: 'Kolkata', category: 'data', price: '99', data: '6 GB' });
  assert.equal((await c.get('/api/plans?operator=AIRTEL&circle=Kolkata')).json.plans.length, 1);
  assert.equal((await c.get('/api/plans?operator=AIRTEL&circle=West%20Bengal')).json.plans.length, 0);
  const s = await c.get('/api/detect?number=7001234567'); assert.equal(s.json.source, 'series'); assert.equal(s.json.operator, 'JIO'); assert.equal(s.json.circle, 'West Bengal');
  await submit(c, { account: '7001234567', operator: 'AIRTEL', circle: 'Kolkata' });
  const s2 = await c.get('/api/detect?number=7001234567'); assert.equal(s2.json.source, 'last'); assert.equal(s2.json.operator, 'AIRTEL');
});

test('migration from the live v2 store keeps the admin row, hash, operators and settings', async () => {
  const { env, DB } = await freshEnv({ v2: true });
  const before = DB.raw.prepare(`SELECT * FROM admins`).get();
  const c = new Client(env);
  const cfg = (await c.get('/api/config')).json.config;
  assert.equal(cfg.payment.upi_id, '9734984453@apl'); assert.equal(cfg.support_phone, '9734984453'); assert.equal(cfg.support_whatsapp, '9734984453');
  assert.ok(!JSON.stringify(cfg).includes('SECRET-SHOULD-NEVER-LEAK'));
  const after = DB.raw.prepare(`SELECT * FROM admins`).get(); assert.equal(after.pass_hash, before.pass_hash); assert.equal(after.salt, before.salt);
  assert.equal(DB.raw.prepare(`SELECT commission FROM operators WHERE code='JIO'`).get().commission, 0.5);
  assert.ok(DB.raw.prepare(`SELECT code FROM operators WHERE code='MSEDCL'`).get());
  const tables = DB.raw.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name);
  assert.ok(!tables.includes('users') && !tables.includes('sessions') && !tables.includes('ledger') && !tables.includes('transactions'));
  assert.equal((await adminLogin(env)).jar['__Host-bpa'].length, 64); // his existing hash format still logs in
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM plans`).get().n, 0);
  const full = await (await adminLogin(env)).get('/admin/api/backup/full'); assert.ok(!full.text.includes('SECRET-SHOULD-NEVER-LEAK'));
});

test('migration never drops a legacy table that still has rows', async () => {
  const { env, DB } = await freshEnv({ v2: true });
  DB.raw.exec(`INSERT INTO users (name,mobile,pass_hash,salt,balance,created_at) VALUES ('Old','9999999999','x','y',5,'2026')`);
  DB.raw.exec(`INSERT INTO ledger (kind,amount,note,entry_date,created_at) VALUES ('expense', 12.5, 'rent', '2026-10-01', '2026')`);
  await new Client(env).get('/api/config');
  const tables = DB.raw.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name);
  assert.ok(tables.includes('users')); assert.ok(tables.includes('ledger'));
  assert.equal(DB.raw.prepare(`SELECT amount FROM cashbook`).get().amount, 1250);
});

// ---------------- steer of 24 Oct: sign-up fields, profile, Google account linking, DOB/email in admin + exports
test('signup: name, mobile, DOB required; email optional but validated; password 10+ (v24); DOB/email stored', async () => {
  const { env, DB } = await freshEnv();
  const su = (body, ip) => new Client(env, ip || '10.60.' + Math.floor(Math.random() * 200) + '.' + Math.floor(Math.random() * 200)).post('/api/auth/signup', body);
  const base = { name: 'Rahim Sk', mobile: '9000001001', dob: '1990-05-17', password: 'rahim-sk-pass' };
  const y = new Date().getFullYear();
  for (const [why, body] of [['no dob', { ...base, dob: '' }], ['future dob', { ...base, dob: (y + 1) + '-01-01' }], ['too young', { ...base, dob: (y - 5) + '-01-01' }],
    ['too old', { ...base, dob: '1900-01-01' }], ['not a date', { ...base, dob: '2001-02-30' }], ['bad format', { ...base, dob: '17/05/1990' }],
    ['bad email', { ...base, email: 'rahim@' }], ['bad email 2', { ...base, email: 'ra him@gmail.com' }], ['short pw', { ...base, password: '12345' }], ['9 chars', { ...base, password: 'abcdefgh9' }], ['common', { ...base, password: 'password123' }],
    ['no name', { ...base, name: '' }], ['bad mobile', { ...base, mobile: '12345' }]]) {
    assert.equal((await su(body)).status, 400, why);
  }
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, 0);
  const ok = await su({ ...base, email: ' Rahim.Sk@Gmail.com ' });
  assert.equal(ok.status, 200);
  const row = DB.raw.prepare(`SELECT * FROM customers WHERE mobile='9000001001'`).get();
  assert.equal(row.dob, '1990-05-17'); assert.equal(row.email, 'rahim.sk@gmail.com');
  assert.equal((await su({ ...base, name: 'Other' })).status, 409); // mobile is unique
  const noEmail = await su({ ...base, mobile: '9000001002' }); assert.equal(noEmail.status, 200);
  assert.equal(DB.raw.prepare(`SELECT email FROM customers WHERE mobile='9000001002'`).get().email, null);
  // login with the password, lockout still on
  const c = new Client(env, '10.61.0.1'); assert.equal((await c.post('/api/auth/login', { mobile: '9000001001', password: 'rahim-sk-pass' })).status, 200);
  const me = (await c.get('/api/me')).json.me; assert.equal(me.dob, '1990-05-17'); assert.equal(me.email, 'rahim.sk@gmail.com'); assert.equal(me.needs_profile, false);
  const bad = new Client(env, '10.61.0.2'); let last;
  for (let k = 0; k < 6; k++) last = await bad.post('/api/auth/login', { mobile: '9000001002', password: 'wrong-pass' });
  assert.equal(last.status, 429);
});

test('profile: name, DOB and email editable; mobile cannot be changed', async () => {
  const { env, DB } = await freshEnv();
  const c = await signup(env, '9000002001', 'Karim');
  assert.equal((await c.post('/api/profile', { name: 'Karim Ali', dob: '1988-12-01', email: 'karim@yahoo.in' })).status, 200);
  let row = DB.raw.prepare(`SELECT * FROM customers WHERE mobile='9000002001'`).get();
  assert.equal(row.name, 'Karim Ali'); assert.equal(row.dob, '1988-12-01'); assert.equal(row.email, 'karim@yahoo.in');
  assert.equal((await c.post('/api/profile', { name: 'Karim Ali', dob: '1988-12-01', email: '' })).status, 200);
  assert.equal(DB.raw.prepare(`SELECT email FROM customers WHERE mobile='9000002001'`).get().email, null);
  assert.equal((await c.post('/api/profile', { name: 'Karim Ali', dob: '1988-12-01', mobile: '9000002999' })).status, 400);
  assert.equal((await c.post('/api/profile', { name: 'Karim Ali', dob: '2030-01-01' })).status, 400);
  assert.equal((await c.post('/api/profile', { name: 'Karim Ali', dob: '1988-12-01', email: 'nope' })).status, 400);
  assert.equal(DB.raw.prepare(`SELECT mobile FROM customers WHERE name='Karim Ali'`).get().mobile, '9000002001');
});

test('Google linking: email match needs that account\'s password; new Google users give mobile, name, DOB; no duplicates', async () => {
  const { env, admin, DB } = await fbEnv();
  const BP = 'bagbul-shops', ISS = 'https://securetoken.google.com/bagbul-shops';
  const gt = (claims) => fbToken({ aud: BP, iss: ISS, ...claims });
  // an existing mobile + password customer who gave an email at sign-up
  assert.equal((await new Client(env, '10.70.0.1').post('/api/auth/signup', { name: 'Salma', mobile: '9000003001', dob: '1993-07-07', email: 'salma@gmail.com', password: 'salma-pass-123' })).status, 200);
  const sid = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9000003001'`).get().id;
  // Google with the same (verified) email -> asked to link, no session yet
  const c = new Client(env, '10.70.0.2'); const tok = gt({ sub: 'g-salma', email: 'Salma@gmail.com', name: 'Salma G' });
  let r = await c.post('/api/auth/firebase', { idToken: tok });
  assert.equal(r.json.step, 'link'); assert.equal(r.json.mobile_hint, '••••••3001'); assert.equal((await c.get('/api/me')).status, 401);
  assert.equal((await c.post('/api/auth/firebase', { idToken: tok, link: { password: 'wrong-one' } })).status, 401);
  assert.equal(DB.raw.prepare(`SELECT firebase_uid FROM customers WHERE id=?`).get(sid).firebase_uid, null);
  r = await c.post('/api/auth/firebase', { idToken: tok, link: { password: 'salma-pass-123' } });
  assert.equal(r.status, 200); assert.equal(r.json.how, 'linked');
  assert.equal((await c.get('/api/me')).json.me.id, sid);
  assert.equal(DB.raw.prepare(`SELECT firebase_uid FROM customers WHERE id=?`).get(sid).firebase_uid, 'g-salma');
  // next Google login goes straight in; password login still works too
  const c2 = new Client(env, '10.70.0.3'); r = await c2.post('/api/auth/firebase', { idToken: gt({ sub: 'g-salma', email: 'salma@gmail.com' }) });
  assert.equal(r.status, 200); assert.equal(r.json.how, 'existing'); assert.equal((await c2.get('/api/me')).json.me.id, sid);
  assert.equal((await new Client(env, '10.70.0.4').post('/api/auth/login', { mobile: '9000003001', password: 'salma-pass-123' })).status, 200);
  // an UNVERIFIED email never offers or does a link
  assert.equal((await new Client(env, '10.70.0.5').post('/api/auth/signup', { name: 'Nadia', mobile: '9000003002', dob: '1991-01-01', email: 'nadia@gmail.com', password: 'nadia-pass-123' })).status, 200);
  r = await new Client(env, '10.70.0.6').post('/api/auth/firebase', { idToken: gt({ sub: 'g-fake', email: 'nadia@gmail.com', email_verified: false }) });
  assert.equal(r.json.step, 'profile');
  r = await new Client(env, '10.70.0.6').post('/api/auth/firebase', { idToken: gt({ sub: 'g-fake', email: 'nadia@gmail.com', email_verified: false }), link: { password: 'x' } });
  assert.equal(r.status, 404);
  // "not my account" -> profile step
  r = await new Client(env, '10.70.0.7').post('/api/auth/firebase', { idToken: gt({ sub: 'g-nadia2', email: 'nadia@gmail.com' }), skip_link: true });
  assert.equal(r.json.step, 'profile');
  // brand-new Google user: profile step, DOB and mobile required, then created
  const n = new Client(env, '10.70.0.8'); const nt = gt({ sub: 'g-new', email: 'newbie@gmail.com', name: 'New Bie' });
  r = await n.post('/api/auth/firebase', { idToken: nt }); assert.equal(r.json.step, 'profile'); assert.equal(r.json.name, 'New Bie'); assert.equal(r.json.email, 'newbie@gmail.com');
  assert.equal((await n.post('/api/auth/firebase', { idToken: nt, profile: { name: 'New Bie', mobile: '9000003003' } })).status, 400);
  assert.equal((await n.post('/api/auth/firebase', { idToken: nt, profile: { name: 'New Bie', mobile: '123', dob: '2000-01-01' } })).status, 400);
  // a mobile that already has a password account -> must prove it with that password
  r = await n.post('/api/auth/firebase', { idToken: nt, profile: { name: 'New Bie', mobile: '9000003002', dob: '2000-01-01' } });
  assert.equal(r.status, 409); assert.equal(r.json.step, 'link_mobile'); assert.equal(r.json.mobile_hint, '••••••3002');
  assert.equal((await n.post('/api/auth/firebase', { idToken: nt, link: { mobile: '9000003002', password: 'bad-guess' } })).status, 401);
  // a mobile already linked to Google cannot be taken
  assert.equal((await n.post('/api/auth/firebase', { idToken: nt, profile: { name: 'New Bie', mobile: '9000003001', dob: '2000-01-01' } })).status, 409);
  r = await n.post('/api/auth/firebase', { idToken: nt, profile: { name: 'New Bie', mobile: '9000003003', dob: '2000-01-01' } });
  assert.equal(r.status, 200); assert.equal(r.json.how, 'new'); assert.equal(r.json.needs_profile, false);
  const nr = DB.raw.prepare(`SELECT * FROM customers WHERE firebase_uid='g-new'`).get();
  assert.equal(nr.mobile, '9000003003'); assert.equal(nr.dob, '2000-01-01'); assert.equal(nr.email, 'newbie@gmail.com'); assert.equal(nr.pass_hash, null);
  // link by mobile + right password
  const m = new Client(env, '10.70.0.9'); const mt = gt({ sub: 'g-nadia', email: 'nadia.other@gmail.com' });
  r = await m.post('/api/auth/firebase', { idToken: mt, link: { mobile: '9000003002', password: 'nadia-pass-123' } });
  assert.equal(r.status, 200); assert.equal(DB.raw.prepare(`SELECT firebase_uid FROM customers WHERE mobile='9000003002'`).get().firebase_uid, 'g-nadia');
  assert.equal(DB.raw.prepare(`SELECT email FROM customers WHERE mobile='9000003002'`).get().email, 'nadia@gmail.com'); // existing email kept
  // a second Google account cannot take an already-linked customer
  assert.equal((await new Client(env, '10.70.0.10').post('/api/auth/firebase', { idToken: gt({ sub: 'g-other', email: 'x@gmail.com' }), link: { mobile: '9000003002', password: 'nadia-pass-123' } })).status, 409);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, 3);
  assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='customer.link.firebase'`).get().n >= 2);
  // admin sees DOB/email; CSV and full backup carry them
  const list = (await admin.get('/admin/api/customers')).json.customers; const s = list.find((x) => x.mobile === '9000003001');
  assert.equal(s.dob, '1993-07-07'); assert.equal(s.email, 'salma@gmail.com'); assert.equal(s.firebase, 1);
  assert.equal((await admin.get('/admin/api/customers/' + s.id)).json.customer.dob, '1993-07-07');
  const csv = (await admin.get('/admin/api/backup/csv/customers')).text;
  assert.ok(csv.startsWith('\uFEFF')); assert.match(csv.split('\r\n')[0], /Date of birth/); assert.match(csv, /1993-07-07/); assert.match(csv, /salma@gmail\.com/);
  const full = JSON.parse((await admin.get('/admin/api/backup/full')).text);
  assert.equal(full.tables.customers.find((x) => x.mobile === '9000003001').dob, '1993-07-07');
});

test('migration v3 -> v4 adds a nullable DOB column without touching rows; old customers are asked to complete their profile', async () => {
  const { env, DB } = await freshEnv();
  const c = await signup(env, '9000004001', 'Old Customer');
  // turn this store back into a v3 store (no dob column), as the live one is today
  DB.raw.exec(`ALTER TABLE customers DROP COLUMN dob`); DB.raw.exec(`UPDATE meta SET v='3' WHERE k='schema'`);
  const before = DB.raw.prepare(`SELECT * FROM customers`).all().map((x) => ({ ...x }));
  mod._internals.resetForTests();
  const me = (await c.get('/api/me')).json.me;
  const cols = DB.raw.prepare(`PRAGMA table_info(customers)`).all();
  const dobCol = cols.find((x) => x.name === 'dob'); assert.ok(dobCol); assert.equal(dobCol.notnull, 0);
  assert.equal(DB.raw.prepare(`SELECT v FROM meta WHERE k='schema'`).get().v, '4');
  const after = DB.raw.prepare(`SELECT * FROM customers`).all().map(({ dob, ...rest }) => rest);
  assert.deepEqual(after, before);
  assert.equal(me.dob, ''); assert.equal(me.needs_profile, true);
  // a request is refused until the profile is complete, then works
  assert.equal((await c.post('/api/requests', { service: 'mobile', operator: 'JIO', account: '9000004001', amount: 100 })).status, 409);
  assert.equal((await c.post('/api/profile', { name: 'Old Customer', dob: '1980-02-02' })).status, 200);
  assert.equal((await c.get('/api/me')).json.me.needs_profile, false);
});

test('admin can delete only an unused customer (test/duplicate sign-ups); audit-logged; customers cannot', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env);
  const a = await signup(env, '9000006001', 'Unused'); const b = await signup(env, '9000006002', 'Used');
  const ida = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9000006001'`).get().id, idb = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9000006002'`).get().id;
  assert.equal((await b.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '299', utr: nextUtr() })).status, 200);
  assert.equal((await a.post(`/admin/api/customers/${ida}/delete`, {})).status, 404); // a customer session cannot
  assert.equal((await admin.post(`/admin/api/customers/${idb}/delete`, {})).status, 409);
  assert.equal((await admin.post(`/admin/api/customers/${ida}/delete`, {})).status, 200);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers WHERE id=?`).get(ida).n, 0);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers WHERE id=?`).get(idb).n, 1);
  assert.equal((await a.get('/api/me')).status, 401); // its session is gone
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='customer.delete'`).get().n, 1);
});
