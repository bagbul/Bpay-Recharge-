// v6: "My Lapu commission" on the Provider balance screen — same operators.commission / comm_type, owner only.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-6', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-6', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
const op = (DB, code) => ({ ...DB.raw.prepare('SELECT commission, comm_type, cust_comm, cust_type FROM operators WHERE code=?').get(code) });
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;

test('lapu commission: GET /provider lists Jio, Airtel, Vi, BSNL with My commission only; save validates on the server', async () => {
  const { env, DB } = await freshEnv(); const admin = await adminLogin(env);
  await admin.post('/admin/api/operators', { code: 'JIO', cust_comm: 1, cust_type: 'pct' });
  const d = (await admin.get('/admin/api/provider')).json;
  assert.deepEqual(d.lapu_operators.slice(0, 4).map((o) => o.code), ['JIO', 'AIRTEL', 'VI', 'BSNL']);
  assert.ok(d.lapu_operators.every((o) => o.cust_comm === undefined && o.cust_type === undefined), 'no customer cashback on this card');
  assert.equal(d.flat_max, 10000);
  const before = { JIO: op(DB, 'JIO'), AIRTEL: op(DB, 'AIRTEL') };
  for (const [rates, why] of [
    [[{ code: 'JIO', commission: '101', comm_type: 'pct' }], '% over 100'],
    [[{ code: 'JIO', commission: '-1', comm_type: 'pct' }], 'negative'],
    [[{ code: 'JIO', commission: 'abc', comm_type: 'pct' }], 'not a number'],
    [[{ code: 'JIO', commission: '', comm_type: 'pct' }], 'empty'],
    [[{ code: 'JIO', commission: '10001', comm_type: 'flat' }], 'flat over max amount'],
    [[{ code: 'JIO', commission: '2', comm_type: 'bogus' }], 'bad type'],
    [[{ code: 'TATAPLAY', commission: '2', comm_type: 'pct' }], 'not a recharge operator'],
    [[{ code: 'NOPE', commission: '2', comm_type: 'pct' }], 'unknown operator'],
    [[{ code: 'AIRTEL', commission: '2', comm_type: 'pct' }, { code: 'JIO', commission: '500', comm_type: 'pct' }], 'one bad row refuses all'],
    [[], 'nothing'],
  ]) assert.equal((await admin.post('/admin/api/provider/commission', { rates })).status, 400, why);
  assert.deepEqual({ JIO: op(DB, 'JIO'), AIRTEL: op(DB, 'AIRTEL') }, before, 'refused saves change nothing');
  const ok = await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '2.75', comm_type: 'flat' }, { code: 'VI', commission: '0', comm_type: 'pct' }] });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(op(DB, 'JIO'), { commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' }, 'cashback untouched');
  assert.equal(op(DB, 'AIRTEL').commission, 2.75); assert.equal(op(DB, 'AIRTEL').comm_type, 'flat');
  assert.equal((await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '100', comm_type: 'pct' }, { code: 'BSNL', commission: '10000', comm_type: 'flat' }] })).status, 200, 'bounds are inclusive');
  // the same number shows in Services & rates (no second commission)
  const cat = (await admin.get('/admin/api/catalog')).json; assert.equal(cat.operators.find((o) => o.code === 'JIO').commission, 100);
  // and it rides the backup like every operator row
  const full = (await admin.get('/admin/api/backup/full')).json; assert.equal(full.tables.operators.find((o) => o.code === 'BSNL').commission, 10000);
});

test('lapu commission: every change is audit-logged with before and after', async () => {
  const { env, DB } = await freshEnv(); const admin = await adminLogin(env);
  const was = op(DB, 'JIO');
  assert.equal((await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '2.5', comm_type: 'pct' }, { code: 'AIRTEL', commission: String(op(DB, 'AIRTEL').commission), comm_type: op(DB, 'AIRTEL').comm_type }] })).status, 200);
  const rows = DB.raw.prepare(`SELECT * FROM audit WHERE action='operator.commission'`).all();
  assert.equal(rows.length, 1, 'only the changed operator is logged');
  assert.equal(rows[0].target, 'operator JIO'); assert.match(rows[0].actor, /^admin/);
  assert.deepEqual(JSON.parse(rows[0].before), { commission: was.commission, comm_type: was.comm_type, from: 'provider balance' });
  assert.deepEqual(JSON.parse(rows[0].after), { commission: 2.5, comm_type: 'pct', from: 'provider balance' });
  assert.ok(rows[0].ip);
  // refused saves write nothing to the audit as a change
  await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '900', comm_type: 'pct' }] });
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='operator.commission'`).get().n, 1);
});

test('lapu commission: staff and manager get 403 and see no commission; logged out gets 404', async () => {
  const { env, DB } = await freshEnv(); mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(env); assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  const was = op(DB, 'JIO'); let n = 1;
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const c = new Client(env, '10.66.0.' + (n++)); const r = await c.post('/api/auth/firebase', { idToken: tok({ email }) }); assert.equal(r.json.staff, true, email);
    assert.equal((await c.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '50', comm_type: 'pct' }] })).status, 403, email);
    assert.equal((await c.get('/admin/api/provider')).status, 403, email);
  }
  const anon = new Client(env, '10.66.1.1');
  assert.equal((await anon.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '50', comm_type: 'pct' }] })).status, 404);
  assert.deepEqual(op(DB, 'JIO'), was);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='operator.commission'`).get().n, 0);
});

test('lapu commission: the provider balance deduction on Done uses the value saved here', async () => {
  const { env, DB } = await freshEnv(); const admin = await adminLogin(env);
  assert.equal((await admin.post('/admin/api/provider/set', { balance: '1000' })).status, 200);
  assert.equal((await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '5', comm_type: 'flat' }] })).status, 200);
  const A = await signup(env, '9000006001', 'Asha');
  const r1 = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '100', utr: nextUtr() });
  assert.equal(r1.status, 200, r1.text);
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, r1.json.request.ref)}/done`, {})).status, 200);
  let pv = (await admin.get('/admin/api/provider')).json; assert.equal(pv.balance, 90300, '₹1000 − (₹100 − 3%) = ₹903');
  const r2 = await A.post('/api/requests', { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9876543211', amount: '200', utr: nextUtr() });
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, r2.json.request.ref)}/done`, {})).status, 200);
  pv = (await admin.get('/admin/api/provider')).json; assert.equal(pv.balance, 90300 - 19500, '₹903 − (₹200 − ₹5 flat) = ₹708');
  assert.equal(DB.raw.prepare(`SELECT earned FROM requests WHERE ref=?`).get(r1.json.request.ref).earned, 300);
});

test('my income: totals for a day match the Close-day report, include offer/promo cashback, and are owner only', async () => {
  const { env, DB } = await freshEnv(); mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(env); assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '4', comm_type: 'flat' }] });
  await admin.post('/admin/api/operators', { code: 'JIO', cust_comm: 1, cust_type: 'pct' });
  const A = await signup(env, '9000006101', 'Bina');
  const refs = [];
  for (const [operator, amount, account] of [['JIO', '100', '9876500001'], ['JIO', '299', '9876500002'], ['AIRTEL', '155', '9876500003'], ['AIRTEL', '50', '9876500004']]) {
    const r = await A.post('/api/requests', { service: 'mobile', operator, circle: 'West Bengal', account, amount, utr: nextUtr() }); assert.equal(r.status, 200, r.text); refs.push(r.json.request.ref);
  }
  for (const ref of refs.slice(0, 3)) assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, ref)}/done`, {})).status, 200);
  // one with a hand-edited cashback (an offer/promo top-up stored on the request) and one rejected
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, refs[3])}/reject`, { reason: 'Duplicate request' })).status, 200);
  const today = DB.raw.prepare(`SELECT date(done_at,'+330 minutes') d FROM requests WHERE status='success' LIMIT 1`).get().d;
  DB.raw.prepare(`UPDATE requests SET cashback = cashback + 500, offer_cashback = 500 WHERE ref=?`).run(refs[1]);
  assert.equal((await admin.post('/admin/api/cashbook', { kind: 'expense', amount: '40', note: 'Tea', date: today })).status, 200);
  assert.equal((await admin.post('/admin/api/cashbook', { kind: 'income', amount: '15', note: 'Xerox', date: today })).status, 200);
  const inc = (await admin.get(`/admin/api/income?from=${today}&to=${today}`)).json.totals;
  const cd = (await admin.get(`/admin/api/closeday?date=${today}`)).json.report;
  assert.equal(inc.count, cd.done.count); assert.equal(inc.volume, cd.done.volume); assert.equal(inc.earned, cd.done.earned);
  assert.equal(inc.cashback, cd.done.cashback); assert.equal(inc.expenses, cd.expenses); assert.equal(inc.other_income, cd.other_income); assert.equal(inc.net, cd.net);
  const stored = DB.raw.prepare(`SELECT COUNT(*) n, SUM(amount) vol, SUM(earned) e, SUM(cashback) c FROM requests WHERE status='success'`).get();
  assert.deepEqual([inc.count, inc.volume, inc.earned, inc.cashback], [stored.n, stored.vol, stored.e, stored.c], 'uses the stored Done numbers');
  assert.equal(inc.earned, 300 + 897 + 400); // 3% of ₹100, 3% of ₹299, ₹4 flat — the rates at submit time
  assert.equal(inc.net, inc.earned - inc.cashback + 1500 - 4000);
  // changing a rate later does not rewrite history
  await admin.post('/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '10', comm_type: 'pct' }] });
  assert.equal((await admin.get(`/admin/api/income?from=${today}&to=${today}`)).json.totals.earned, inc.earned);
  // staff and manager: 403
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  let n = 1;
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const c = new Client(env, '10.67.0.' + (n++)); await c.post('/api/auth/firebase', { idToken: tok({ email }) });
    assert.equal((await c.get(`/admin/api/income?from=${today}&to=${today}`)).status, 403, email);
    assert.equal((await c.get(`/admin/api/backup/csv/income?from=${today}&to=${today}`)).status, 403, email);
  }
});
