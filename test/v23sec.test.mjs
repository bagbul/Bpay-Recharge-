// v23 security audit (26 Oct 2026): regression tests for the defects fixed in this audit, plus the adversarial checks that passed
// (kept so a later build cannot quietly lose them). Gemini, Firebase JWKS and R2 are mocked; node:sqlite stands in for D1.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const W = mod._internals;
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-23', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-23', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
function r2() { const m = new Map(); return { m, async put(k, body) { m.set(k, Buffer.from(typeof body === 'string' ? body : new Uint8Array(body))); }, async get(k) { const b = m.get(k); return b ? { size: b.length, body: b, text: async () => b.toString() } : null; },
  async list({ prefix = '' } = {}) { return { truncated: false, objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: m.get(key).length, uploaded: new Date(), customMetadata: {} })) }; }, async delete(keys) { for (const k of [].concat(keys)) m.delete(k); } }; }
const SECRETS = { gemini: 'AIzaSyTEST-gemini-SECRETVALUE-0000ABCD', meta: 'EAAGSECRETPAGETOKENxyz9876543', bharatpe: 'BPTOKEN-SECRET-abcdef1234567890' };
let aiAnswer = 'OK'; const prompts = [];
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
const q = (DB, sql, ...a) => DB.raw.prepare(sql).all(...a);
const body = (o = {}) => ({ service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876523001', amount: '100', utr: nextUtr(), ...o });

async function world() {
  const { env, DB } = await freshEnv(); env.BACKUPS = r2(); W.resetSnapshotMemo();
  W.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  W.setAiFetch(async (u, init) => { prompts.push(JSON.parse(init.body).contents[0].parts[0].text); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: aiAnswer }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'content-type': 'application/json' } }); });
  W.setBpFetch(async () => new Response('{}', { status: 500 }));
  const admin = await adminLogin(env);
  assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  assert.equal((await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' })).status, 200);
  assert.equal((await admin.post('/admin/api/settings', { allow_wallet_use: true, add_money_enabled: true })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'staff.sec@gmail.com', role: 'staff', name: 'Staff Sec' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mgr.sec@gmail.com', role: 'manager', name: 'Mgr Sec' })).status, 200);
  const staff = new Client(env, '10.23.0.1'); assert.equal((await staff.post('/api/auth/firebase', { idToken: tok({ email: 'staff.sec@gmail.com' }) })).status, 200);
  const mgr = new Client(env, '10.23.0.2'); assert.equal((await mgr.post('/api/auth/firebase', { idToken: tok({ email: 'mgr.sec@gmail.com' }) })).status, 200);
  return { env, DB, admin, staff, mgr };
}
const chatLast = (r) => r.json.chat[r.json.chat.length - 1];

// ---------------------------------------------------------------- fixed in v23
test('v23 fix: an AI Confirm card turns a promo ON with the values it has NOW (an older value/limit is never written back)', async () => {
  const { DB, admin } = await world();
  assert.equal((await admin.post('/admin/api/promos', { code: 'BIG50', kind: 'pct', value: 50, max_cashback: '12.34', min_amount: '99.5', valid_from: '2026-10-01T10:00', valid_to: '2030-12-31T23:59', usage_limit: 7, one_per_customer: true, services: ['mobile'], active: false })).status, 200);
  const r = await admin.post('/admin/api/ai/chat', { text: 'BIG50 promo on koro', lang: 'en' });
  const card = chatLast(r); assert.equal(card.kind, 'proposal'); assert.equal(card.status, 'pending');
  const id = q(DB, `SELECT id FROM promo_codes WHERE code='BIG50'`)[0].id;
  // meanwhile the owner lowers it to 5% and a limit of 2 (still OFF)
  assert.equal((await admin.post('/admin/api/promos', { id, code: 'BIG50', kind: 'pct', value: 5, max_cashback: '12.34', min_amount: '99.5', valid_from: '2026-10-01T10:00', valid_to: '2030-12-31T23:59', usage_limit: 2, one_per_customer: true, services: ['mobile'], active: false })).status, 200);
  const before = q(DB, `SELECT * FROM promo_codes WHERE id=?`, id)[0];
  const c = await admin.post('/admin/api/ai/confirm', { id: card.id }); assert.equal(c.status, 200, c.text); assert.equal(c.json.done, true);
  const after = q(DB, `SELECT * FROM promo_codes WHERE id=?`, id)[0];
  assert.equal(after.active, 1); assert.equal(after.value, 5); assert.equal(after.usage_limit, 2);
  for (const k of ['code', 'kind', 'max_cashback', 'min_amount', 'valid_from', 'valid_to', 'one_per_customer', 'services']) assert.equal(String(after[k]), String(before[k]), k);
  const au = q(DB, `SELECT actor FROM audit WHERE action='promo.update' ORDER BY id DESC LIMIT 1`)[0]; assert.match(au.actor, /via AI chat, confirmed by owner/);
});

test('v23 fix: Confirm re-checks every step: deleted offers, forged/restored cards (new promo, 90% cashback, unknown path) change nothing', async () => {
  const { DB, admin } = await world();
  assert.equal((await admin.post('/admin/api/happy', { kind: 'happy', title: 'Night Owl', extra_pct: 3.5, days: [0, 6], start_time: '22:00', end_time: '02:00', active: true })).status, 200);
  const card = chatLast(await admin.post('/admin/api/ai/chat', { text: 'turn off Night Owl offer', lang: 'en' })); assert.equal(card.kind, 'proposal');
  const hid = q(DB, `SELECT id FROM happy_hours`)[0].id;
  assert.equal((await admin.post(`/admin/api/happy/${hid}/delete`, {})).status, 200);
  const c = await admin.post('/admin/api/ai/confirm', { id: card.id }); assert.equal(c.json.done, false); assert.equal(q(DB, `SELECT COUNT(*) n FROM happy_hours`)[0].n, 0, 'a deleted offer is not re-created');
  const snap = () => JSON.stringify(['promo_codes', 'operators', 'happy_hours', 'offers', 'settings', 'customers'].map((t) => q(DB, `SELECT * FROM ${t}`)));
  const forged = [
    [{ path: '/promos', body: { code: 'FREE100', kind: 'pct', value: 100, active: true } }], // no id: would create a new 100% code
    [{ path: '/operators', body: { code: 'JIO', cust_comm: 90, cust_type: 'pct' } }], // above Arjun's limit
    [{ path: '/operators', body: { code: 'NEWOP', cust_comm: 5, cust_type: 'pct' } }], // would add an operator
    [{ path: '/customers/1/wallet', body: { kind: 'add', amount: '500', reason: 'x' } }], [{ path: '/ai/settings', body: { auto: 'yes', key: 'x' } }],
  ];
  for (const steps of forged) {
    const s0 = snap();
    DB.raw.prepare(`INSERT INTO ai_chat (role,text,lang,kind,data,status,created_at) VALUES ('arjun','x','en','proposal',?,'pending',?)`).run(JSON.stringify({ proposal: { kind: 'offer', title: 't', lines: [{ label: 'x', from: 'OFF', to: 'ON' }], steps } }), new Date().toISOString());
    const pid = q(DB, `SELECT MAX(id) id FROM ai_chat`)[0].id;
    const r = await admin.post('/admin/api/ai/confirm', { id: pid }); assert.equal(r.status, 200); assert.equal(r.json.done, false, JSON.stringify(steps));
    assert.equal(snap(), s0, 'nothing changed for ' + JSON.stringify(steps));
  }
});

test('v23 fix: "-5% cashback" is not read as 5%, and Gemini cannot propose a negative or too-high cashback', async () => {
  const { DB, admin } = await world();
  for (const text of ['set cashback -5%', 'cashback −5% koro']) { const last = chatLast(await admin.post('/admin/api/ai/chat', { text, lang: 'en' })); assert.notEqual(last.kind, 'proposal', text); }
  await admin.post('/admin/api/ai/settings', { key: SECRETS.gemini, team_on: true });
  for (const a of [{ type: 'cashback', pct: -3 }, { type: 'cashback', pct: 99 }, { type: 'wallet', amount: 500 }, { type: 'done', ref: 'R1' }]) {
    aiAnswer = JSON.stringify({ reply: 'ok', action: a }); const last = chatLast(await admin.post('/admin/api/ai/chat', { text: 'kemon cholche dokan?', lang: 'en' })); assert.notEqual(last.kind, 'proposal', JSON.stringify(a));
  }
  aiAnswer = 'OK'; assert.equal(q(DB, `SELECT COUNT(*) n FROM ai_chat WHERE kind='proposal'`)[0].n, 0);
});

test('v23 fix: JSON bodies must really be application/json ("text/plain; x=application/json" is refused on admin and customer APIs)', async () => {
  const { env, admin } = await world();
  const A = await signup(env, '9000023101', 'Json Check');
  for (const [c, p] of [[admin, '/admin/api/settings'], [A, '/api/profile']]) {
    const r = await c.req('POST', p, '{"app_name":"B Pay"}', { 'content-type': 'text/plain; x=application/json' }); assert.equal(r.status, 415, p);
    assert.equal((await c.req('POST', p, '{}', { 'content-type': 'text/plain' })).status, 415);
  }
  assert.equal((await admin.req('POST', '/admin/api/settings', '{"app_name":"B Pay"}', { 'content-type': 'application/json; charset=utf-8' })).status, 200);
  assert.equal((await admin.req('POST', '/admin/api/settings', '{"app_name":"B Pay"}', { 'content-type': 'Application/JSON' })).status, 200);
});

test('v23 fix: the admin pages allow the owner\'s own microphone (Talk to Arjun 🎤, Record my voice); customer pages and APIs do not', async () => {
  const { env, admin } = await world();
  for (const p of ['/admin', '/admin/admin.js', '/admin/ai.js']) assert.match(String((await admin.get(p)).headers.get('permissions-policy')), /microphone=\(self\)/, p);
  for (const p of ['/', '/staff-login', '/api/config', '/admin/api/me']) assert.match(String((await admin.get(p)).headers.get('permissions-policy')), /microphone=\(\)/, p);
  const anon = new Client(env, '10.23.9.9'); const r = await anon.get('/admin'); assert.equal(r.status, 404); assert.match(String(r.headers.get('permissions-policy')), /microphone=\(\)/);
});

// ---------------------------------------------------------------- adversarial checks that passed (kept as regressions)
const ADMIN_GET = ['/me', '/queue', '/requests', '/tickets', '/provider', '/closeday', '/promos', '/push/key', '/bharatpe', '/staff', '/dashboard', '/stats/detail', '/promo-report', '/promo-report/uses?code=X', '/income', '/customers', '/customers/1', '/catalog', '/settings', '/audit', '/backup/full', '/backup/snapshots', '/backup-key', '/sessions', '/ai/settings', '/ai/team', '/ai/chat', '/backup/csv/requests', '/backup/csv/promo_report', '/backup/csv/customers'];
const ADMIN_POST = ['/sessions/logout-all', '/password', '/requests/1/done', '/requests/1/reject', '/topups/1/approve', '/provider/set', '/provider/commission', '/promos', '/happy', '/bharatpe', '/bharatpe/toggle', '/staff', '/cashbook', '/customers/1/wallet', '/customers/1/block', '/customers/1/notes', '/services', '/operators', '/plans', '/offers', '/settings', '/security', '/restore', '/reset', '/backup/snapshots', '/backup/snapshots/restore', '/backup-key/new', '/backup-key/off', '/ai/settings', '/ai/run', '/ai/chat', '/ai/chat/clear', '/ai/confirm', '/ai/voice', '/ai/media', '/ai/meta', '/ai/social/fb'];
const STAFF_OK = new Set(['GET /me', 'GET /queue', 'GET /requests', 'GET /push/key', 'POST /requests/1/done', 'POST /requests/1/reject']);
const MGR_OK = new Set([...STAFF_OK, 'GET /customers', 'GET /customers/1', 'POST /customers/1/block', 'GET /catalog', 'POST /plans']);

test('audit: every admin route is a plain 404 without an admin session (also with a customer cookie), and owner-only routes are 403 for staff and managers', async () => {
  const { env, staff, mgr } = await world();
  const anon = new Client(env, '10.23.1.1'); const C = await signup(env, '9000023102', 'Route Check');
  const all = [...ADMIN_GET.map((p) => ['GET', p]), ...ADMIN_POST.map((p) => ['POST', p])];
  for (const [m, p] of all) {
    for (const c of [anon, C]) { const r = m === 'GET' ? await c.get('/admin/api' + p) : await c.post('/admin/api' + p, {}); assert.equal(r.status, 404, `${m} ${p}`); assert.equal(r.text, 'Not found'); }
    const k = `${m} ${p}`;
    if (!STAFF_OK.has(k)) assert.equal((m === 'GET' ? await staff.get('/admin/api' + p) : await staff.post('/admin/api' + p, {})).status, 403, 'staff ' + k);
    if (!MGR_OK.has(k)) assert.equal((m === 'GET' ? await mgr.get('/admin/api' + p) : await mgr.post('/admin/api' + p, {})).status, 403, 'manager ' + k);
  }
  for (const f of ['/admin/ai.js', '/admin/promo.js']) { assert.equal((await anon.get(f)).status, 404); assert.equal((await staff.get(f)).status, 404); assert.equal((await C.get(f)).status, 404); }
  for (const p of ['/api/staff/maint-export', '/api/staff/maint-dump', '/api/staff/maint-import', '/api/staff/maint-purge']) assert.equal((await anon.get(p)).status, 404);
  const fake = new Client(env, '10.23.1.2'); fake.jar['__Host-bpa'] = C.jar['__Host-bpc']; assert.equal((await fake.get('/admin/api/me')).status, 404, 'a customer token is not an admin token');
});

test('audit: secrets (Gemini key, Meta token, BharatPe token, backup key, VAPID private key) never appear in any API answer, Excel, backup, backup-export or Gemini prompt', async () => {
  const { env, DB, admin } = await world();
  await admin.post('/admin/api/ai/settings', { key: SECRETS.gemini, team_on: true });
  await admin.post('/admin/api/bharatpe', { merchant_id: '12345678', token: SECRETS.bharatpe });
  await admin.post('/admin/api/ai/meta', { page_id: '102938475610293', token: SECRETS.meta, ig_id: '17841400000000099' });
  const bk = await admin.post('/admin/api/backup-key/new', { confirm: 'NEW' }); assert.equal(bk.status, 200); const BKEY = bk.json.key;
  const A = await signup(env, '9000023103', 'Secret Check');
  const rr = await A.post('/api/requests', body()); assert.equal(rr.status, 200); await admin.post(`/admin/api/requests/${reqId(DB, rr.json.request.ref)}/done`, {});
  await admin.get('/admin/api/push/key');
  const priv = q(DB, `SELECT priv FROM push_keys`)[0]; const vapidD = priv ? JSON.parse(priv.priv).d : 'none-made';
  const texts = [];
  for (const p of ADMIN_GET) texts.push((await admin.get('/admin/api' + p)).text);
  for (const ag of ['ceo', 'report', 'pending', 'support', 'marketing']) texts.push((await admin.post('/admin/api/ai/run', { agent: ag, brief: 'Upto 5% cashback' })).text);
  texts.push((await admin.post('/admin/api/ai/chat', { text: 'aaj koto income holo?' })).text);
  for (const c of ['wallet', 'topups', 'audit', 'promo_uses', 'staff', 'closeday']) texts.push((await admin.get('/admin/api/backup/csv/' + c)).text);
  const ex = await new Client(env, '10.23.2.2').get('/api/backup-export', { authorization: 'Bearer ' + BKEY }); assert.equal(ex.status, 200); texts.push(ex.text);
  for (const p of ['/api/config', '/api/me', '/', '/admin/admin.js', '/admin/ai.js']) texts.push((await (p.startsWith('/admin') ? admin : A).get(p)).text);
  texts.push(...prompts);
  const all = texts.join('\n');
  for (const [k, v] of Object.entries(SECRETS)) assert.ok(!all.includes(v) && !all.includes(v.slice(4, -4)), k + ' leaked');
  assert.ok(!all.includes(BKEY.slice(8)), 'backup key leaked'); assert.ok(!all.includes(vapidD), 'VAPID private key leaked');
  assert.ok(!prompts.some((p) => /\b[6-9]\d{9}\b/.test(p)), 'a full mobile number went to Gemini');
});

test('audit: money races — one UTR used by 6 customers at once, a 1-use promo raced, a double Done and a double top-up approve each succeed exactly once', async () => {
  const { env, DB, admin, staff } = await world();
  const cs = []; for (let i = 0; i < 6; i++) cs.push(await signup(env, '90000231' + (10 + i), 'Race ' + i));
  const U = nextUtr();
  const res = await Promise.all([...cs.map((c) => c.post('/api/requests', body({ utr: U }))), cs[0].post('/api/wallet/topup', { amount: '100', utr: U })]);
  assert.equal(res.filter((r) => r.status === 200).length, 1); assert.equal(q(DB, `SELECT COUNT(*) n FROM utrs WHERE utr=?`, U)[0].n, 1);
  assert.equal((await admin.post('/admin/api/promos', { code: 'ONLY1', kind: 'flat', value: 50, usage_limit: 1, one_per_customer: false, active: true })).status, 200);
  const pr = await Promise.all(cs.map((c) => c.post('/api/requests', body({ promo_code: 'ONLY1' }))));
  assert.equal(pr.filter((r) => r.status === 200).length, 1); assert.equal(q(DB, `SELECT COUNT(*) n FROM promo_uses WHERE status<>'released'`)[0].n, 1);
  const ok = pr.find((r) => r.status === 200); const id = reqId(DB, ok.json.request.ref); const cust = q(DB, 'SELECT customer_id FROM requests WHERE id=?', id)[0].customer_id;
  const dr = await Promise.all([admin.post(`/admin/api/requests/${id}/done`, {}), admin.post(`/admin/api/requests/${id}/done`, {}), staff.post(`/admin/api/requests/${id}/done`, {}), admin.post(`/admin/api/requests/${id}/reject`, { reason: 'x' })]);
  assert.equal(dr.filter((r) => r.status === 200).length, 1);
  assert.equal(q(DB, `SELECT COUNT(*) n FROM wallet_tx WHERE ref=? AND kind='cashback'`, ok.json.request.ref)[0].n <= 1, true);
  assert.equal((await admin.post(`/admin/api/requests/${id}/reject`, { reason: 'late' })).status, 409, 'no Done → Reject');
  const t = await cs[1].post('/api/wallet/topup', { amount: '50', utr: nextUtr() }); assert.equal(t.status, 200);
  const tid = q(DB, 'SELECT id FROM topups ORDER BY id DESC LIMIT 1')[0].id; const before = q(DB, 'SELECT balance FROM customers WHERE id=(SELECT customer_id FROM topups WHERE id=?)', tid)[0].balance;
  const tr = await Promise.all([1, 2, 3].map(() => admin.post(`/admin/api/topups/${tid}/approve`, {}))); assert.equal(tr.filter((r) => r.status === 200).length, 1);
  assert.equal(q(DB, 'SELECT balance FROM customers WHERE id=(SELECT customer_id FROM topups WHERE id=?)', tid)[0].balance, before + 5000);
  assert.equal(q(DB, 'SELECT COUNT(*) n FROM customers WHERE balance<0 OR on_hold<0 OR on_hold>balance')[0].n, 0);
  void cust;
});

test('audit: bad amounts and values are refused (negative, zero, exponent, hex, too many decimals; promo and wallet values)', async () => {
  const { env, DB, admin } = await world();
  const A = await signup(env, '9000023120', 'Amount Check');
  for (const a of ['-5', '0', '0.001', '1e2', '0x64', '99999999', -5, 5.555, 'NaN', null]) assert.equal((await A.post('/api/requests', body({ amount: a }))).status, 400, JSON.stringify(a));
  for (const v of [{ value: -5 }, { value: 0 }, { value: 101, kind: 'pct' }, { value: 'abc' }, { value: 5, max_cashback: '-1' }, { value: 5, usage_limit: -1 }])
    assert.equal((await admin.post('/admin/api/promos', { code: 'BAD' + Math.floor(Math.random() * 1e6), kind: 'flat', active: true, ...v })).status, 400, JSON.stringify(v));
  const cid = q(DB, `SELECT id FROM customers WHERE mobile='9000023120'`)[0].id;
  for (const b of [{ amount: '-50', kind: 'add' }, { amount: '0', kind: 'add' }]) assert.equal((await admin.post(`/admin/api/customers/${cid}/wallet`, { reason: 't', ...b })).status, 400);
  assert.equal((await admin.post(`/admin/api/customers/${cid}/wallet`, { amount: '10', kind: 'deduct', reason: 't' })).status, 409, 'never below zero');
  const r = await A.post('/api/requests', body({ amount: '200' })); const id = reqId(DB, r.json.request.ref);
  for (const b of [{ cashback: '-5' }, { cashback: '500' }, { earned: '-500' }, { cashback: '1e2' }]) assert.equal((await admin.post(`/admin/api/requests/${id}/done`, b)).status, 400, JSON.stringify(b));
});

test('audit: cross-site writes are refused (foreign Origin, null Origin, cross-site fetch, sibling *.sites.tab.bot), no CORS headers', async () => {
  const { admin } = await world();
  for (const h of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { origin: 'https://evil.sites.tab.bot' }])
    assert.equal((await admin.req('POST', '/admin/api/settings', { app_name: 'X' }, h)).status, 403, JSON.stringify(h));
  const r = await admin.req('GET', '/admin/api/settings', undefined, { origin: 'https://evil.example' }); assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal((await admin.req('OPTIONS', '/admin/api/settings')).status, 404);
});
