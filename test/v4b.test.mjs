// v4 batch 2 tests: promo codes (exclusive since v11 — was stacking, caps, double Done, expiry, limits, release on Reject), happy hours / festival,
// saved numbers (isolation, limit, edit, delete), language preference, backup/Excel/reset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshEnv, Client, signup, adminLogin, nextUtr } from './helpers.mjs';

const ist = (ms = 0) => new Date(Date.now() + 330 * 60e3 + ms).toISOString();
const dt = (ms) => ist(ms).slice(0, 16), day = (ms) => ist(ms).slice(0, 10);
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
async function submit(c, extra = {}) {
  return c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '200', utr: nextUtr(), ...extra });
}
async function setup() {
  const { env, DB } = await freshEnv(); const admin = await adminLogin(env);
  await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' }); // normal cashback 1%
  return { env, DB, admin };
}
const promo = (admin, b) => admin.post('/admin/api/promos', { kind: 'pct', value: 5, one_per_customer: true, active: true, ...b });

test('promo: validated on the server, shown before paying, ONLY the promo cashback (no normal cashback, no festival offer), credited once at Done', async () => {
  const { env, DB, admin } = await setup();
  assert.equal((await promo(admin, { code: 'DIWALI5', value: 5, max_cashback: '8', min_amount: '100' })).status, 200);
  assert.equal((await admin.post('/admin/api/happy', { kind: 'festival', title: 'Diwali week', extra_pct: 2, start_date: day(-86400e3), end_date: day(86400e3) })).status, 200);
  const A = await signup(env, '9000001001', 'Alice');
  const q = await A.get('/api/promo/check?service=mobile&operator=JIO&amount=200&code=diwali5');
  assert.equal(q.status, 200, q.text); assert.equal(q.json.base, 0); assert.equal(q.json.offer, 0); assert.equal(q.json.promo, 800); assert.equal(q.json.cashback, 800); assert.equal(q.json.promo_only, true); // promo is exclusive (owner's rule, v11)
  assert.equal((await A.get('/api/promo/check?service=mobile&operator=JIO&amount=50&code=DIWALI5')).status, 400); // below minimum
  assert.equal((await A.get('/api/promo/check?service=mobile&operator=JIO&amount=200&code=NOPE99')).status, 400);
  const r = await submit(A, { promo_code: 'diwali5', cashback: 999999, promo_cashback: 999999 });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.request.exp_cashback, 800); assert.equal(r.json.request.promo_code, 'DIWALI5'); assert.equal(r.json.request.offer_title, null); assert.equal(r.json.request.offer_cashback, 0);
  assert.equal((await A.get('/api/me')).json.me.balance, 0); // nothing before Done
  const id = reqId(DB, r.json.request.ref);
  const dn = await admin.post(`/admin/api/requests/${id}/done`, {}); assert.equal(dn.json.request.cashback, 800);
  assert.equal((await admin.post(`/admin/api/requests/${id}/done`, {})).status, 409); // double Done refused
  assert.equal((await A.get('/api/me')).json.me.balance, 800);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM wallet_tx WHERE kind='cashback'`).get().n, 1);
  assert.equal(DB.raw.prepare(`SELECT status FROM promo_uses`).get().status, 'used');
  // one use per customer
  const again = await submit(A, { promo_code: 'DIWALI5' }); assert.equal(again.status, 400); assert.match(again.json.error, /already used/);
});

test('promo: expiry, not-yet-active, switched off, wrong service; total usage limit is race-safe; Reject releases the use', async () => {
  const { env, DB, admin } = await setup();
  await promo(admin, { code: 'OLD10', valid_to: dt(-3600e3) });
  await promo(admin, { code: 'SOON10', valid_from: dt(3600e3) });
  await promo(admin, { code: 'OFF10', active: false });
  await promo(admin, { code: 'DTH10', services: ['dth'] });
  await promo(admin, { code: 'TWO', usage_limit: 2, one_per_customer: false, kind: 'flat', value: 3 });
  const A = await signup(env, '9000001002', 'Alice'), B = await signup(env, '9000001003', 'Bob'), C = await signup(env, '9000001004', 'Cara');
  for (const [code, re] of [['OLD10', /expired/], ['SOON10', /not active yet/], ['OFF10', /not valid/], ['DTH10', /does not work for this service/]]) {
    const r = await submit(A, { promo_code: code }); assert.equal(r.status, 400, code); assert.match(r.json.error, re, code);
  }
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM requests').get().n, 0); // a refused promo saves nothing
  const r1 = await submit(A, { promo_code: 'TWO' }); assert.equal(r1.status, 200);
  const r2 = await submit(A, { promo_code: 'TWO', account: '9876543211' }); assert.equal(r2.status, 200);
  const r3 = await submit(B, { promo_code: 'TWO' }); assert.equal(r3.status, 400); assert.match(r3.json.error, /fully used/);
  // race: both pass the first check, the reservation inside the transaction refuses the second (and saves nothing)
  DB.raw.exec(`UPDATE promo_codes SET usage_limit=3 WHERE code='TWO'`);
  const [x, y] = await Promise.all([submit(B, { promo_code: 'TWO' }), submit(C, { promo_code: 'TWO' })]);
  assert.ok([x.status, y.status].includes(200), 'one of them gets the last use');
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM promo_uses WHERE status<>'released'`).get().n, 3);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM requests`).get().n, 3);
  // Reject releases a reserved use, so it can be used again
  await admin.post(`/admin/api/requests/${reqId(DB, r1.json.request.ref)}/reject`, { reason: 'Duplicate request' });
  assert.equal(DB.raw.prepare(`SELECT status FROM promo_uses WHERE request_ref=?`).get(r1.json.request.ref).status, 'released');
  assert.equal((await submit(C, { promo_code: 'TWO', account: '9876543212' })).status, 200);
});

test('cashback caps: never more than the amount, never more than the admin limit; happy hours only inside their window', async () => {
  const { env, DB, admin } = await setup();
  const A = await signup(env, '9000001005', 'Alice');
  await promo(admin, { code: 'HUGE', kind: 'flat', value: 5000, one_per_customer: false });
  let q = await A.get('/api/promo/check?service=mobile&operator=JIO&amount=20&code=HUGE');
  assert.equal(q.json.cashback, 2000); assert.equal(q.json.capped, true); // capped at the amount
  assert.equal((await admin.post('/admin/api/settings', { cashback_cap: '15' })).status, 200);
  q = await A.get('/api/promo/check?service=mobile&operator=JIO&amount=200&code=HUGE'); assert.equal(q.json.cashback, 1500);
  const r = await submit(A, { promo_code: 'HUGE' }); assert.equal(r.json.request.exp_cashback, 1500);
  assert.equal((await admin.post('/admin/api/settings', { cashback_cap: 'abc' })).status, 400);
  // a happy hour on another weekday does not apply; one covering now does
  const today = new Date(Date.now() + 330 * 60e3).getUTCDay();
  assert.equal((await admin.post('/admin/api/happy', { kind: 'happy', title: 'Not today', extra_pct: 10, days: [(today + 1) % 7], start_time: '00:00', end_time: '23:59' })).status, 200);
  q = await A.get('/api/quote?service=mobile&operator=JIO&amount=100'); assert.equal(q.json.cashback, 100); assert.equal(q.json.offer, 0);
  const hm = new Date(Date.now() + 330 * 60e3); const pad = (n) => String(n).padStart(2, '0');
  const from = `${pad((hm.getUTCHours() + 23) % 24)}:00`, to = `${pad((hm.getUTCHours() + 2) % 24)}:00`; // a window around now (may cross midnight)
  assert.equal((await admin.post('/admin/api/happy', { kind: 'happy', title: 'Now', extra_pct: 3, days: [today], start_time: from, end_time: to, service_key: 'mobile' })).status, 200);
  q = await A.get('/api/quote?service=mobile&operator=JIO&amount=100'); assert.equal(q.json.offer, 300); assert.equal(q.json.offer_title, 'Now');
  const cfg = await new Client(env).get('/api/config'); assert.deepEqual(cfg.json.config.active_offers.map((o) => o.title), ['Now']);
  assert.equal((await admin.post('/admin/api/happy', { kind: 'happy', title: 'bad', extra_pct: 150, start_time: '18:00', end_time: '21:00' })).status, 400);
  assert.equal((await admin.post('/admin/api/happy', { kind: 'festival', title: 'no dates', extra_pct: 5 })).status, 400);
  // admin-only, audited
  assert.equal((await A.post('/admin/api/promos', { code: 'HACK', value: 100 })).status, 404);
  const acts = DB.raw.prepare('SELECT action FROM audit').all().map((x) => x.action);
  for (const a of ['promo.create', 'offer_time.create', 'settings.update']) assert.ok(acts.includes(a), a);
});

test('saved numbers: own only, max 10, edit, delete; isolation between customers', async () => {
  const { env, DB } = await freshEnv();
  const A = await signup(env, '9000001006', 'Alice'), B = await signup(env, '9000001007', 'Bob');
  const add = (c, account, nickname, extra = {}) => c.post('/api/my-numbers', { service: 'mobile', account, nickname, operator: 'JIO', circle: 'West Bengal', ...extra });
  assert.equal((await add(A, '9800000001', 'Maa')).status, 200);
  assert.equal((await add(A, '9800000001', 'Maa (Jio)', { operator: 'AIRTEL' })).status, 200); // edit
  let l = (await A.get('/api/my-numbers')).json.numbers; assert.equal(l.length, 1); assert.equal(l[0].nickname, 'Maa (Jio)'); assert.equal(l[0].operator_code, 'AIRTEL');
  assert.equal((await add(A, '12345', 'Bad')).status, 400);
  assert.equal((await add(A, '9800000002', '')).status, 400);
  assert.equal((await add(A, '9800000002', '<script>')).status, 400);
  for (let i = 2; i <= 10; i++) assert.equal((await add(A, '98000000' + String(i).padStart(2, '0'), 'N' + i)).status, 200);
  const eleventh = await add(A, '9800000011', 'Eleven'); assert.equal(eleventh.status, 409);
  // B sees none of A's, cannot delete A's, cannot read them by passing ids
  assert.equal((await B.get('/api/my-numbers?customer_id=1')).json.numbers.length, 0);
  assert.equal((await B.post('/api/my-numbers/delete', { service: 'mobile', account: '9800000001' })).status, 404);
  assert.equal((await A.get('/api/my-numbers')).json.numbers.length, 10);
  assert.equal((await A.post('/api/my-numbers/delete', { service: 'mobile', account: '9800000001' })).status, 200);
  assert.equal((await A.get('/api/my-numbers')).json.numbers.length, 9);
  assert.equal((await new Client(env).get('/api/my-numbers')).status, 401);
  const acts = DB.raw.prepare('SELECT action FROM audit').all().map((x) => x.action);
  for (const a of ['customer.number.add', 'customer.number.edit', 'customer.number.delete']) assert.ok(acts.includes(a), a);
});

test('language preference is stored per customer; backup, Excel, restore and reset cover the batch-2 data', async () => {
  const { env, DB, admin } = await setup();
  const A = await signup(env, '9000001008', 'Alice');
  assert.equal((await A.post('/api/lang', { lang: 'bn' })).status, 200);
  assert.equal((await A.get('/api/me')).json.me.lang, 'bn');
  assert.equal((await A.post('/api/lang', { lang: 'fr' })).status, 400);
  await A.post('/api/my-numbers', { service: 'mobile', account: '9800000001', nickname: 'Baba' });
  await promo(admin, { code: 'KEEP5' }); await admin.post('/admin/api/happy', { kind: 'festival', title: 'Puja', extra_pct: 1, start_date: day(0), end_date: day(0) });
  await submit(A, { promo_code: 'KEEP5' });
  const bk = (await admin.get('/admin/api/backup/full')).json;
  for (const t of ['promo_codes', 'promo_uses', 'happy_hours', 'saved_numbers']) assert.ok(bk.tables[t].length >= 1, t);
  for (const [k, re] of [['promos', /KEEP5/], ['promo_uses', /KEEP5/], ['happy_hours', /Puja/], ['saved_numbers', /Baba/], ['requests', /Promo code/]]) {
    const c = await admin.get('/admin/api/backup/csv/' + k); assert.equal(c.status, 200, k); assert.match(c.text, re, k);
  }
  await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' });
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM promo_uses').get().n, 0);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM promo_codes').get().n, 1); // codes and offer times are settings-like: kept
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM happy_hours').get().n, 1);
  const rs = await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: bk }); assert.equal(rs.status, 200, rs.text);
  assert.equal(rs.json.counts.promo_uses, 1); assert.equal(DB.raw.prepare(`SELECT lang FROM customers`).get().lang, 'bn');
});
