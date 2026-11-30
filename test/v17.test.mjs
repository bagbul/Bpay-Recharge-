// v17: dashboard tiles open their detail. GET /admin/api/stats/detail is owner only, read-only, and its totals equal the tiles.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-17', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-17', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
const KS = ['volume', 'commission', 'cashback', 'rejected', 'wallet', 'hold'];

async function seeded() {
  const { env, DB } = await freshEnv(); const admin = await adminLogin(env);
  await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '4', comm_type: 'flat' }] });
  await admin.post('/admin/api/operators', { code: 'JIO', cust_comm: 1, cust_type: 'pct' });
  const A = await signup(env, '9000017101', 'Bina'); const B = await signup(env, '9000017102', 'Rafiq');
  const refs = [];
  for (const [c, operator, amount, account] of [[A, 'JIO', '100', '9876500001'], [B, 'JIO', '299', '9876500002'], [A, 'AIRTEL', '155', '9876500003'], [B, 'AIRTEL', '50', '9876500004'], [A, 'JIO', '20', '9876500005']]) {
    const r = await c.post('/api/requests', { service: 'mobile', operator, circle: 'West Bengal', account, amount, utr: nextUtr() }); assert.equal(r.status, 200, r.text); refs.push(r.json.request.ref);
  }
  for (const ref of refs.slice(0, 3)) assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, ref)}/done`, {})).status, 200);
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, refs[3])}/reject`, { reason: 'Duplicate request' })).status, 200);
  // one Done request from 3 days ago: inside "last 7 days", not in "today"
  DB.raw.prepare(`UPDATE requests SET done_at=datetime('now','-3 days') WHERE ref=?`).run(refs[2]);
  return { env, DB, admin, refs };
}

test('v17 tile details: totals equal the dashboard tiles; lists are newest first with commission / cashback per request', async () => {
  const { DB, admin, refs } = await seeded();
  const dash = (await admin.get('/admin/api/dashboard')).json; assert.ok(dash.ok);
  const get = async (k, days) => { const r = await admin.get(`/admin/api/stats/detail?k=${k}${days ? '&days=' + days : ''}`); assert.equal(r.status, 200, k + ' ' + r.text); return r.json; };
  const vol = await get('volume'), com = await get('commission'), cb = await get('cashback');
  assert.equal(vol.total, dash.today.volume); assert.equal(com.total, dash.today.earned); assert.equal(cb.total, dash.today.cashback);
  assert.equal(vol.count, dash.today.count); assert.equal(vol.requests.length, 2);
  assert.ok(vol.requests.every((r) => r.status === 'success'));
  assert.equal(com.requests.reduce((s, r) => s + r.earned, 0), com.total, 'commission per request adds up to the total');
  assert.equal(cb.requests.reduce((s, r) => s + r.cashback, 0), cb.total, 'cashback per request adds up to the total');
  assert.ok(cb.requests.every((r) => r.cashback > 0 && r.customer_name && r.ref && r.done_at), 'customer, request, amount, date');
  const ids = com.requests.map((r) => r.done_at); assert.deepEqual(ids, [...ids].sort().reverse(), 'newest first');
  assert.equal(com.total, 300 + 897, 'today: 3% of ₹100 + 3% of ₹299');
  const wk = await get('commission', 7); assert.equal(wk.total, 300 + 897 + 400, 'last 7 days includes the ₹4 flat from 3 days ago'); assert.equal(wk.requests.length, 3);
  assert.equal((await get('volume', 99)).days, 1, 'unknown range falls back to today');
  const rej = await get('rejected'); assert.equal(rej.count, dash.counts.rejected_today); assert.equal(rej.requests[0].ref, refs[3]);
  const w = await get('wallet'), h = await get('hold');
  assert.equal(w.total, dash.counts.wallet_total); assert.equal(h.total, dash.counts.on_hold);
  assert.ok(w.customers.every((c) => c.balance !== 0)); assert.ok(w.customers.every((c) => c.pass_hash === undefined && c.salt === undefined), 'no secrets');
  assert.equal(w.customers.reduce((s, c) => s + c.balance, 0), w.total);
  assert.equal((await admin.get('/admin/api/stats/detail?k=nope')).status, 400);
  // read-only: nothing changed in the database
  const before = JSON.stringify(DB.raw.prepare('SELECT * FROM requests ORDER BY id').all()) + JSON.stringify(DB.raw.prepare('SELECT id,balance,on_hold FROM customers ORDER BY id').all());
  for (const k of KS) await get(k);
  assert.equal(JSON.stringify(DB.raw.prepare('SELECT * FROM requests ORDER BY id').all()) + JSON.stringify(DB.raw.prepare('SELECT id,balance,on_hold FROM customers ORDER BY id').all()), before);
});

test('v17 tile details need the owner: no session = 404/401, a customer = 404/401, staff and manager = 403', async () => {
  const { env, admin } = await seeded();
  mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  const anon = new Client(env, '10.77.0.1'); const cust = await signup(env, '9000017199', 'Nobody');
  for (const k of KS) {
    const a = await anon.get(`/admin/api/stats/detail?k=${k}`); assert.ok([401, 404].includes(a.status), 'no session ' + k + ' ' + a.status);
    assert.ok(!/"total"/.test(a.text), 'nothing leaks without a session');
    const c = await cust.get(`/admin/api/stats/detail?k=${k}`); assert.ok([401, 404].includes(c.status), 'customer ' + k + ' ' + c.status);
  }
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  let n = 1;
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const s = new Client(env, '10.77.1.' + (n++)); await s.post('/api/auth/firebase', { idToken: tok({ email }) });
    assert.equal((await s.get('/admin/api/me')).status, 200, 'signed in as ' + email);
    for (const k of KS) assert.equal((await s.get(`/admin/api/stats/detail?k=${k}`)).status, 403, email + ' ' + k);
  }
});

test('v17 the dashboard tiles are tappable links with a chevron, opened by the same capture-phase finger-tap handling as the v16 menu', () => {
  const a = read('src/admin/admin.js'), css = read('src/admin/admin.css');
  for (const go of ['#/pending', '#/stat?k=commission', '#/stat?k=cashback', '#/stat?k=volume', '#/customers', '#/stat?k=wallet', '#/stat?k=hold', '#/stat?k=rejected', '#/income'])
    assert.ok(a.includes(`'${go}'`) || a.includes(`"${go}"`), 'tile goes to ' + go);
  assert.match(a, /class="stat tap" href="\$\{go\}" data-go="\$\{go\}"/);
  assert.match(a, /class="chev"[^>]*>›</);
  for (const t of ['pointerdown', 'pointerup', 'click']) assert.match(a, new RegExp(`window\\.addEventListener\\('${t}',[\\s\\S]{0,400}?, true\\)`), t + ' capture listener on window');
  assert.match(a, /stat: viewStat/);
  assert.match(css, /\.tap\{[^}]*cursor:pointer/); assert.match(css, /\.stat\.tap\.pressed/); assert.match(css, /touch-action:manipulation/);
});

test('v17 every new label is in the translation table in English, Bengali and Hindi', async () => {
  const T = {}; const ctx = { window: {} };
  for (const f of ['src/public/i18n.js', 'src/admin/i18n-admin.js']) new Function('window', read(f))(ctx.window);
  Object.assign(T, ctx.window.BP_I18N.T);
  const NEW = ['Total volume', 'Total commission', 'Total cashback', 'Total amount', 'Total wallet credit', 'Total on hold', '{0} done requests', '{0} rejected requests', '{0} customers',
    'on {0}', 'on {0} volume', 'Last {0} days', 'Today · {0}', '← Dashboard', 'Open Income report', 'Showing the newest {0}.', 'Profit', 'Today', 'All requests', 'Nothing found.',
    'Cashback and added money your customers can still use.', 'Wallet money held for pending requests. It is used at Done or given back at Reject.', 'Cashback goes into the customer\'s wallet when you tap Done.',
    'Volume today', 'Commission earned', 'Cashback given', 'Rejected today', 'Wallet credit owed', 'On hold', 'Pending now', 'Customers', 'Net income today'];
  for (const k of NEW) {
    assert.ok(Array.isArray(T[k]) && T[k].length === 2 && T[k][0] && T[k][1], 'bn + hi for: ' + k);
    if (k.includes('{0}')) assert.ok(T[k][0].includes('{0}') && T[k][1].includes('{0}'), 'placeholder kept: ' + k);
  }
});
