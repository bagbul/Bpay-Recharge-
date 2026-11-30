// v11 tests: a promo code is EXCLUSIVE (only the promo cashback, no operator/offer cashback on top) — enforced at submit
// and at Done — and the admin bell (sound + notifications) choice survives closing and reopening the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { freshEnv, signup, adminLogin, nextUtr } from './helpers.mjs';

const ist = (ms = 0) => new Date(Date.now() + 330 * 60e3 + ms).toISOString();
const day = (ms) => ist(ms).slice(0, 10);
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
const submit = (c, extra = {}) => c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '200', utr: nextUtr(), ...extra });
async function setup() {
  const { env, DB } = await freshEnv(); const admin = await adminLogin(env);
  await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 2, cust_type: 'pct' }); // operator (customer) cashback 2% = ₹4 on ₹200
  return { env, DB, admin };
}
const promo = (admin, b) => admin.post('/admin/api/promos', { kind: 'flat', value: 5, one_per_customer: false, active: true, ...b });

test('v11 promo + operator cashback: only the promo cashback is stored and credited at Done; client fields and owner top-ups cannot stack', async () => {
  const { env, DB, admin } = await setup();
  assert.equal((await promo(admin, { code: 'ONLY5' })).status, 200);
  const A = await signup(env, '9000011001', 'Asha');
  const q = await A.get('/api/promo/check?service=mobile&operator=JIO&amount=200&code=ONLY5');
  assert.equal(q.status, 200, q.text); assert.equal(q.json.promo_only, true); assert.equal(q.json.base, 0); assert.equal(q.json.cashback, 500);
  // client tricks: cashback / base / offer fields in the body are ignored
  const r = await submit(A, { promo_code: 'ONLY5', cashback: 99999, base_cashback: 99999, offer_cashback: 99999, exp_cashback: 99999, promo_cashback: 99999 });
  assert.equal(r.status, 200, r.text);
  const row = DB.raw.prepare('SELECT * FROM requests WHERE ref=?').get(r.json.request.ref);
  assert.equal(row.exp_cashback, 500); assert.equal(row.base_cashback, 0); assert.equal(row.offer_cashback, 0); assert.equal(row.promo_cashback, 500);
  const id = reqId(DB, r.json.request.ref);
  // the owner cannot add operator cashback on top at Done
  const over = await admin.post(`/admin/api/requests/${id}/done`, { earned: '6', cashback: '9' });
  assert.equal(over.status, 400); assert.match(over.json.error, /only the promo cashback/);
  assert.equal(DB.raw.prepare(`SELECT status FROM requests WHERE id=?`).get(id).status, 'pending');
  const dn = await admin.post(`/admin/api/requests/${id}/done`, {});
  assert.equal(dn.status, 200, dn.text); assert.equal(dn.json.request.cashback, 500);
  assert.equal((await A.get('/api/me')).json.me.balance, 500);
  assert.equal(DB.raw.prepare(`SELECT SUM(amount) s FROM wallet_tx WHERE kind='cashback'`).get().s, 500);
});

test('v11 promo + live offer (festival / happy hour): only the promo cashback', async () => {
  const { env, DB, admin } = await setup();
  await promo(admin, { code: 'PUJA3', kind: 'pct', value: 3 });
  assert.equal((await admin.post('/admin/api/happy', { kind: 'festival', title: 'Puja week', extra_pct: 5, start_date: day(-86400e3), end_date: day(86400e3) })).status, 200);
  const A = await signup(env, '9000011002', 'Bina');
  const plain = await A.get('/api/quote?service=mobile&operator=JIO&amount=200'); assert.equal(plain.json.offer, 1000); // the offer is live
  const r = await submit(A, { promo_code: 'puja3' }); assert.equal(r.status, 200, r.text);
  assert.equal(r.json.request.exp_cashback, 600); assert.equal(r.json.request.offer_cashback, 0); assert.equal(r.json.request.offer_title, null);
  const dn = await admin.post(`/admin/api/requests/${reqId(DB, r.json.request.ref)}/done`, {});
  assert.equal(dn.json.request.cashback, 600); assert.equal((await A.get('/api/me')).json.me.balance, 600);
});

test('v11 no promo: unchanged — operator cashback + the biggest live offer; a pending promo request saved before the rule pays only the promo', async () => {
  const { env, DB, admin } = await setup();
  await admin.post('/admin/api/happy', { kind: 'festival', title: 'Small', extra_pct: 1, start_date: day(-86400e3), end_date: day(86400e3) });
  await admin.post('/admin/api/happy', { kind: 'festival', title: 'Big', extra_pct: 4, start_date: day(-86400e3), end_date: day(86400e3) });
  const A = await signup(env, '9000011003', 'Chitra');
  const r = await submit(A); assert.equal(r.status, 200, r.text);
  assert.equal(r.json.request.exp_cashback, 400 + 800); assert.equal(r.json.request.offer_title, 'Big');
  const dn = await admin.post(`/admin/api/requests/${reqId(DB, r.json.request.ref)}/done`, {});
  assert.equal(dn.json.request.cashback, 1200); assert.equal((await A.get('/api/me')).json.me.balance, 1200);
  // an older pending request that was stored stacked (operator + offer + promo) still gets only the promo at Done
  await promo(admin, { code: 'OLD5' });
  const p = await submit(A, { promo_code: 'OLD5', account: '9876543299' });
  DB.raw.prepare(`UPDATE requests SET exp_cashback=1700, base_cashback=400, offer_cashback=800 WHERE ref=?`).run(p.json.request.ref);
  const d2 = await admin.post(`/admin/api/requests/${reqId(DB, p.json.request.ref)}/done`, {});
  assert.equal(d2.json.request.cashback, 500); assert.equal((await A.get('/api/me')).json.me.balance, 1700);
});

test('v11 admin bell: the saved choice is read back on every open (it used to be reset to OFF), with the denied-permission hint', () => {
  const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src/admin/admin.js'), 'utf8');
  assert.ok(!/A\.sound\s*=\s*false/.test(src), 'nothing turns the bell off on open');
  assert.match(src, /async function boot\(\) \{\n\s*A\.sound = soundPref\(\);/);
  assert.match(src, /Allow notifications for B Pay in phone Settings/);
  const fn = src.match(/function soundPref\(\) \{[^\n]*\}/)[0];
  const run = (store) => vm.runInNewContext(fn + '; soundPref()', { localStorage: { getItem: (k) => store[k] ?? null } });
  assert.equal(run({ bp_sound: '1' }), true); assert.equal(run({ bp_sound: '0' }), false); assert.equal(run({}), false);
  assert.equal(vm.runInNewContext(fn + '; soundPref()', { localStorage: { getItem: () => { throw new Error('blocked'); } } }), false);
  // the built admin bundle carries the same code
  assert.ok(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'site/_worker.js'), 'utf8').includes('function soundPref()'));
});
