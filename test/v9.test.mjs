// v9: "Remember this phone" for the owner's Google sign-in from the main app, Lax session cookies, cross-site POSTs refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, ADMIN_PW, mod } from './helpers.mjs';

const DAY = 86400e3, HOUR = 3600e3;
const BP = 'bagbul-shops', ISS = 'https://securetoken.google.com/' + BP; // the built-in Firebase project (admin fields empty)
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'v9-kid', alg: 'RS256', use: 'sig' };
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function fbToken(claims) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'v9-kid', typ: 'JWT' });
  const p = b64u({ iss: ISS, aud: BP, auth_time: now - 5, iat: now - 5, exp: now + 3600, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims, user_id: claims.sub });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
async function env8() { const e = await freshEnv(); mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 })); await new Client(e.env, '10.8.9.9').get('/api/config'); return e; }
const sessRow = (DB) => DB.raw.prepare(`SELECT * FROM sess WHERE kind='admin' ORDER BY rowid DESC LIMIT 1`).get();
const maxAge = (r) => Number(/Max-Age=(\d+)/.exec(r.headers.getSetCookie().join(';'))[1]);
const auditRows = (DB, action) => DB.raw.prepare(`SELECT * FROM audit WHERE action=? ORDER BY id`).all(action);


const ADMIN = { sub: 'uid-owner-g', email: 'bagbulshops@gmail.com' };
const cookieOf = (r) => r.headers.getSetCookie().join(';');

test('v24: owner Google login (remember ticked or not) gets an 8-hour, 1-hour-idle session + cookie (Lax, HttpOnly, Secure, Path=/)', async () => {
  const { DB, env } = await env8();
  const g = new Client(env, '10.9.0.1');
  const r = await g.post('/api/auth/firebase', { idToken: fbToken(ADMIN), remember: true });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.admin, true);
  assert.match(cookieOf(r), /^__Host-bpa=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800$/);
  const s = sessRow(DB); assert.equal(s.method, 'google'); assert.equal(s.remembered, 0);
  assert.equal(s.expires_at - s.created_at, 8 * 3600e3); assert.equal(s.idle_until - s.created_at, 3600e3);
  assert.equal((await g.get('/admin/api/settings')).json.session_remembered, false);
  const au = auditRows(DB, 'login.admin.google').at(-1); assert.equal(JSON.parse(au.after).remembered, false);
  const n = new Client(env, '10.9.0.2'); const r2 = await n.post('/api/auth/firebase', { idToken: fbToken({ ...ADMIN, sub: 'uid-owner-g2' }), remember: 'yes' });
  assert.equal(r2.status, 200); assert.equal(maxAge(r2), 8 * 3600);
});

test('customer cookie is Lax too, and a customer session is 365 days (remembered) with or without remember', async () => {
  const { DB, env } = await env8();
  const c = new Client(env, '10.9.1.1');
  const r = await c.post('/api/auth/signup', { name: 'Lax Test', mobile: '9000009001', dob: '1990-05-17', password: 'cust-pass-123', remember: true });
  assert.equal(r.status, 200, r.text);
  assert.match(cookieOf(r), /; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=\d+$/);
  const cs = DB.raw.prepare(`SELECT * FROM sess WHERE kind='customer' ORDER BY rowid DESC LIMIT 1`).get(); assert.equal(cs.remembered, 1);
  assert.equal(cs.expires_at - cs.created_at, 365 * DAY); assert.equal(maxAge(r), 365 * 86400);
});

test('state-changing POSTs from a foreign Origin (or Sec-Fetch-Site cross-site) are refused, on admin and customer APIs', async () => {
  const { env } = await env8();
  const a = await adminLogin(env);
  for (const p of ['/admin/api/settings', '/admin/api/logout', '/api/auth/firebase', '/api/staff/login', '/api/auth/logout']) {
    assert.equal((await a.post(p, {}, { origin: 'https://evil.example' })).status, 403, p);
    assert.equal((await a.post(p, {}, { 'sec-fetch-site': 'cross-site' })).status, 403, p + ' sfs');
  }
  // the owner is still signed in afterwards (nothing ran), and a same-origin request works
  assert.equal((await a.get('/admin/api/settings')).status, 200);
  assert.equal((await a.post('/admin/api/logout', {}, { origin: 'https://bpay.sites.tab.bot' })).status, 200);
});
