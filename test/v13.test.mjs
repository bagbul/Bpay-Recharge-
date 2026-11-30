// v13: BharatPe auto-check. All BharatPe answers are mocked (shape from the research notes); no real token exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const W = mod._internals;
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.SECRET-BHARATPE-TOKEN-xyz.Q7w9';
const MID = '41290713';
const subtle = crypto.webcrypto.subtle;
const b64u = (b) => Buffer.from(b).toString('base64url');
async function phone() {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey)); const auth = crypto.randomBytes(16);
  return { kp, pub, auth, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/bp-' + crypto.randomBytes(6).toString('hex'), keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}
// independent RFC 8291 decryptor, as in the v12 tests
async function decrypt(ph, body) {
  body = new Uint8Array(body);
  const salt = body.slice(0, 16); const idlen = body[20]; const asPub = body.slice(21, 21 + idlen); const ct = body.slice(21 + idlen);
  const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = Buffer.from(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ph.kp.privateKey, 256));
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, ph.auth, Buffer.concat([Buffer.from('WebPush: info\0'), ph.pub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(Buffer.from(ct.slice(-16)));
  let pt = Buffer.concat([d.update(Buffer.from(ct.slice(0, -16))), d.final()]); let i = pt.length - 1; while (i >= 0 && pt[i] === 0) i--; return pt.slice(0, i).toString('utf8');
}
async function bpAlerts(ph) { let n = 0; for (const p of pushCalls) if (p.url === ph.sub.endpoint && p.init.body && (await decrypt(ph, p.init.body)).includes('BharatPe token expired, paste new token')) n++; return n; }
const txn = (utr, amount, extra = {}) => ({ type: 'PAYMENT_RECV', status: 'SUCCESS', amount, paymentTimestamp: Date.now() - 5 * 60e3, bankReferenceNo: utr, payerVpa: 'cust@okaxis', payerName: 'Test Payer', payerHandle: 'okaxis', ...extra });
// mock BharatPe: answer(url, init) -> { status, body }
function mockBp(answer) {
  const calls = [];
  W.setBpFetch(async (url, init) => { calls.push({ url, init }); const a = await answer(url, init); return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } }); });
  return calls;
}
const okList = (list) => () => ({ status: 200, body: { status: true, message: 'SUCCESS', data: { transactions: list() } } });
const pushCalls = [];
W.setPushFetch(async (url, init) => { pushCalls.push({ url, init }); return new Response(null, { status: 201 }); });
function fakeR2() {
  const m = new Map();
  return { m, async put(key, body, opts = {}) { m.set(key, { body: String(body), size: Buffer.byteLength(String(body)), uploaded: new Date(), customMetadata: opts.customMetadata || {} }); },
    async get(key) { const o = m.get(key); return o ? { size: o.size, text: async () => o.body } : null; },
    async list({ prefix = '' } = {}) { return { truncated: false, objects: [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.size, uploaded: o.uploaded, customMetadata: o.customMetadata })) }; },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); } };
}
async function setup({ addMoney = true } = {}) {
  const { env, DB } = await freshEnv(); env.__pushJobs = []; env.__bpJobs = []; env.BACKUPS = fakeR2(); W.resetSnapshotMemo();
  const admin = await adminLogin(env);
  if (addMoney) await admin.post('/admin/api/settings', { add_money_enabled: true });
  const flush = async () => { for (let i = 0; i < 5; i++) { while (env.__bpJobs.length) await env.__bpJobs.shift(); while (env.__pushJobs.length) await env.__pushJobs.shift(); } };
  return { env, DB, admin, flush };
}
async function connect(admin, on = true) {
  const s = await admin.post('/admin/api/bharatpe', { merchant_id: MID, token: TOKEN }); assert.equal(s.status, 200, s.text);
  if (on) { const t = await admin.post('/admin/api/bharatpe/toggle', { enabled: true }); assert.equal(t.status, 200, t.text); }
}
const submitReq = (c, utr, amount = '299') => c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876541234', amount, utr });
const audits = (DB, a) => DB.raw.prepare(`SELECT * FROM audit WHERE action=?`).all(a);
const bpRow = (DB, ref) => DB.raw.prepare(`SELECT * FROM bp_checks WHERE ref=?`).get(ref);

test('v13 match logic: same UTR, exact amount, SUCCESS, incoming, at most ~48 h old', () => {
  const now = Date.now(); const U = '512345678901';
  const m = (list, amount = 29900) => W.bpMatch(list, { utr: U, amount }, now);
  assert.ok(m([txn(U, 299)]), 'number amount');
  assert.ok(m([txn(U, '299.00')]), 'string amount');
  assert.ok(m([txn(U, 299, { paymentTimestamp: Math.floor((now - 3600e3) / 1000) })]), 'timestamp in seconds');
  assert.equal(m([txn('512345678902', 299)]), null, 'other UTR');
  assert.equal(m([txn(U, 298.99)]), null, 'amount 1 paisa short');
  assert.equal(m([txn(U, 300)]), null, 'amount higher');
  assert.equal(m([txn(U, 299)], 29800), null, 'request amount differs');
  for (const st of ['FAILED', 'PENDING', '', undefined]) assert.equal(m([txn(U, 299, { status: st })]), null, 'status ' + st);
  assert.equal(m([txn(U, 299, { type: 'REFUND' })]), null, 'not an incoming payment');
  assert.equal(m([txn(U, 299, { paymentTimestamp: now - 49 * 3600e3 })]), null, 'older than 48 h');
  assert.ok(m([txn(U, 299, { paymentTimestamp: now - 47 * 3600e3 })]), '47 h is fine');
  assert.equal(m([txn(U, 299, { paymentTimestamp: undefined })]), null, 'no time = no match');
  assert.equal(m([txn(U, 299, { paymentTimestamp: now + 3600e3 })]), null, 'future time');
  assert.equal(m([{ ...txn(U, 299), bankReferenceNo: ' ' + U + ' ' }]).bankReferenceNo.trim(), U, 'spaces around the UTR are ignored');
  assert.equal(W.bpMatch([txn(U, 299)], { utr: 'abc', amount: 29900 }, now), null);
  assert.equal(W.bpMatch('nope', { utr: U, amount: 29900 }, now), null);
  // picks the right one among many
  assert.equal(m([txn(U, 199), txn('999999999999', 299), txn(U, 299, { payerName: 'Right' })]).payerName, 'Right');
});

test('v13 settings endpoints: owner only, 404 logged out / customer; token is write-only (never in any response, backup, Excel or audit)', async () => {
  const { env, DB, admin } = await setup();
  const anon = new Client(env, '10.13.0.1'); const cust = await signup(env, '9000013001', 'Cust');
  for (const [m, p] of [['GET', '/admin/api/bharatpe'], ['POST', '/admin/api/bharatpe'], ['POST', '/admin/api/bharatpe/toggle'], ['POST', '/admin/api/bharatpe/test']]) {
    assert.ok([401, 404].includes((await anon.req(m, p, m === 'POST' ? { token: TOKEN } : undefined)).status), 'logged out ' + p);
    assert.ok([401, 404].includes((await cust.req(m, p, m === 'POST' ? { token: TOKEN } : undefined)).status), 'customer ' + p);
  }
  assert.ok([401, 404].includes((await anon.get('/api/bharatpe')).status));
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM settings WHERE k LIKE 'bharatpe_%'`).get().n, 0, 'nothing saved by them');
  // bad input refused
  assert.equal((await admin.post('/admin/api/bharatpe', { merchant_id: 'x y;drop' })).status, 400);
  assert.equal((await admin.post('/admin/api/bharatpe', { token: 'short' })).status, 400);
  assert.equal((await admin.post('/admin/api/bharatpe/toggle', { enabled: true })).status, 400, 'cannot turn on before saving');
  const s = await admin.post('/admin/api/bharatpe', { merchant_id: MID, token: 'token: ' + TOKEN }); assert.equal(s.status, 200, s.text);
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='bharatpe_token'`).get().v, TOKEN, 'stored (a pasted "token:" prefix is removed)');
  const g = await admin.get('/admin/api/bharatpe');
  assert.deepEqual({ ...g.json.bharatpe, last_test: null }, { merchant_id: MID, token_saved: true, token_last4: TOKEN.slice(-4), enabled: false, state: '', state_at: '', last_test: null });
  mockBp(okList(() => [txn('512000000001', 10)]));
  await admin.post('/admin/api/bharatpe/toggle', { enabled: true });
  const t = await admin.post('/admin/api/bharatpe/test', {}); assert.equal(t.json.result, 'ok'); assert.equal(t.json.count, 1);
  // the token's body (anything beyond the last 4) appears nowhere
  const needle = TOKEN.slice(0, -4);
  const key = (await admin.post('/admin/api/backup-key/new', { confirm: 'NEW' })).json.key;
  const texts = [s.text, g.text, t.text];
  for (const p of ['/admin/api/settings', '/admin/api/me', '/admin/api/queue', '/admin/api/audit', '/admin/api/backup/full', '/admin/api/bharatpe']) texts.push((await admin.get(p)).text);
  for (const w of ['audit', 'cashbook', 'closeday', 'customers', 'happy_hours', 'income', 'plans', 'promo_uses', 'promos', 'provider', 'rates', 'requests', 'saved_numbers', 'staff', 'templates', 'tickets', 'topups', 'wallet']) texts.push((await admin.get('/admin/api/backup/csv/' + w)).text);
  const be = await anon.get('/api/backup-export', { authorization: 'Bearer ' + key }); assert.equal(be.status, 200, be.text); texts.push(be.text); for (const [, o] of env.BACKUPS.m) texts.push(o.body);
  texts.push(JSON.stringify(await W.makeBackup(env.DB)));
  texts.push((await cust.get('/api/config')).text, (await cust.get('/api/me')).text);
  for (const x of texts) assert.ok(!x.includes(needle), 'token leaked: ' + x.slice(0, 80));
  const bk = JSON.parse(be.text); assert.ok(!bk.tables.settings.some((r) => /^bharatpe_/.test(r.k)), 'no bharatpe_* settings in the backup at all');
  assert.ok(!JSON.stringify(DB.raw.prepare(`SELECT * FROM audit`).all()).includes(needle), 'audit log has no token');
  for (const a of ['bharatpe.save', 'bharatpe.toggle', 'bharatpe.test']) assert.equal(audits(DB, a).length, 1, a);
  // restore keeps the saved token and ignores a bharatpe_token inside a file
  bk.tables.settings.push({ k: 'bharatpe_token', v: 'INJECTED-TOKEN-FROM-FILE-1234567' }, { k: 'bharatpe_enabled', v: '0' });
  const rs = await admin.post('/admin/api/restore', { backup: bk, confirm: 'RESTORE' }); assert.equal(rs.status, 200, rs.text);
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='bharatpe_token'`).get().v, TOKEN);
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='bharatpe_enabled'`).get().v, '1');
});

test('v13 OFF = no BharatPe calls at all (token saved but switch off)', async () => {
  const { env, DB, admin, flush } = await setup();
  const calls = mockBp(okList(() => []));
  await connect(admin, false);
  const c = await signup(env, '9000013002', 'Off');
  assert.equal((await submitReq(c, nextUtr())).status, 200);
  assert.equal((await c.post('/api/wallet/topup', { amount: '100', utr: nextUtr() })).status, 200);
  await admin.get('/admin/api/queue'); await flush();
  assert.equal(calls.length, 0); assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM bp_checks`).get().n, 0);
  // and nothing saved at all: also no calls
  const e2 = await setup(); const c2 = await signup(e2.env, '9000013003', 'None');
  await submitReq(c2, nextUtr()); await e2.admin.get('/admin/api/queue'); await e2.flush(); assert.equal(calls.length, 0);
});

test('v13 recharge: a BharatPe match marks "Payment verified" but NEVER makes it Done (no cashback until a person presses Done)', async () => {
  const { env, DB, admin, flush } = await setup();
  const utr = nextUtr(); let list = [];
  const calls = mockBp(okList(() => list));
  await connect(admin);
  list = [txn(utr, 299)];
  const c = await signup(env, '9000013004', 'Rina');
  const r = await submitReq(c, utr); assert.equal(r.status, 200, r.text); const ref = r.json.request.ref;
  await flush();
  assert.equal(calls.length, 1);
  const u = new URL(calls[0].url);
  assert.equal(u.origin + u.pathname, 'https://payments-tesseract.bharatpe.in/api/v1/merchant/transactions');
  assert.equal(u.searchParams.get('module'), 'PAYMENT_QR'); assert.equal(u.searchParams.get('merchantId'), MID);
  const ist = (ms) => new Date(ms + 330 * 60e3).toISOString().slice(0, 10);
  assert.equal(u.searchParams.get('eDate'), ist(Date.now())); assert.equal(u.searchParams.get('sDate'), ist(Date.now() - 2 * 86400e3));
  assert.equal(calls[0].init.headers.token, TOKEN); assert.match(calls[0].init.headers['user-agent'], /Mozilla/);
  const row = DB.raw.prepare(`SELECT * FROM requests WHERE ref=?`).get(ref);
  assert.equal(row.status, 'pending'); assert.equal(row.cashback, 0); assert.equal(row.done_at, null);
  assert.equal(bpRow(DB, ref).result, 'verified');
  assert.equal(DB.raw.prepare(`SELECT balance FROM customers WHERE mobile='9000013004'`).get().balance, 0);
  assert.equal(audits(DB, 'request.done').length, 0);
  const v = audits(DB, 'request.payment_verified'); assert.equal(v.length, 1); assert.match(v[0].after, /auto \(BharatPe\)/);
  const q = await admin.get('/admin/api/queue'); assert.equal(q.json.requests.find((x) => x.ref === ref).bp, 'verified');
  assert.equal((await c.get('/api/me')).text.includes('bp_checks'), false);
  // re-checks never touch a verified one, and Done still works by hand
  await flush(); assert.equal(calls.length, 1);
  const done = await admin.post(`/admin/api/requests/${row.id}/done`, {}); assert.equal(done.status, 200, done.text);
  assert.equal(DB.raw.prepare(`SELECT status FROM requests WHERE ref=?`).get(ref).status, 'success');
  // amount must be the UPI part exactly: a wrong amount stays manual with "not found yet"
  const utr2 = nextUtr(); list = [txn(utr2, 199)];
  const r2 = await submitReq(c, utr2); await flush();
  assert.equal(bpRow(DB, r2.json.request.ref).result, 'not_found');
  assert.equal((await admin.get('/admin/api/queue')).json.requests.find((x) => x.ref === r2.json.request.ref).bp, 'not_found');
});

test('v13 add-money: a match is approved through the owner path (wallet rules, wallet_tx, audit "auto-approved by BharatPe check")', async () => {
  const { env, DB, admin, flush } = await setup();
  let list = []; mockBp(okList(() => list)); await connect(admin);
  const c = await signup(env, '9000013005', 'Moni');
  const utr = nextUtr(); list = [txn(utr, '150.00')];
  const t = await c.post('/api/wallet/topup', { amount: '150', utr }); assert.equal(t.status, 200, t.text);
  await flush();
  const tp = DB.raw.prepare(`SELECT * FROM topups WHERE ref=?`).get(t.json.ref);
  assert.equal(tp.status, 'approved'); assert.equal(tp.done_by, 'BharatPe check (auto)');
  assert.equal(DB.raw.prepare(`SELECT balance FROM customers WHERE mobile='9000013005'`).get().balance, 15000);
  const tx = DB.raw.prepare(`SELECT * FROM wallet_tx WHERE ref=?`).all(t.json.ref); assert.equal(tx.length, 1); assert.equal(tx[0].amount, 15000); assert.equal(tx[0].balance_after, 15000);
  const a = audits(DB, 'topup.approve'); assert.equal(a.length, 1); assert.match(a[0].after, /auto-approved by BharatPe check/);
  // the owner pressing Approve afterwards is refused (already handled), so it can never be credited twice
  assert.equal((await admin.post(`/admin/api/topups/${tp.id}/approve`, {})).status, 409);
  await admin.get('/admin/api/queue'); await flush();
  assert.equal(DB.raw.prepare(`SELECT balance FROM customers WHERE mobile='9000013005'`).get().balance, 15000);
  // the same UTR can never be used again, match or not
  assert.equal((await c.post('/api/wallet/topup', { amount: '150', utr })).status, 409);
  assert.equal((await submitReq(c, utr, '150')).status, 409);
  // wrong amount -> stays pending (manual), no money
  const utr2 = nextUtr(); list = [txn(utr2, 99)];
  const t2 = await c.post('/api/wallet/topup', { amount: '100', utr: utr2 }); await flush();
  assert.equal(DB.raw.prepare(`SELECT status FROM topups WHERE ref=?`).get(t2.json.ref).status, 'pending');
  assert.equal(DB.raw.prepare(`SELECT balance FROM customers WHERE mobile='9000013005'`).get().balance, 15000);
  // a blocked customer is never auto-credited (left for the owner)
  const utr3 = nextUtr(); list = [txn(utr3, 100)];
  const t3 = await c.post('/api/wallet/topup', { amount: '100', utr: utr3 });
  DB.raw.prepare(`UPDATE customers SET status='blocked' WHERE mobile='9000013005'`).run();
  await flush();
  assert.equal(DB.raw.prepare(`SELECT status FROM topups WHERE ref=?`).get(t3.json.ref).status, 'pending');
  assert.equal(bpRow(DB, t3.json.ref).result, 'verified');
  assert.equal(DB.raw.prepare(`SELECT balance FROM customers WHERE mobile='9000013005'`).get().balance, 15000);
});

test('v13 a match can never bypass UTR uniqueness: only the item that owns the UTR in utrs is checked', async () => {
  const { env, DB, admin, flush } = await setup();
  let list = []; const calls = mockBp(okList(() => list)); await connect(admin);
  const c = await signup(env, '9000013006', 'Uniq');
  const utr = nextUtr(); list = [txn(utr, 120)];
  const t = await c.post('/api/wallet/topup', { amount: '120', utr }); await flush();
  assert.equal(DB.raw.prepare(`SELECT status FROM topups WHERE ref=?`).get(t.json.ref).status, 'approved');
  // a second row with the same UTR is impossible (UNIQUE), so a match can only ever land on one item
  assert.throws(() => DB.raw.prepare(`INSERT INTO topups (ref,customer_id,amount,utr,status,created_at,updated_at) VALUES ('TFORGED',1,12000,?, 'pending', ?, ?)`).run(utr, new Date().toISOString(), new Date().toISOString()), /UNIQUE/);
  // a pending item whose UTR is not reserved for it in utrs is never checked (and never credited)
  const u2 = nextUtr(); list = [txn(u2, 130)];
  const S = { bharatpe_enabled: '1', bharatpe_merchant_id: MID, bharatpe_token: TOKEN };
  DB.raw.prepare(`UPDATE settings SET v='0' WHERE k='bharatpe_enabled'`).run();
  const t2 = await c.post('/api/wallet/topup', { amount: '130', utr: u2 }); await flush();
  DB.raw.prepare(`UPDATE utrs SET ref='SOMEONE-ELSE' WHERE utr=?`).run(u2);
  const n = calls.length;
  assert.equal((await W.bpCheck(env.DB, { ip: 't', ua: 't' }, S, [{ kind: 'topup', ref: t2.json.ref }])).checked, 0);
  assert.equal((await W.bpCheck(env.DB, { ip: 't', ua: 't' }, S, [{ kind: 'request', ref: t.json.ref }])).checked, 0, 'wrong kind');
  assert.equal(calls.length, n); assert.equal(DB.raw.prepare(`SELECT status FROM topups WHERE ref=?`).get(t2.json.ref).status, 'pending');
});

test('v13 401 = token expired: manual fallback, no customer error, recorded once, ONE push to the owner, then no more calls until a new token', async () => {
  const { env, DB, admin, flush } = await setup();
  const ph = await phone(); assert.equal((await admin.post('/admin/api/push/subscribe', ph.sub)).status, 200);
  pushCalls.length = 0;
  const calls = mockBp(() => ({ status: 401, body: { responseCode: '401', responseMessage: 'Unauthorized access or invalid token', status: 'Unauthorized' } }));
  await connect(admin);
  const c = await signup(env, '9000013007', 'Exp');
  const r = await submitReq(c, nextUtr()); assert.equal(r.status, 200, 'customer sees no error'); assert.ok(!/bharat/i.test(r.text));
  await flush();
  const t = await c.post('/api/wallet/topup', { amount: '100', utr: nextUtr() }); assert.equal(t.status, 200); assert.ok(!/bharat/i.test(t.text));
  await flush();
  assert.equal(calls.length, 1, 'after the first 401, no more calls');
  assert.equal(DB.raw.prepare(`SELECT status FROM requests WHERE ref=?`).get(r.json.request.ref).status, 'pending');
  assert.equal(DB.raw.prepare(`SELECT status FROM topups WHERE ref=?`).get(t.json.ref).status, 'pending');
  const ex = audits(DB, 'bharatpe.token_expired'); assert.equal(ex.length, 1); assert.match(ex[0].after, /BharatPe token expired/); assert.ok(!ex[0].after.includes(TOKEN.slice(0, 20)));
  assert.equal(await bpAlerts(ph), 1, 'one alert');
  assert.equal((await admin.get('/admin/api/bharatpe')).json.bharatpe.state, 'expired');
  // more submits / Pending opens: still no calls and no second alert
  await submitReq(c, nextUtr()); await admin.get('/admin/api/queue'); await flush();
  assert.equal(calls.length, 1); assert.equal(await bpAlerts(ph), 1); assert.equal(audits(DB, 'bharatpe.token_expired').length, 1);
  // an alert is never sent twice within 6 h, even if it expires again right after a new token
  await admin.post('/admin/api/bharatpe', { token: TOKEN + 'NEW' });
  await submitReq(c, nextUtr()); await flush();
  assert.equal(calls.length, 2);
  // a new token resets the 6 h gate, so this new expiry alerts once more
  assert.equal(await bpAlerts(ph), 2); assert.equal(audits(DB, 'bharatpe.token_expired').length, 2);
  // the 6 h gate itself: a second expiry with the gate still closed sends nothing
  DB.raw.prepare(`UPDATE settings SET v='' WHERE k='bharatpe_state'`).run();
  await submitReq(c, nextUtr()); await flush(); assert.equal(calls.length, 3); assert.equal(await bpAlerts(ph), 2, 'not twice within 6 h');
  // Test shows "expired" and never pushes
  const tt = await admin.post('/admin/api/bharatpe/test', {}); assert.equal(tt.json.result, 'expired'); await flush(); assert.equal(await bpAlerts(ph), 2);
});

test('v13 two checks hitting 401 at the same moment record "expired" once and alert once', async () => {
  const { env, DB, admin, flush } = await setup();
  const ph = await phone(); await admin.post('/admin/api/push/subscribe', ph.sub); pushCalls.length = 0;
  mockBp(() => ({ status: 401, body: {} })); await connect(admin);
  const c = await signup(env, '9000013010', 'Twin');
  const [a, b] = await Promise.all([submitReq(c, nextUtr()), c.post('/api/wallet/topup', { amount: '100', utr: nextUtr() })]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  await flush();
  assert.equal(audits(DB, 'bharatpe.token_expired').length, 1); assert.equal(await bpAlerts(ph), 1);
});

test('v13 errors and timeouts fall back to manual silently; 403 counts as expired; garbage answers are errors', async () => {
  const { env, DB, admin, flush } = await setup();
  let mode = '500';
  const calls = mockBp(async () => {
    if (mode === 'hang') return new Promise(() => {});
    if (mode === '403') return { status: 403, body: {} };
    if (mode === 'weird') return { status: 200, body: { status: false, message: 'FAILED' } };
    return { status: 500, body: { err: 1 } };
  });
  await connect(admin);
  const c = await signup(env, '9000013008', 'Err');
  const r1 = await submitReq(c, nextUtr()); assert.equal(r1.status, 200); await flush();
  assert.equal(bpRow(DB, r1.json.request.ref).result, 'error');
  assert.equal((await admin.get('/admin/api/bharatpe')).json.bharatpe.state, 'error');
  mode = 'weird'; const r2 = await submitReq(c, nextUtr()); await flush(); assert.equal(bpRow(DB, r2.json.request.ref).result, 'error');
  mode = 'hang'; const t0 = Date.now(); const r3 = await submitReq(c, nextUtr()); assert.equal(r3.status, 200); assert.ok(Date.now() - t0 < 3000, 'submit never waits for BharatPe');
  await flush(); assert.ok(Date.now() - t0 >= 5900 && Date.now() - t0 < 9000, 'gave up after 6 s'); assert.equal(bpRow(DB, r3.json.request.ref).result, 'error');
  assert.equal(DB.raw.prepare(`SELECT status FROM requests WHERE ref=?`).get(r3.json.request.ref).status, 'pending');
  mode = '403'; await submitReq(c, nextUtr()); await flush();
  assert.equal((await admin.get('/admin/api/bharatpe')).json.bharatpe.state, 'expired');
  assert.equal(calls.length, 4);
});

test('v13 rate limits: 1 call per 20 s per request, 60 calls per hour in total; lazy re-check at most twice, once a minute, under 15 min', async () => {
  const { env, DB, admin, flush } = await setup();
  let list = []; const calls = mockBp(okList(() => list)); await connect(admin);
  const c = await signup(env, '9000013009', 'Rate');
  const utr = nextUtr();
  const r = await submitReq(c, utr); await flush(); const ref = r.json.request.ref;
  assert.equal(calls.length, 1); assert.equal(bpRow(DB, ref).result, 'not_found');
  const S = { bharatpe_enabled: '1', bharatpe_merchant_id: MID, bharatpe_token: TOKEN };
  // within 20 s: refused per request
  assert.equal((await W.bpCheck(env.DB, { ip: 't', ua: 't' }, S, [{ kind: 'request', ref }])).checked, 0); assert.equal(calls.length, 1);
  // opening Pending within a minute: no re-check
  await admin.get('/admin/api/queue'); await flush(); assert.equal(calls.length, 1);
  // a minute later the payment shows up in BharatPe -> the lazy re-check verifies it
  list = [txn(utr, 299)];
  DB.raw.prepare(`UPDATE bp_checks SET last_at=last_at-61000`).run(); DB.raw.prepare(`DELETE FROM rate WHERE k='bp:sweep'`).run(); W.resetBpMemo();
  const q1 = await admin.get('/admin/api/queue'); await flush();
  assert.equal(calls.length, 2); assert.equal(bpRow(DB, ref).result, 'verified'); assert.equal(bpRow(DB, ref).tries, 2);
  // never more than 2 re-checks (3 tries in all)
  list = []; const u2 = nextUtr(); const r2 = await submitReq(c, u2); await flush(); const ref2 = r2.json.request.ref;
  for (let i = 0; i < 4; i++) { DB.raw.prepare(`UPDATE bp_checks SET last_at=last_at-61000 WHERE ref=?`).run(ref2); DB.raw.prepare(`DELETE FROM rate WHERE k='bp:sweep'`).run(); W.resetBpMemo(); await admin.get('/admin/api/queue'); await flush(); }
  assert.equal(bpRow(DB, ref2).tries, 3); assert.equal(bpRow(DB, ref2).result, 'not_found');
  // older than 15 minutes: not re-checked
  const u3 = nextUtr(); const r3 = await submitReq(c, u3); await flush(); const ref3 = r3.json.request.ref; const before = calls.length;
  DB.raw.prepare(`UPDATE bp_checks SET created_at=?, last_at=last_at-61000 WHERE ref=?`).run(new Date(Date.now() - 16 * 60e3).toISOString(), ref3); DB.raw.prepare(`DELETE FROM rate WHERE k='bp:sweep'`).run(); W.resetBpMemo();
  await admin.get('/admin/api/queue'); await flush(); assert.equal(calls.length, before); assert.equal(bpRow(DB, ref3).tries, 1);
  // hourly cap: 60 calls in the last hour -> no call, the item stays manual and its try is given back
  const now = Date.now(); for (let i = 0; i < 60; i++) DB.raw.prepare(`INSERT INTO rate (k, ts) VALUES ('bp:call', ?)`).run(now - i * 1000);
  W.resetBpMemo(); const n = calls.length;
  const r4 = await submitReq(c, nextUtr()); assert.equal(r4.status, 200); await flush();
  assert.equal(calls.length, n); assert.equal(bpRow(DB, r4.json.request.ref).tries, 0); assert.equal(DB.raw.prepare(`SELECT status FROM requests WHERE ref=?`).get(r4.json.request.ref).status, 'pending');
});
