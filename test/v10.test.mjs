// v24 note: the owner changed the rule on 26 Oct 2026 — owner/manager/staff sessions are now 8 h max / 1 h idle; customers keep 365 days.
// v10: "nobody ever gets logged out" — 365-day sliding sessions for owner, staff/manager and customer; ends only on logout,
// log out all devices, staff off/removed, customer blocked, or a backup restore.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, ADMIN_PW, mod } from './helpers.mjs';

const DAY = 86400e3, HOUR = 3600e3;
const BP = 'bagbul-shops', ISS = 'https://securetoken.google.com/' + BP; // the built-in Firebase project (admin fields empty)
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'v10-kid', alg: 'RS256', use: 'sig' };
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function fbToken(claims) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'v10-kid', typ: 'JWT' });
  const p = b64u({ iss: ISS, aud: BP, auth_time: now - 5, iat: now - 5, exp: now + 3600, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims, user_id: claims.sub });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
async function env8() { const e = await freshEnv(); mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 })); await new Client(e.env, '10.8.9.9').get('/api/config'); return e; }
const sessRow = (DB) => DB.raw.prepare(`SELECT * FROM sess WHERE kind='admin' ORDER BY rowid DESC LIMIT 1`).get();
const maxAge = (r) => Number(/Max-Age=(\d+)/.exec(r.headers.getSetCookie().join(';'))[1]);
const auditRows = (DB, action) => DB.raw.prepare(`SELECT * FROM audit WHERE action=? ORDER BY id`).all(action);

const YEAR = 365 * DAY;
const custRow = (DB, id) => DB.raw.prepare(`SELECT * FROM sess WHERE kind='customer' AND subject_id=? ORDER BY rowid DESC LIMIT 1`).get(id);
const setCk = (r) => r.headers.getSetCookie();
const addStaff = (DB, email, role = 'staff') => { const ts = new Date().toISOString(); DB.raw.prepare(`INSERT INTO staff (email,name,role,active,created_at,updated_at) VALUES (?,?,?,1,?,?)`).run(email, 'X', role, ts, ts); return DB.raw.prepare(`SELECT id FROM staff WHERE email=?`).get(email).id; };
async function staffClient(env, email, ip) { const c = new Client(env, ip); const r = await c.post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-' + email, email }) }); assert.equal(r.status, 200); return { c, r }; }

test('v24: owner (password + Google), staff and manager sessions are 8 h max / 1 h idle (cookie 8 h); customers keep 365 days', async () => {
  const { DB, env } = await env8();
  const H8 = 8 * HOUR;
  const o = await new Client(env, '10.10.0.1').post('/api/staff/login', { password: ADMIN_PW });
  assert.equal(maxAge(o), 8 * 3600); let s = sessRow(DB); assert.equal(s.method, 'password'); assert.equal(s.expires_at - s.created_at, H8); assert.equal(s.idle_until - s.created_at, HOUR); assert.equal(s.remembered, 0);
  const g = await new Client(env, '10.10.0.2').post('/api/auth/firebase', { idToken: fbToken({ sub: 'uid-o', email: 'bagbulshops@gmail.com' }) });
  assert.equal(maxAge(g), 8 * 3600); s = sessRow(DB); assert.equal(s.method, 'google'); assert.equal(s.expires_at - s.created_at, H8); assert.equal(s.idle_until - s.created_at, HOUR);
  addStaff(DB, 'st.one@gmail.com'); addStaff(DB, 'mg.one@gmail.com', 'manager');
  for (const e of ['st.one@gmail.com', 'mg.one@gmail.com']) {
    const { r } = await staffClient(env, e, '10.10.0.3'); assert.equal(maxAge(r), 8 * 3600);
    s = sessRow(DB); assert.equal(s.method, 'staff'); assert.equal(s.expires_at - s.created_at, H8); assert.equal(s.idle_until - s.created_at, HOUR); assert.equal(s.remembered, 0);
  }
  const cust = new Client(env, '10.10.0.4');
  const cr = await cust.post('/api/auth/signup', { name: 'Year Cust', mobile: '9812345670', dob: '1990-05-17', password: 'cust-pass-123' });
  assert.equal(cr.status, 200); assert.equal(maxAge(cr), 365 * 86400);
  const cs = DB.raw.prepare(`SELECT * FROM sess WHERE kind='customer' ORDER BY rowid DESC LIMIT 1`).get();
  assert.equal(cs.expires_at - cs.created_at, YEAR); assert.equal(cs.idle_until - cs.created_at, YEAR); assert.equal(cs.remembered, 1);
  // a customer 6 months idle (far past every old limit) is still signed in
  DB.raw.prepare(`UPDATE sess SET created_at=created_at-?, idle_until=?, expires_at=? WHERE kind='customer'`).run(180 * DAY, Date.now() + 185 * DAY, Date.now() + 185 * DAY);
  assert.equal((await cust.get('/api/me')).status, 200);
});

test('v24: owner/staff idle clock slides (written at most once a minute) but never past 8 h; 1 h idle or 8 h total = signed out; old 365-day rows are cut; customers slide 365 d', async () => {
  const { DB, env } = await env8();
  const a = new Client(env, '10.10.1.1'); await a.post('/api/staff/login', { password: ADMIN_PW });
  const s0 = sessRow(DB);
  // within the minute: no DB write, no new cookie
  let r = await a.get('/admin/api/me'); assert.equal(r.status, 200); assert.equal(setCk(r).length, 0);
  let s = sessRow(DB); assert.equal(s.idle_until, s0.idle_until); assert.equal(s.last_seen, s0.last_seen);
  // 50 minutes without use, then a request: idle clock slides to now+1h, the 8-hour end does not move, no cookie re-sent
  DB.raw.prepare(`UPDATE sess SET created_at=created_at-?, idle_until=idle_until-?, last_seen=last_seen-? WHERE id_hash=?`).run(50 * 60e3, 50 * 60e3, 50 * 60e3, s0.id_hash);
  const end8 = sessRow(DB).created_at + 8 * HOUR;
  r = await a.get('/admin/api/me'); assert.equal(r.status, 200); assert.equal(setCk(r).length, 0);
  s = sessRow(DB); assert.ok(s.idle_until >= Date.now() + HOUR - 5e3); assert.equal(s.expires_at, end8);
  // 61 minutes without use: signed out (404, row deleted, audit row)
  DB.raw.prepare(`UPDATE sess SET last_seen=?, idle_until=? WHERE id_hash=?`).run(Date.now() - 61 * 60e3, Date.now() + HOUR, s0.id_hash);
  assert.equal((await a.get('/admin/api/me')).status, 404); assert.equal(sessRow(DB), undefined);
  assert.ok(auditRows(DB, 'session.admin.expired').some((x) => /without use/.test(x.after)));
  // used every few minutes, but 8 hours since sign-in: signed out
  const b = new Client(env, '10.10.1.2'); await b.post('/api/staff/login', { password: ADMIN_PW }); const sb = sessRow(DB);
  DB.raw.prepare(`UPDATE sess SET created_at=?, last_seen=?, idle_until=?, expires_at=? WHERE id_hash=?`).run(Date.now() - 8 * HOUR - 1000, Date.now() - 60e3, Date.now() + HOUR, Date.now() + HOUR, sb.id_hash);
  assert.equal((await b.get('/admin')).status, 404);
  assert.ok(auditRows(DB, 'session.admin.expired').some((x) => /8 hours/.test(x.after)));
  // a 365-day session made by an older build (created 9 h ago, used a minute ago) is cut by the same rule
  const c0 = new Client(env, '10.10.1.3'); await c0.post('/api/staff/login', { password: ADMIN_PW }); const sc = sessRow(DB);
  DB.raw.prepare(`UPDATE sess SET created_at=?, last_seen=?, idle_until=?, expires_at=?, remembered=1 WHERE id_hash=?`).run(Date.now() - 9 * HOUR, Date.now() - 60e3, Date.now() + YEAR, Date.now() + YEAR, sc.id_hash);
  assert.equal((await c0.get('/admin/api/me')).status, 404);
  // the same old row, only 2 hours old and in use, is pulled in to the 8-hour end on its next use
  const d0 = new Client(env, '10.10.1.4'); await d0.post('/api/staff/login', { password: ADMIN_PW }); const sd = sessRow(DB);
  DB.raw.prepare(`UPDATE sess SET created_at=?, last_seen=?, idle_until=?, expires_at=?, remembered=1 WHERE id_hash=?`).run(Date.now() - 2 * HOUR, Date.now() - 2 * 60e3, Date.now() + YEAR, Date.now() + YEAR, sd.id_hash);
  assert.equal((await d0.get('/admin/api/me')).status, 200); s = sessRow(DB); assert.ok(s.expires_at <= Date.now() + 6 * HOUR + 5e3); assert.ok(s.idle_until <= Date.now() + HOUR + 5e3);
  // customer sessions still slide 365 days
  const c = await signup(env, '9812345671'); const cid = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9812345671'`).get().id;
  r = await c.get('/api/me'); assert.equal(setCk(r).length, 0);
  DB.raw.prepare(`UPDATE sess SET expires_at=?, idle_until=? WHERE kind='customer' AND subject_id=?`).run(Date.now() + 10 * DAY, Date.now() + 10 * DAY, cid);
  r = await c.get('/api/me'); assert.equal(r.status, 200); assert.match(setCk(r)[0], /^__Host-bpc=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000$/);
  assert.ok(custRow(DB, cid).idle_until > Date.now() + YEAR - 60e3);
  // logout is not undone by a slide: the cleared cookie wins
  DB.raw.prepare(`UPDATE sess SET expires_at=?, idle_until=? WHERE kind='customer' AND subject_id=?`).run(Date.now() + 10 * DAY, Date.now() + 10 * DAY, cid);
  r = await c.post('/api/auth/logout'); assert.equal(r.status, 200); assert.deepEqual(setCk(r).filter((x) => x.startsWith('__Host-bpc=')).length, 1); assert.match(setCk(r)[0], /Max-Age=0/);
  assert.equal(custRow(DB, cid), undefined);
});

test('deactivating or removing a staff member deletes their sessions at once', async () => {
  const { DB, env } = await env8();
  const admin = await adminLogin(env);
  const id1 = addStaff(DB, 'gone.one@gmail.com'); const id2 = addStaff(DB, 'gone.two@gmail.com', 'manager');
  const { c: s1 } = await staffClient(env, 'gone.one@gmail.com', '10.10.2.1');
  const { c: s2 } = await staffClient(env, 'gone.two@gmail.com', '10.10.2.2');
  assert.equal((await s1.get('/admin/api/me')).status, 200); assert.equal((await s2.get('/admin/api/me')).status, 200);
  const n = (e) => DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE method='staff' AND email=?`).get(e).n;
  assert.equal(n('gone.one@gmail.com'), 1);
  assert.equal((await admin.post(`/admin/api/staff/${id1}`, { active: false })).status, 200);
  assert.equal(n('gone.one@gmail.com'), 0, 'session row deleted');
  assert.equal((await s1.get('/admin/api/me')).status, 404);
  assert.equal((await admin.post(`/admin/api/staff/${id2}/delete`, {})).status, 200);
  assert.equal(n('gone.two@gmail.com'), 0, 'session row deleted');
  assert.equal((await s2.get('/admin/api/me')).status, 404);
  // the owner is still signed in
  assert.equal((await admin.get('/admin/api/me')).status, 200);
});

test('blocking a customer ends their sessions at once (all devices)', async () => {
  const { DB, env } = await env8();
  const admin = await adminLogin(env);
  const c1 = await signup(env, '9812345672'); const cid = DB.raw.prepare(`SELECT id FROM customers WHERE mobile='9812345672'`).get().id;
  const c2 = new Client(env, '10.10.3.2'); assert.equal((await c2.post('/api/auth/login', { mobile: '9812345672', password: 'cust-pass-123' })).status, 200);
  const other = await signup(env, '9812345673');
  assert.equal((await c1.get('/api/me')).status, 200); assert.equal((await c2.get('/api/me')).status, 200);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='customer' AND subject_id=?`).get(cid).n, 2);
  assert.equal((await admin.post(`/admin/api/customers/${cid}/block`, { blocked: true, reason: 'test' })).status, 200);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='customer' AND subject_id=?`).get(cid).n, 0);
  assert.notEqual((await c1.get('/api/me')).status, 200); assert.notEqual((await c2.get('/api/me')).status, 200);
  assert.equal((await other.get('/api/me')).status, 200, 'other customers stay signed in');
  // and a blocked customer cannot sign back in
  assert.equal((await new Client(env, '10.10.3.3').post('/api/auth/login', { mobile: '9812345672', password: 'cust-pass-123' })).status, 403);
});

test('log out all devices still works with 365-day sessions: keeps this one, ends every other owner + staff session, audit-logged', async () => {
  const { DB, env } = await env8();
  const me = await adminLogin(env, ADMIN_PW, '10.10.4.1');
  const phone2 = await adminLogin(env, ADMIN_PW, '10.10.4.2');
  addStaff(DB, 'lo.staff@gmail.com'); const { c: st } = await staffClient(env, 'lo.staff@gmail.com', '10.10.4.3');
  const r = await me.post('/admin/api/sessions/logout-all');
  assert.equal(r.status, 200); assert.equal(r.json.signed_out, 2);
  assert.equal((await me.get('/admin/api/me')).status, 200);
  assert.equal((await phone2.get('/admin/api/me')).status, 404);
  assert.equal((await st.get('/admin/api/me')).status, 404);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='admin'`).get().n, 1);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='admin.sessions.logout_all'`).get().n, 1);
  // logout on this device ends it too
  assert.equal((await me.post('/admin/api/logout')).status, 200);
  assert.equal((await me.get('/admin')).status, 404);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='admin'`).get().n, 0);
});
