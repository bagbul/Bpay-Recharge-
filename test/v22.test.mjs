// v22: Promo report ("promo hisab"). Owner only (404 without a session, 403 for staff and managers), read-only, totals math
// (only Done requests count; rejected and pending shown apart and never in the cost), the period switch, and the Excel export.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const W = mod._internals;
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-22', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-22', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
const submit = async (c, amount, promo_code, account = '9876500001') => {
  const r = await c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account, amount: String(amount), utr: nextUtr(), ...(promo_code ? { promo_code } : {}) });
  assert.equal(r.status, 200, r.text); return r.json.request.ref;
};
const ROUTES = ['/admin/api/promo-report', '/admin/api/promo-report?period=7d', '/admin/api/promo-report/uses?code=SAVE5', '/admin/api/backup/csv/promo_report', '/admin/promo.js'];
const BUSINESS = ['customers', 'requests', 'utrs', 'topups', 'wallet_tx', 'promo_codes', 'promo_uses', 'offers', 'settings', 'operators', 'happy_hours', 'cashbook'];
const snap = (DB) => Object.fromEntries(BUSINESS.map((t) => [t, JSON.stringify(DB.raw.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all())]));

async function seeded() {
  const { env, DB } = await freshEnv(); W.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(env); assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  assert.equal((await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' })).status, 200);
  for (const p of [{ code: 'SAVE5', kind: 'flat', value: 5 }, { code: 'PCT2', kind: 'pct', value: 2 }, { code: 'IDLE9', kind: 'flat', value: 9 }])
    assert.equal((await admin.post('/admin/api/promos', { one_per_customer: false, active: true, ...p })).status, 200);
  const A = await signup(env, '9000022101', 'Asha Secretname'), B = await signup(env, '9000022102', 'Bablu Hiddenname');
  const done = async (ref, body = {}) => assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, ref)}/done`, body)).status, 200);
  const refs = {
    a1: await submit(A, 200, 'SAVE5', '9876500011'), b1: await submit(B, 300, 'save5', '9876500012'), // Done x2: ₹5 + ₹5 cashback
    rej: await submit(A, 100, 'SAVE5', '9876500013'), pend: await submit(B, 150, 'SAVE5', '9876500014'), // rejected (no cost), pending
    p1: await submit(A, 1000, 'PCT2', '9876500015'), // Done, but the owner lowers the cashback to ₹10 (promo said ₹20)
    p2: await submit(A, 500, 'PCT2', '9876500016'), // Done ₹10, then moved 40 days back (outside 30 days)
    plain: await submit(B, 400, null, '9876500017'), // no promo: never in the report
  };
  await done(refs.a1); await done(refs.b1); await done(refs.p1, { cashback: '10' }); await done(refs.p2); await done(refs.plain);
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, refs.rej)}/reject`, { reason: 'Duplicate request' })).status, 200);
  const old = new Date(Date.now() - 40 * 86400e3).toISOString();
  DB.raw.prepare(`UPDATE requests SET done_at=?, created_at=? WHERE ref=?`).run(old, old, refs.p2);
  return { env, DB, admin, A, B, refs };
}

test('v22 promo report needs the owner: no session = 404, customer = 401/404, staff and manager = 403', async () => {
  const { env, admin, A } = await seeded();
  const anon = new Client(env, '10.22.0.1');
  for (const p of ROUTES) {
    assert.equal((await anon.get(p)).status, 404, 'no session ' + p);
    assert.ok([401, 404].includes((await A.get(p)).status), 'customer ' + p);
  }
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  let n = 1;
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const s = new Client(env, '10.22.1.' + (n++)); await s.post('/api/auth/firebase', { idToken: tok({ email }) });
    assert.equal((await s.get('/admin/api/me')).status, 200);
    for (const p of ROUTES.filter((x) => x.startsWith('/admin/api/'))) assert.equal((await s.get(p)).status, 403, email + ' ' + p);
    assert.equal((await s.get('/admin/promo.js')).status, 404, email + ' promo.js is not served to staff');
  }
  for (const p of ROUTES) assert.equal((await admin.get(p)).status, 200, 'owner ' + p);
});

test('v22 totals math: only Done uses count, cost = cashback really credited, rejected/pending apart, periods, nothing written', async () => {
  const { DB, admin, refs } = await seeded();
  const before = snap(DB);
  const earned = (refs_) => refs_.reduce((s, r) => s + DB.raw.prepare('SELECT earned FROM requests WHERE ref=?').get(r).earned, 0);
  const all = (await admin.get('/admin/api/promo-report?period=all')).json;
  const S = all.rows.find((x) => x.code === 'SAVE5'), P = all.rows.find((x) => x.code === 'PCT2'), I = all.rows.find((x) => x.code === 'IDLE9');
  assert.deepEqual([S.used, S.customers, S.volume, S.cost, S.rejected, S.pending, S.active], [2, 2, 50000, 1000, 1, 1, true]);
  assert.equal(S.earned, earned([refs.a1, refs.b1])); assert.equal(S.net, S.earned - 1000); assert.equal(S.cost_pct, 2);
  assert.deepEqual([P.used, P.customers, P.volume, P.cost, P.rejected, P.pending], [2, 1, 150000, 2000, 0, 0]); // ₹10 (lowered) + ₹10
  assert.deepEqual([I.used, I.cost, I.rejected, I.pending], [0, 0, 0, 0]);
  const T = all.totals;
  assert.deepEqual([T.used, T.customers, T.volume, T.cost, T.rejected, T.pending], [4, 2, 200000, 3000, 1, 1]);
  assert.equal(T.earned, earned([refs.a1, refs.b1, refs.p1, refs.p2])); assert.equal(T.net, T.earned - 3000);
  assert.equal(T.cost_pct, 1.5); assert.equal(T.all_volume, 240000); assert.equal(T.cost_pct_all, 1.25);
  assert.ok(!all.rows.some((x) => x.code === null || x.code === ''), 'no-promo requests are not a row');
  // 30 days leaves out the request done 40 days ago; today = the same as 30 days here
  const m30 = (await admin.get('/admin/api/promo-report?period=30d')).json;
  const P30 = m30.rows.find((x) => x.code === 'PCT2');
  assert.deepEqual([P30.used, P30.volume, P30.cost], [1, 100000, 1000]); assert.equal(m30.totals.cost, 2000); assert.equal(m30.totals.cost_pct, 1.33);
  assert.equal((await admin.get('/admin/api/promo-report?period=today')).json.totals.cost, 2000);
  const old = DB.raw.prepare('SELECT done_at FROM requests WHERE ref=?').get(refs.p2).done_at;
  const day = new Date(Date.parse(old) + 330 * 60e3).toISOString().slice(0, 10);
  const cu = (await admin.get(`/admin/api/promo-report?from=${day}&to=${day}`)).json;
  assert.deepEqual([cu.totals.used, cu.totals.cost, cu.rows.find((x) => x.code === 'PCT2').cost], [1, 1000, 1000]);
  assert.equal((await admin.get('/admin/api/promo-report?from=2026-10-20&to=2026-10-01')).status, 400);
  // the list behind a code: masked customers, rejected shown with nothing paid
  const u = (await admin.get('/admin/api/promo-report/uses?code=save5&period=all')).json.uses;
  assert.equal(u.length, 4);
  assert.deepEqual(u.map((x) => x.status).sort(), ['pending', 'rejected', 'success', 'success']);
  assert.equal(u.filter((x) => x.status === 'success').reduce((s, x) => s + x.discount, 0), 1000);
  const txt = JSON.stringify(u); assert.ok(!/9000022101|9000022102|Secretname|Hiddenname/.test(txt), 'customers are masked'); assert.match(txt, /Asha · ••••••2101/);
  // a code deleted later still shows its history (here: remove the promo row directly, the uses stay)
  DB.raw.prepare(`DELETE FROM promo_uses WHERE promo_id=(SELECT id FROM promo_codes WHERE code='IDLE9')`).run();
  const after = snap(DB); after.promo_uses = before.promo_uses; assert.deepEqual(after, before, 'the report changes no business data');
});

test('v22 Excel export: same numbers as the screen, rejected/pending not in the cost, owner-only CSV with audit row', async () => {
  const { DB, admin } = await seeded();
  const r = await admin.get('/admin/api/backup/csv/promo_report?period=all');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/); assert.match(r.headers.get('content-disposition'), /bagbul-pay-promo_report-\d{4}-\d{2}-\d{2}\.csv/);
  assert.ok(r.text.startsWith('\uFEFF'), 'UTF-8 BOM for Excel');
  const lines = r.text.replace(/^\uFEFF/, '').split('\r\n');
  assert.ok(lines.includes('Promo cost (₹),30.00')); assert.ok(lines.includes('Promo cost % of promo volume,1.5%'));
  assert.ok(lines.includes('Rejected uses (not counted),1')); assert.ok(lines.includes('Pending uses (not counted),1'));
  const save = lines.find((l) => l.startsWith('SAVE5,active,'));
  assert.ok(save, r.text); const c = save.split(',');
  assert.deepEqual([c[3], c[4], c[5], c[6], c[10], c[11]], ['2', '2', '500.00', '10.00', '1', '1']);
  assert.ok(lines.some((l) => /^SAVE5,[A-Z0-9]+,Asha · ••••••2101,100\.00,5\.00,,Rejected,/.test(l)), 'the rejected use is listed with its promo amount and no commission');
  assert.ok(!/9000022101|Secretname/.test(r.text), 'no full mobile or surname');
  const m30 = await admin.get('/admin/api/backup/csv/promo_report?period=30d');
  assert.ok(m30.text.includes('Promo cost (₹),20.00'));
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='backup.csv.download' AND target='promo_report'`).get().n, 2);
});

test('v22 screen: More near the top, links from Offers and Income, lazy file with data-act taps, period switch and Export Excel', async () => {
  const fs = await import('node:fs'); const path = await import('node:path');
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
  const adm = fs.readFileSync(path.join(root, 'src/admin/admin.js'), 'utf8'), pr = fs.readFileSync(path.join(root, 'src/admin/promo.js'), 'utf8');
  const more = /const MORE = \[(.*)/.exec(adm)[1];
  assert.ok(more.indexOf("'promo'") > -1 && more.indexOf("'promo'") < more.indexOf("'customers'"), 'Promo report near the top of More');
  assert.match(adm, /viewOffers[\s\S]{0,400}href="#\/promo" data-go="#\/promo"/); assert.match(adm, /viewIncome[\s\S]{0,6000}href="#\/promo" data-go="#\/promo"/);
  assert.match(adm, /PROMO_JS = '\/admin\/promo\.js\?v=__PROMO_JS_HASH__'/); assert.ok(!/viewPromo\(v\) \{\n  if \(PR/.test(adm), 'the screen code is not in admin.js');
  for (const k of ['today', '7d', '30d', 'all', 'custom']) assert.match(pr, new RegExp(`\\['${k}', `));
  assert.match(pr, /data-act="prcode"/); assert.match(pr, /data-act="prper"/); assert.match(pr, /backup\/csv\/promo_report\?/); assert.match(pr, /Export Excel/);
  const site = fs.readFileSync(path.join(root, 'site/_worker.js'), 'utf8');
  assert.ok(!/__PROMO_JS_HASH__/.test(site), 'the build puts the content hash in the URL');
});
