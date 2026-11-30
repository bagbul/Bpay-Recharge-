// v24 (26 Oct 2026): pre-launch hardening asked by the owner. 1) a typed mobile number is not proof of identity,
// 2) customer lockout per number+IP / per IP / per number (15 min doubling to 2 h; owner/staff stays 24 h max), 3) customer passwords
// 10+ and not common + "Allow customer password login" switch, 4) owner/manager/staff sessions 8 h max / 1 h idle (see v10/v8 tests),
// 5) staff/manager refused on owner screens, 6) shareable backup without password hashes, legal pages, "Delete my account / data".
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod, pbkdf2Hex } from './helpers.mjs';

const W = mod._internals;
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-24', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-24', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
function r2() { const m = new Map(); return { m, async put(k, body) { m.set(k, Buffer.from(typeof body === 'string' ? body : new Uint8Array(body))); }, async get(k) { const b = m.get(k); return b ? { size: b.length, body: b, text: async () => b.toString() } : null; },
  async list({ prefix = '' } = {}) { return { truncated: false, objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: m.get(key).length, uploaded: new Date(), customMetadata: {} })) }; }, async delete(keys) { for (const k of [].concat(keys)) m.delete(k); } }; }
const q = (DB, sql, ...a) => DB.raw.prepare(sql).all(...a);
const one = (DB, sql, ...a) => DB.raw.prepare(sql).get(...a);
const reqBody = (o = {}) => ({ service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876523001', amount: '100', utr: nextUtr(), ...o });
const HOUR = 3600e3;
const SECRETS = { gemini: 'AIzaSyTEST-gemini-SECRETVALUE-0000ABCD', bharatpe: 'BPTOKEN-SECRET-abcdef1234567890' };

async function world() {
  const { env, DB } = await freshEnv(); env.BACKUPS = r2(); W.resetSnapshotMemo();
  W.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  W.setAiFetch(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
  W.setBpFetch(async () => new Response('{}', { status: 500 }));
  const admin = await adminLogin(env);
  assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  assert.equal((await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 2, cust_type: 'pct' })).status, 200);
  assert.equal((await admin.post('/admin/api/settings', { allow_wallet_use: true })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'staff.v24@gmail.com', role: 'staff', name: 'Staff 24' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mgr.v24@gmail.com', role: 'manager', name: 'Mgr 24' })).status, 200);
  const staff = new Client(env, '10.24.0.1'); assert.equal((await staff.post('/api/auth/firebase', { idToken: tok({ email: 'staff.v24@gmail.com' }) })).status, 200);
  const mgr = new Client(env, '10.24.0.2'); assert.equal((await mgr.post('/api/auth/firebase', { idToken: tok({ email: 'mgr.v24@gmail.com' }) })).status, 200);
  return { env, DB, admin, staff, mgr };
}
const cid = (DB, mobile) => one(DB, `SELECT id FROM customers WHERE mobile=?`, mobile).id;

// ---------------------------------------------------------------- 1) mobile number is not proof of identity
test('v24 #1: a password sign-up with an existing customer\'s mobile is refused and gets nothing of that account', async () => {
  const { env, DB } = await world();
  const A = await signup(env, '6000000101', 'TEST A');
  assert.equal((await A.post('/api/requests', reqBody())).status, 200);
  const before = JSON.stringify(q(DB, `SELECT * FROM customers ORDER BY id`));
  const intruder = new Client(env, '10.24.1.9');
  const r = await intruder.post('/api/auth/signup', { name: 'Intruder', mobile: '6000000101', dob: '1990-01-01', password: 'intruder-pass-77' });
  assert.equal(r.status, 409); assert.equal(r.json.ok, false);
  assert.equal(r.headers.getSetCookie().length, 0, 'no session cookie');
  assert.ok(!/TEST A|9876523001|R[A-Z0-9]{8,}/.test(r.text), 'nothing about the other account in the answer');
  assert.equal(JSON.stringify(q(DB, `SELECT * FROM customers ORDER BY id`)), before, 'nothing created, merged or changed');
  for (const p of ['/api/me', '/api/requests', '/api/wallet', '/api/tickets', '/api/my-numbers']) assert.equal((await intruder.get(p)).status, 401, p);
  // the password login for that number with the intruder's password fails too
  assert.equal((await intruder.post('/api/auth/login', { mobile: '6000000101', password: 'intruder-pass-77' })).status, 401);
  assert.ok(one(DB, `SELECT 1 x FROM audit WHERE action='customer.signup.refused'`));
  // a typed number is "not verified"; Google with the same number in its profile is offered a password link, never a session
  assert.equal(one(DB, `SELECT mobile_verified v FROM customers WHERE mobile='6000000101'`).v, 0);
  const g = new Client(env, '10.24.1.10');
  const gr = await g.post('/api/auth/firebase', { idToken: tok({ sub: 'g-intr', email: 'intr@gmail.com' }), profile: { name: 'Intr G', mobile: '6000000101', dob: '1991-01-01' } });
  assert.equal(gr.status, 409); assert.equal(gr.json.step, 'link_mobile'); assert.equal(gr.headers.getSetCookie().length, 0);
  assert.equal((await g.get('/api/me')).status, 401);
  assert.equal(one(DB, `SELECT firebase_uid f FROM customers WHERE mobile='6000000101'`).f, null);
  // the Google user who proves a phone by OTP gets mobile_verified=1 on a new account
  const ph = new Client(env, '10.24.1.11');
  assert.equal((await ph.post('/api/auth/firebase', { idToken: tok({ sub: 'p-1', email: undefined, email_verified: false, phone_number: '+916000000102', firebase: { sign_in_provider: 'phone', identities: {} } }) })).status, 200);
  assert.equal(one(DB, `SELECT mobile_verified v FROM customers WHERE mobile='6000000102'`).v, 1);
});

// ---------------------------------------------------------------- 2) lockouts
test('v24 #2: customer lock counts number+IP, IP and number; 15 min doubling to 2 h max; the real customer and Google sign-in still work', async () => {
  const { env, DB } = await world();
  await signup(env, '6000000201', 'TEST L');
  // the customer links Google so we can prove Google is never locked
  const gl = new Client(env, '10.24.2.50');
  assert.equal((await gl.post('/api/auth/firebase', { idToken: tok({ sub: 'g-lock', email: 'lock@gmail.com' }), link: { mobile: '6000000201', password: 'cust-pass-123' } })).status, 200);
  const att = new Client(env, '10.24.2.1');
  for (let i = 0; i < 4; i++) assert.equal((await att.post('/api/auth/login', { mobile: '6000000201', password: 'wrong-pass-' + i })).status, 401);
  const lk = await att.post('/api/auth/login', { mobile: '6000000201', password: 'wrong-pass-x' });
  assert.equal(lk.status, 429); assert.match(lk.json.error, /15 min/); assert.match(lk.json.error, /sign in with Google/); assert.equal(lk.json.google, true);
  // the attacker's IP is locked for that number even with the right password; the real customer elsewhere is not
  assert.equal((await att.post('/api/auth/login', { mobile: '6000000201', password: 'cust-pass-123' })).status, 429);
  assert.equal((await new Client(env, '10.24.2.2').post('/api/auth/login', { mobile: '6000000201', password: 'cust-pass-123' })).status, 200);
  // Google sign-in for that customer works while the password lock is on
  const g2 = new Client(env, '10.24.2.1'); const gr = await g2.post('/api/auth/firebase', { idToken: tok({ sub: 'g-lock', email: 'lock@gmail.com' }) });
  assert.equal(gr.status, 200); assert.equal(gr.json.how, 'existing'); assert.equal((await g2.get('/api/me')).json.me.mobile, '6000000201');
  // doubling, capped at 2 hours: force repeated locks on the number+IP key
  let mins = [];
  for (let k = 0; k < 6; k++) {
    DB.raw.prepare(`UPDATE guard SET locked_until=0 WHERE k LIKE 'c:%'`).run();
    let last; for (let i = 0; i < 5; i++) last = await att.post('/api/auth/login', { mobile: '6000000201', password: 'wrong-again' });
    assert.equal(last.status, 429); mins.push(last.json.locked_minutes);
  }
  assert.deepEqual(mins, [30, 60, 120, 120, 120, 120]);
  const maxLock = one(DB, `SELECT MAX(locked_until) m FROM guard WHERE k LIKE 'c:%'`).m;
  assert.ok(maxLock <= Date.now() + 2 * HOUR + 5e3, 'never more than 2 hours');
  // many IPs (a distributed attack): 30 wrong tries in total lock that number's password login, for at most 2 h
  const { env: e2, DB: D2 } = await world(); await signup(e2, '6000000202', 'TEST L2');
  let r;
  for (let i = 0; i < 30; i++) r = await new Client(e2, '10.25.' + i + '.1').post('/api/auth/login', { mobile: '6000000202', password: 'nope-nope-' + i });
  assert.equal(r.status, 429);
  assert.equal((await new Client(e2, '10.26.0.1').post('/api/auth/login', { mobile: '6000000202', password: 'cust-pass-123' })).status, 429);
  assert.ok(one(D2, `SELECT locked_until l FROM guard WHERE k='c:a:6000000202'`).l <= Date.now() + 15 * 60e3 + 5e3);
  // one IP trying many numbers: 20 wrong tries lock that IP
  const scan = new Client(e2, '10.27.0.1'); let s;
  for (let i = 0; i < 20; i++) s = await scan.post('/api/auth/login', { mobile: '60000003' + String(i).padStart(2, '0'), password: 'nope-nope-x' });
  assert.equal(s.status, 429);
});

test('v24 #2: owner password lock stays stricter (escalates to 24 h); with password login turned off only Google opens the admin', async () => {
  const { env, DB, admin } = await world();
  const x = new Client(env, '10.24.3.1'); const mins = [];
  for (let k = 0; k < 9; k++) {
    DB.raw.prepare(`UPDATE guard SET locked_until=0 WHERE k LIKE 'a:%'`).run();
    let last; for (let i = 0; i < 5; i++) last = await x.post('/api/staff/login', { password: 'wrong-admin-pass' });
    mins.push(Number(/(\d+) min/.exec(last.json.error)[1]));
  }
  assert.deepEqual(mins, [15, 30, 60, 120, 240, 480, 960, 1440, 1440]);
  // turn password login off (only from a Google owner session)
  const g = new Client(env, '10.24.3.2'); assert.equal((await g.post('/api/auth/firebase', { idToken: tok({ email: 'bagbulshops@gmail.com' }) })).json.admin, true);
  assert.equal((await g.post('/admin/api/security', { admin_password_login_disabled: true })).status, 200);
  DB.raw.prepare(`DELETE FROM guard`).run();
  assert.equal((await new Client(env, '10.24.3.3').post('/api/staff/login', { password: 'correct horse battery staple 42' })).status, 403);
  assert.equal((await admin.get('/admin/api/me')).status, 404, 'old password session ended');
  assert.equal((await g.get('/admin/api/me')).status, 200);
});

// ---------------------------------------------------------------- 3) passwords + switch
test('v24 #3: new customer passwords need 10+ characters, not common, not the mobile; older short passwords still log in (asked to change)', async () => {
  const { env, DB } = await world();
  const su = (pw, mobile) => new Client(env, '10.24.4.' + Math.floor(Math.random() * 200)).post('/api/auth/signup', { name: 'Pw Test', mobile, dob: '1990-01-01', password: pw });
  for (const pw of ['short', 'abcdefgh9', '1234567890', 'password123', 'Password@123', 'qwertyuiop', 'iloveyou123', 'aaaaaaaaaaaa', '6000000401xy', 'ababababab']) {
    const r = await su(pw, '6000000401'); assert.equal(r.status, 400, pw);
  }
  assert.equal(q(DB, `SELECT * FROM customers`).length, 0);
  assert.equal((await su('mango river bicycle', '6000000401')).status, 200);
  // an existing customer whose password is 6 characters (made before v24) still logs in, and is told to change it
  const salt = crypto.randomBytes(16).toString('hex');
  DB.raw.prepare(`INSERT INTO customers (name,mobile,dob,pass_hash,salt,pw_iter,created_at) VALUES ('Old Short','6000000402','1990-01-01',?,?,100000,?)`).run(await pbkdf2Hex('abc123', salt, 100000), salt, new Date().toISOString());
  const old = new Client(env, '10.24.4.250'); const lr = await old.post('/api/auth/login', { mobile: '6000000402', password: 'abc123' });
  assert.equal(lr.status, 200); assert.equal(lr.json.password_upgrade, true);
  assert.equal((await old.post('/api/password', { current: 'abc123', next: 'abc1234' })).status, 400);
  assert.equal((await old.post('/api/password', { current: 'abc123', next: 'password1234' })).status, 400);
  assert.equal((await old.post('/api/password', { current: 'abc123', next: 'green tiger 2026' })).status, 200);
  assert.equal((await new Client(env, '10.24.4.251').post('/api/auth/login', { mobile: '6000000402', password: 'green tiger 2026' })).json.password_upgrade, false);
});

test('v24 #3: "Allow customer password login" OFF = no password sign-up or login, password sessions end; Google still works; staff cannot change it', async () => {
  const { env, admin, staff, mgr } = await world();
  const pwc = await signup(env, '6000000501', 'TEST PW');
  const g = new Client(env, '10.24.5.2'); assert.equal((await g.post('/api/auth/firebase', { idToken: tok({ sub: 'g-sw', email: 'sw@gmail.com' }), profile: { name: 'TEST G', mobile: '6000000502', dob: '1990-01-01' } })).status, 200);
  for (const c of [staff, mgr]) assert.equal((await c.post('/admin/api/security', { customer_password_login: false })).status, 403);
  assert.equal((await admin.post('/admin/api/security', { customer_password_login: false })).status, 200);
  assert.equal((await pwc.get('/api/me')).status, 401, 'password session ended');
  assert.equal((await new Client(env, '10.24.5.3').post('/api/auth/login', { mobile: '6000000501', password: 'cust-pass-123' })).status, 403);
  assert.equal((await new Client(env, '10.24.5.4').post('/api/auth/signup', { name: 'New', mobile: '6000000503', dob: '1990-01-01', password: 'mango river bicycle' })).status, 403);
  assert.equal((await g.get('/api/me')).status, 200, 'Google session untouched');
  assert.equal((await new Client(env).get('/api/config')).json.config.login.password, false);
  assert.equal((await admin.post('/admin/api/security', { customer_password_login: true })).status, 200);
  assert.equal((await new Client(env, '10.24.5.5').post('/api/auth/login', { mobile: '6000000501', password: 'cust-pass-123' })).status, 200);
});

// ---------------------------------------------------------------- 4) phone alerts survive the 8-hour session, not a logout
test('v24 #4: a phone keeps new-request alerts after its 8 h admin session times out; logout or "log out all" removes them', async () => {
  const { env, DB, admin } = await world();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/' + 'a'.repeat(40), keys: { p256dh: Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  assert.equal((await admin.post('/admin/api/push/subscribe', sub)).status, 200);
  const targets = async () => (await W.pushTargets(env.DB, 'all')).length;
  assert.equal(await targets(), 1);
  DB.raw.prepare(`UPDATE sess SET created_at=created_at-? WHERE kind='admin' AND method='password'`).run(9 * HOUR);
  assert.equal((await admin.get('/admin/api/me')).status, 404, 'session over');
  assert.equal(await targets(), 1, 'alerts still reach the phone');
  // a new sign-in on the phone re-subscribes; logout removes the alert
  const a2 = await adminLogin(env, undefined, '10.24.6.2');
  assert.equal((await a2.post('/admin/api/push/subscribe', sub)).status, 200);
  assert.equal((await a2.post('/admin/api/logout', {})).status, 200);
  assert.equal(await targets(), 0);
  // 30 days after the phone's last sign-in, an orphaned alert is dropped
  const a3 = await adminLogin(env, undefined, '10.24.6.3'); await a3.post('/admin/api/push/subscribe', sub);
  DB.raw.prepare(`DELETE FROM sess WHERE kind='admin'`).run(); DB.raw.prepare(`UPDATE push_subs SET keep_until=?`).run(Date.now() - 1000);
  assert.equal(await targets(), 0);
});

// ---------------------------------------------------------------- 5) live-test cases b, c, f, g on the local copy
test('v24 #5b/c/f: A cannot read B\'s data; a UTR used by A is refused for B; Done pays cashback once, second Done refused, balance never negative', async () => {
  const { env, DB, staff } = await world();
  const A = await signup(env, '6000000601', 'TEST A Tab'); const B = await signup(env, '6000000602', 'TEST B Tab');
  const utr = nextUtr();
  const ra = await A.post('/api/requests', reqBody({ utr, account: '6000000699' })); assert.equal(ra.status, 200);
  const rb = await B.post('/api/requests', reqBody({ utr, account: '6000000698' })); assert.equal(rb.status, 409, rb.text);
  const rb2 = await B.post('/api/requests', reqBody({ account: '6000000698' })); assert.equal(rb2.status, 200);
  const refB = rb2.json.ref || rb2.json.request?.ref;
  // A's own lists never contain B's request; B's ref is not readable by A
  const al = await A.get('/api/requests'); assert.ok(!al.text.includes('6000000698')); assert.ok(!al.text.includes(refB));
  assert.ok([403, 404].includes((await A.get('/api/requests/' + refB)).status));
  for (const p of ['/api/wallet', '/api/tickets', '/api/my-numbers', '/api/me']) { const r = await A.get(p); assert.equal(r.status, 200, p); assert.ok(!r.text.includes('6000000602') && !r.text.includes('6000000698') && !r.text.includes('TEST B'), p); }
  // Done twice on A's request: cashback once
  const ida = one(DB, `SELECT id FROM requests WHERE customer_id=? ORDER BY id DESC`, cid(DB, '6000000601')).id;
  const d1 = await staff.post(`/admin/api/requests/${ida}/done`, { op_ref: 'OP1' }); assert.equal(d1.status, 200, d1.text);
  const d2 = await staff.post(`/admin/api/requests/${ida}/done`, { op_ref: 'OP2' }); assert.equal(d2.status, 409);
  const cb = q(DB, `SELECT * FROM wallet_tx WHERE customer_id=? AND kind='cashback'`, cid(DB, '6000000601'));
  assert.equal(cb.length, 1); assert.equal(cb[0].amount, 200); // 2% of ₹100
  assert.equal(one(DB, `SELECT balance b FROM customers WHERE mobile='6000000601'`).b, 200);
  assert.equal(one(DB, `SELECT COUNT(*) n FROM customers WHERE balance<0 OR on_hold<0 OR on_hold>balance`).n, 0);
});

test('v24 #5g: staff and manager get 403 on Settings, Login & security, wallet add/deduct, backup, restore, reset, services & rates, staff, delete requests', async () => {
  const { env, DB, staff, mgr } = await world();
  await signup(env, '6000000701', 'TEST G'); const id = cid(DB, '6000000701');
  const routes = [['GET', '/admin/api/settings'], ['POST', '/admin/api/settings', { shop_name: 'X' }], ['GET', '/admin/api/security'], ['POST', '/admin/api/security', { customer_password_login: false }],
    ['POST', `/admin/api/customers/${id}/wallet`, { kind: 'add', amount: '50', reason: 'x' }], ['POST', `/admin/api/customers/${id}/wallet`, { kind: 'deduct', amount: '1', reason: 'x' }],
    ['GET', '/admin/api/backup/full'], ['GET', '/admin/api/backup/full?shareable=1'], ['GET', '/admin/api/backup/snapshots'], ['POST', '/admin/api/backup/snapshots', {}],
    ['POST', '/admin/api/restore', { confirm: 'RESTORE', backup: {} }], ['POST', '/admin/api/reset', { confirm: 'DELETE ALL' }],
    ['POST', '/admin/api/operators', { code: 'JIO', commission: 9 }], ['POST', '/admin/api/services', { key: 'mobile', enabled: false }], ['GET', '/admin/api/catalog?x=1'],
    ['GET', '/admin/api/staff'], ['POST', '/admin/api/staff', { email: 'x.y@gmail.com', role: 'manager' }], ['POST', '/admin/api/staff/1', { role: 'manager' }], ['POST', '/admin/api/staff/1/delete', {}],
    ['GET', '/admin/api/backup-key'], ['POST', '/admin/api/backup-key/new', { confirm: 'NEW' }], ['GET', '/admin/api/sessions'], ['GET', '/admin/api/delete-requests'], ['POST', '/admin/api/delete-requests/1/complete', { confirm: 'DELETE' }]];
  const snap = () => JSON.stringify(['settings', 'operators', 'services', 'staff', 'customers', 'wallet_tx'].map((t) => q(DB, `SELECT * FROM ${t}`)));
  const s0 = snap();
  for (const [who, c] of [['staff', staff], ['manager', mgr]]) {
    for (const [m, p, b] of routes) {
      if (p.startsWith('/admin/api/catalog')) continue; // managers may read the catalog (plans); listed to keep the matrix honest
      const r = await c.req(m, p, b); assert.equal(r.status, 403, `${who} ${m} ${p} -> ${r.status}`);
    }
  }
  assert.equal(snap(), s0, 'nothing changed');
});

// ---------------------------------------------------------------- 6) backups, legal pages, delete my account
test('v24 #6: full backup keeps password hashes (for Restore) but no keys/tokens; the shareable copy has no hashes and Restore refuses it', async () => {
  const { env, DB, admin } = await world();
  await signup(env, '6000000801', 'TEST BK');
  await admin.post('/admin/api/ai/settings', { key: SECRETS.gemini });
  await admin.post('/admin/api/bharatpe', { merchant_id: '12345', token: SECRETS.bharatpe });
  await admin.post('/admin/api/backup-key/new', { confirm: 'NEW' });
  const full = await admin.get('/admin/api/backup/full'); assert.equal(full.status, 200);
  const fj = JSON.parse(full.text); const fc = fj.tables.customers.find((c) => c.mobile === '6000000801');
  assert.ok(fc.pass_hash && fc.salt, 'full backup carries the hash (needed for Restore)');
  const sh = await admin.get('/admin/api/backup/full?shareable=1'); assert.equal(sh.status, 200);
  const sj = JSON.parse(sh.text); assert.equal(sj.shareable, true);
  for (const c of sj.tables.customers) for (const k of ['pass_hash', 'salt', 'pw_iter', 'firebase_uid']) assert.ok(!(k in c), k);
  assert.equal(sj.tables.customers.length, fj.tables.customers.length);
  for (const txt of [full.text, sh.text]) {
    for (const s of [SECRETS.gemini, SECRETS.bharatpe, 'AIzaSyTEST']) assert.ok(!txt.includes(s), 'no secret ' + s);
    for (const k of ['"ai_gemini_key"', '"bharatpe_token"', '"export_key"', '"priv"', '"id_hash"', '"token"']) assert.ok(!txt.includes(k), 'no key name ' + k);
    const admins = DB.raw.prepare(`SELECT pass_hash FROM admins`).get().pass_hash; assert.ok(!txt.includes(admins), 'no admin password hash');
  }
  const rr = await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: sj }); assert.equal(rr.status, 400); assert.match(rr.json.error, /shareable/i);
  // weekly backup: same two downloads
  assert.equal((await admin.post('/admin/api/backup/snapshots', {})).status, 200);
  const key = (await admin.get('/admin/api/backup/snapshots')).json.snapshots[0].key;
  const ws = await admin.get('/admin/api/backup/snapshots/download?shareable=1&key=' + encodeURIComponent(key));
  assert.equal(ws.status, 200); assert.ok(!ws.text.includes('"pass_hash"')); assert.equal(JSON.parse(ws.text).shareable, true);
  const wf = await admin.get('/admin/api/backup/snapshots/download?key=' + encodeURIComponent(key)); assert.ok(wf.text.includes('"pass_hash"'));
});

test('v24 #6: Privacy, Terms, Refund and "Delete my account / data" pages exist and are linked from the login screen and Profile', async () => {
  const { env } = await world();
  const c = new Client(env);
  for (const [p, re] of [['/privacy', /Privacy Policy/], ['/terms', /Terms of Use/], ['/refund', /Refund Policy/], ['/delete-account', /Delete my account \/ data/]]) {
    const r = await c.get(p); assert.equal(r.status, 200, p); assert.match(r.text, re); assert.match(r.text, /bagbulshops@gmail\.com/);
    assert.match(r.headers.get('content-type'), /text\/html/);
  }
  assert.equal((await c.get('/delete-account.js')).status, 200);
  const home = await c.get('/'); const js = (await c.get(/src="(\/app\.js[^"]*)"/.exec(home.text)[1])).text;
  const login = js.slice(js.indexOf('function viewLogin'), js.indexOf('function loadMe'));
  for (const h of ['/privacy', '/terms', '/refund', '/delete-account']) assert.ok(login.includes(`href="${h}"`), 'login screen links ' + h);
  const prof = js.slice(js.indexOf('function viewProfile'));
  assert.ok(prof.includes('href="/delete-account"'));
});

test('v24 #6: "Delete my account / data": customer asks, owner completes; profile anonymised, money records kept, number free again; staff refused', async () => {
  const { env, DB, admin, staff, mgr } = await world();
  const C = await signup(env, '6000000901', 'TEST DEL'); const id = cid(DB, '6000000901');
  assert.equal((await C.post('/api/requests', reqBody({ account: '6000000999' }))).status, 200);
  const rid = one(DB, `SELECT id FROM requests WHERE customer_id=?`, id).id;
  assert.equal((await C.post('/api/account/delete-request', { reason: 'not needed', confirm: 'nope' })).status, 400);
  assert.equal((await C.post('/api/account/delete-request', { reason: 'not needed', confirm: 'DELETE' })).status, 200);
  assert.equal((await C.post('/api/account/delete-request', { confirm: 'DELETE' })).status, 409);
  assert.equal((await C.get('/api/account/delete-request')).json.request.status, 'pending');
  assert.equal((await new Client(env).get('/api/account/delete-request')).status, 401);
  for (const c of [staff, mgr]) { assert.equal((await c.get('/admin/api/delete-requests')).status, 403); }
  const list = await admin.get('/admin/api/delete-requests'); assert.equal(list.json.requests.length, 1); const did = list.json.requests[0].id;
  // pending request first, then a wallet balance: refused until settled (wallet rules unchanged)
  assert.equal((await admin.post(`/admin/api/delete-requests/${did}/complete`, { confirm: 'DELETE' })).status, 409);
  assert.equal((await staff.post(`/admin/api/requests/${rid}/done`, {})).status, 200);
  assert.ok(one(DB, `SELECT balance b FROM customers WHERE id=?`, id).b > 0);
  const r409 = await admin.post(`/admin/api/delete-requests/${did}/complete`, { confirm: 'DELETE' }); assert.equal(r409.status, 409); assert.match(r409.json.error, /wallet/);
  const bal = one(DB, `SELECT balance b FROM customers WHERE id=?`, id).b;
  assert.equal((await admin.post(`/admin/api/customers/${id}/wallet`, { kind: 'deduct', amount: (bal / 100).toFixed(2), reason: 'paid back before delete' })).status, 200);
  const done = await admin.post(`/admin/api/delete-requests/${did}/complete`, { confirm: 'DELETE' }); assert.equal(done.status, 200, done.text);
  const row = one(DB, `SELECT * FROM customers WHERE id=?`, id);
  assert.equal(row.name, 'Deleted customer #' + id); for (const k of ['mobile', 'email', 'dob', 'pass_hash', 'salt', 'firebase_uid', 'phone']) assert.equal(row[k], null, k);
  assert.equal(row.status, 'blocked'); assert.ok(row.deleted_at);
  assert.equal(q(DB, `SELECT * FROM requests WHERE customer_id=?`, id).length, 1, 'request kept for accounts');
  assert.ok(q(DB, `SELECT * FROM wallet_tx WHERE customer_id=?`, id).length >= 2, 'wallet history kept');
  assert.equal((await C.get('/api/me')).status, 401, 'signed out');
  assert.equal((await new Client(env, '10.24.9.9').post('/api/auth/login', { mobile: '6000000901', password: 'cust-pass-123' })).status, 401);
  assert.equal((await admin.post(`/admin/api/customers/${id}/block`, { blocked: false })).status, 409, 'cannot be turned back on');
  // the number can sign up again as a NEW, empty account (sees none of the old records)
  const N = await signup(env, '6000000901', 'TEST DEL NEW');
  assert.notEqual(cid(DB, '6000000901'), id); assert.equal((await N.get('/api/requests')).json.requests.length, 0);
  assert.equal((await N.get('/api/wallet')).json.wallet?.balance ?? (await N.get('/api/me')).json.me.balance, 0);
  // in the backup (and restored back)
  const bk = JSON.parse((await admin.get('/admin/api/backup/full')).text); assert.equal(bk.tables.delete_requests.length, 1);
  assert.ok(q(DB, `SELECT 1 FROM audit WHERE action='customer.delete.complete'`).length);
});
