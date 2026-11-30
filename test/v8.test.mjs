// v8: owner "Remember this phone (30 days)", signed-in devices + "Log out all devices", and the customer mobile-number gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, ADMIN_PW, mod } from './helpers.mjs';

const DAY = 86400e3, HOUR = 3600e3;
const BP = 'bagbul-shops', ISS = 'https://securetoken.google.com/' + BP; // the built-in Firebase project (admin fields empty)
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'v8-kid', alg: 'RS256', use: 'sig' };
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function fbToken(claims) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'v8-kid', typ: 'JWT' });
  const p = b64u({ iss: ISS, aud: BP, auth_time: now - 5, iat: now - 5, exp: now + 3600, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims, user_id: claims.sub });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
async function env8() { const e = await freshEnv(); mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 })); await new Client(e.env, '10.8.9.9').get('/api/config'); return e; }
const sessRow = (DB) => DB.raw.prepare(`SELECT * FROM sess WHERE kind='admin' ORDER BY rowid DESC LIMIT 1`).get();
const maxAge = (r) => Number(/Max-Age=(\d+)/.exec(r.headers.getSetCookie().join(';'))[1]);
const auditRows = (DB, action) => DB.raw.prepare(`SELECT * FROM audit WHERE action=? ORDER BY id`).all(action);

test('v24: owner sessions (password + Google) are 8 h max / 1 h idle, ticked "remember" or not; login audit says not remembered', async () => {
  const { DB, env } = await env8();
  for (const [ip, remember] of [['10.8.0.1', true], ['10.8.0.2', undefined], ['10.8.0.3', 'yes'], ['10.8.0.6', false]]) {
    const a = new Client(env, ip);
    const r = await a.post('/api/staff/login', { password: ADMIN_PW, remember });
    assert.equal(r.status, 200);
    assert.equal(maxAge(r), 8 * 3600);
    const s = sessRow(DB);
    assert.equal(s.remembered, 0);
    assert.equal(s.expires_at - s.created_at, 8 * HOUR);
    assert.equal(s.idle_until - s.created_at, HOUR);
    // 2 hours with no use: signed out
    DB.raw.prepare(`UPDATE sess SET last_seen=?, idle_until=? WHERE id_hash=?`).run(Date.now() - 2 * HOUR, Date.now() - HOUR, s.id_hash);
    assert.equal((await a.get('/admin/api/me')).status, 404);
  }
  assert.deepEqual(auditRows(DB, 'login.admin.password').map((x) => JSON.parse(x.after).remembered), [false, false, false, false]);
  for (const [ip, remember] of [['10.8.0.4', true], ['10.8.0.5', undefined]]) {
    const g = new Client(env, ip);
    const gr = await g.post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-admin', email: 'bagbulshops@gmail.com' }), remember });
    assert.equal(gr.status, 200); assert.equal(gr.json.admin, true);
    assert.equal(maxAge(gr), 8 * 3600);
    assert.equal(sessRow(DB).remembered, 0); assert.equal(sessRow(DB).method, 'google');
    assert.equal((await g.get('/admin/api/settings')).json.session_remembered, false);
  }
});

test('v24: staff and manager sessions end 8 hours after sign-in (even in use); still signed out at once when turned off', async () => {
  const { DB, env } = await env8();
  const ts = new Date().toISOString();
  DB.raw.prepare(`INSERT INTO staff (email,name,role,active,created_at,updated_at) VALUES ('helper.one@gmail.com','Helper','staff',1,?,?),('boss.two@gmail.com','Boss','manager',1,?,?)`).run(ts, ts, ts, ts);
  for (const [email, ip] of [['helper.one@gmail.com', '10.8.1.1'], ['boss.two@gmail.com', '10.8.1.2']]) {
    const c = new Client(env, ip);
    const r = await c.post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-' + email, email }) });
    assert.equal(r.status, 200); assert.equal(r.json.staff, true);
    assert.equal(maxAge(r), 8 * 3600);
    const s = sessRow(DB);
    assert.equal(s.method, 'staff'); assert.equal(s.remembered, 0);
    assert.equal(s.expires_at - s.created_at, 8 * HOUR);
    // 7 hours later and used a minute ago: still signed in
    DB.raw.prepare(`UPDATE sess SET created_at=?, last_seen=?, expires_at=?, idle_until=? WHERE id_hash=?`).run(Date.now() - 7 * HOUR, Date.now() - 60e3, Date.now() + HOUR, Date.now() + HOUR, s.id_hash);
    assert.equal((await c.get('/admin/api/me')).status, 200);
    // 9 hours after sign-in: signed out, even though it was just used
    DB.raw.prepare(`UPDATE sess SET created_at=? WHERE id_hash=?`).run(Date.now() - 9 * HOUR, s.id_hash);
    assert.equal((await c.get('/admin/api/me')).status, 404);
    assert.equal((await c.get('/admin')).status, 404);
  }
});

test('log out all devices: owner only, keeps the current session, ends every other owner + staff session, audit-logged; sessions list', async () => {
  const { DB, env } = await env8();
  const ts = new Date().toISOString();
  DB.raw.prepare(`INSERT INTO staff (email,name,role,active,created_at,updated_at) VALUES ('helper.one@gmail.com','Helper','manager',1,?,?)`).run(ts, ts);
  const phone = new Client(env, '10.8.2.1');
  await phone.req('POST', '/api/staff/login', { password: ADMIN_PW, remember: true }, { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36' });
  const laptop = await adminLogin(env, ADMIN_PW, '10.8.2.2');
  const staff = new Client(env, '10.8.2.3');
  await staff.post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-h1', email: 'helper.one@gmail.com' }) });
  const cust = await signup(env, '9811100001');
  assert.equal((await staff.get('/admin/api/me')).status, 200);

  // staff/manager cannot see or use it
  assert.equal((await staff.get('/admin/api/sessions')).status, 403);
  assert.equal((await staff.post('/admin/api/sessions/logout-all', {})).status, 403);
  assert.equal((await laptop.get('/admin/api/me')).status, 200);

  const list = await phone.get('/admin/api/sessions');
  assert.equal(list.status, 200);
  assert.equal(list.json.sessions.length, 2); // owner sessions only
  const mine = list.json.sessions.find((x) => x.current);
  assert.equal(mine.remembered, false); assert.match(mine.ua, /Android/); assert.ok(mine.last_seen);
  assert.equal(list.json.sessions.find((x) => !x.current).remembered, false); // v24: owner sessions are 8 h / 1 h idle, never remembered
  assert.equal(list.json.staff_sessions, 1);

  const r = await phone.post('/admin/api/sessions/logout-all', {});
  assert.equal(r.status, 200); assert.equal(r.json.signed_out, 2);
  assert.equal((await phone.get('/admin/api/me')).status, 200);
  assert.equal((await laptop.get('/admin/api/me')).status, 404);
  assert.equal((await staff.get('/admin/api/me')).status, 404);
  assert.equal((await cust.get('/api/me')).status, 200, 'customer sessions are not touched');
  const au = auditRows(DB, 'admin.sessions.logout_all');
  assert.equal(au.length, 1); assert.equal(JSON.parse(au[0].after).signed_out, 2);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='admin'`).get().n, 1);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM admins`).get().n, 1); // the admin password row is never touched
});

async function googleNoMobile(DB, env, sub = 'uid-old-1', ip = '10.8.3.1') {
  DB.raw.prepare(`INSERT INTO customers (name,mobile,email,firebase_uid,created_at,dob) VALUES ('Old Google',NULL,?,?,?,'1990-01-01')`).run(sub + '@gmail.com', sub, new Date().toISOString());
  const c = new Client(env, ip);
  const r = await c.post('/api/auth/firebase', { idToken: fbToken({ sub, email: sub + '@gmail.com' }) });
  assert.equal(r.status, 200); assert.equal(r.json.need_mobile, true);
  return c;
}

test('customer without a mobile: every customer API except profile read, add-mobile and logout answers 403 need_mobile', async () => {
  const { DB, env } = await env8();
  const c = await googleNoMobile(DB, env);
  const me = await c.get('/api/me');
  assert.equal(me.status, 200); assert.equal(me.json.me.need_mobile, true);
  for (const [m, p, b] of [['GET', '/api/wallet'], ['GET', '/api/requests'], ['POST', '/api/requests', { service: 'mobile', account: '9876543210', operator: 'JIO', amount: '199', utr: '123456789012' }],
    ['POST', '/api/wallet/topup', { amount: '100', utr: '123456789013' }], ['POST', '/api/profile', { name: 'X Y', dob: '1990-01-01', mobile: '9876543210' }], ['POST', '/api/lang', { lang: 'bn' }],
    ['GET', '/api/my-numbers'], ['GET', '/api/tickets'], ['GET', '/api/quote?service=mobile&operator=JIO&amount=100'], ['POST', '/api/password', { next: 'abcdef12' }]]) {
    const r = await c.req(m, p, b);
    assert.equal(r.status, 403, m + ' ' + p); assert.equal(r.json.need_mobile, true, m + ' ' + p);
  }
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM requests`).get().n, 0);
  // a password-signup customer (has a mobile) is not affected
  const pw = await signup(env, '9811100002');
  assert.equal((await pw.get('/api/wallet')).status, 200);
  assert.equal((await pw.get('/api/me')).json.me.need_mobile, false);
  // logout still works
  assert.equal((await c.post('/api/auth/logout', {})).status, 200);
  assert.equal((await c.get('/api/me')).status, 401);
});

test('add mobile: server validation (10 digits, starts 6-9), saved in customers.mobile, audit-logged, then the app opens; only once', async () => {
  const { DB, env } = await env8();
  const c = await googleNoMobile(DB, env);
  for (const bad of ['', '12345', '98765432', '98765432101', '5876543210', '0876543210', 'abcdefghij', '98765-4321x', null]) {
    const r = await c.post('/api/profile/mobile', { mobile: bad });
    assert.equal(r.status, 400, String(bad)); assert.match(r.json.error, /10-digit/);
  }
  assert.equal(DB.raw.prepare(`SELECT mobile FROM customers WHERE firebase_uid='uid-old-1'`).get().mobile, null);
  const ok = await c.post('/api/profile/mobile', { mobile: '7001234567' });
  assert.equal(ok.status, 200);
  assert.equal(DB.raw.prepare(`SELECT mobile FROM customers WHERE firebase_uid='uid-old-1'`).get().mobile, '7001234567');
  const au = auditRows(DB, 'customer.mobile.set');
  assert.equal(au.length, 1); assert.equal(JSON.parse(au[0].after).mobile, '7001234567');
  assert.equal((await c.get('/api/wallet')).status, 200);
  assert.equal((await c.get('/api/me')).json.me.need_mobile, false);
  const again = await c.post('/api/profile/mobile', { mobile: '7001234568' });
  assert.equal(again.status, 409);
  assert.equal(DB.raw.prepare(`SELECT mobile FROM customers WHERE firebase_uid='uid-old-1'`).get().mobile, '7001234567');
  // the number is in the existing field, so the backup carries it
  const admin = await adminLogin(env);
  const bk = await admin.get('/admin/api/backup/full');
  assert.equal(bk.status, 200);
  assert.ok(bk.json.tables.customers.some((r) => r.mobile === '7001234567'));
});

test('add mobile: a number that belongs to another customer is refused, accounts are not merged', async () => {
  const { DB, env } = await env8();
  await signup(env, '9811100003', 'Salma Owner');
  const c = await googleNoMobile(DB, env);
  const before = DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n;
  for (const m of ['9811100003', '+91 98111 00003']) {
    const r = await c.post('/api/profile/mobile', { mobile: m });
    assert.equal(r.status, 409); assert.match(r.json.error, /already used by another account/);
  }
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, before);
  assert.equal(DB.raw.prepare(`SELECT mobile FROM customers WHERE firebase_uid='uid-old-1'`).get().mobile, null);
  assert.equal(DB.raw.prepare(`SELECT firebase_uid FROM customers WHERE mobile='9811100003'`).get().firebase_uid, null);
  assert.equal(auditRows(DB, 'customer.mobile.refused').length, 2);
  assert.equal((await c.get('/api/wallet')).status, 403);
});
