// v5: weekly snapshots to file storage (R2), the lazy weekly trigger, retention, the backup-only key for Tab, owner-only routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, mod, worker } from './helpers.mjs';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-5', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-5', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
// An R2 stand-in with the calls the Worker uses (put/get/list/delete). `slow` makes put take time so requests really overlap.
function fakeR2({ slow = 0, failPut = false } = {}) {
  const m = new Map();
  return {
    m, puts: 0, failPut,
    async put(key, body, opts = {}) { this.puts++; if (slow) await new Promise((r) => setTimeout(r, slow)); if (this.failPut) throw new Error('storage unavailable (test)');
      m.set(key, { body: String(body), size: Buffer.byteLength(String(body)), uploaded: new Date(), customMetadata: opts.customMetadata || {} }); },
    async get(key) { const o = m.get(key); return o ? { size: o.size, text: async () => o.body } : null; },
    async list({ prefix = '' } = {}) { return { truncated: false, objects: [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.size, uploaded: o.uploaded, customMetadata: o.customMetadata })) }; },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); },
  };
}
async function env5(r2opts) {
  const e = await freshEnv(); e.env.BACKUPS = fakeR2(r2opts); mod._internals.resetSnapshotMemo();
  mod._internals.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(e.env); assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  return { ...e, admin };
}
// a request the way Cloudflare calls the Worker: with an execution context whose waitUntil promises we can await
async function fetchWithCtx(env, path, ip = '10.50.0.1') {
  const waits = []; const ctx = { waitUntil: (p) => waits.push(p), passThroughOnException() {} };
  const res = await worker.fetch(new Request('https://bpay.sites.tab.bot' + path, { headers: { 'cf-connecting-ip': ip, 'user-agent': 'node-test' } }), env, ctx);
  return { res, waits };
}
const oldKey = (day, hhmm = '0900') => `weekly/bpay-backup-2026-09-${String(day).padStart(2, '0')}-${hhmm}-${crypto.randomBytes(3).toString('hex')}.json`;
let ipn = 1;
const bearer = (k) => ({ authorization: 'Bearer ' + k });
async function newKey(admin) { const r = await admin.post('/admin/api/backup-key/new', { confirm: 'NEW' }); assert.equal(r.status, 200, r.text); assert.match(r.json.key, /^bpk_[A-Za-z0-9_-]{43}$/); return r.json.key; }

test('lazy weekly trigger: fires once under concurrency, never delays the request, then not again for 7 days', async () => {
  const { env, DB } = await env5({ slow: 30 });
  const runs = await Promise.all(Array.from({ length: 12 }, (_, i) => fetchWithCtx(env, '/api/config', '10.50.1.' + i)));
  for (const { res } of runs) assert.equal(res.status, 200); // the request itself answers before the snapshot is written
  await Promise.all(runs.flatMap((r) => r.waits));
  assert.equal(env.BACKUPS.puts, 1, 'exactly one snapshot written');
  assert.equal(env.BACKUPS.m.size, 1);
  const [key] = [...env.BACKUPS.m.keys()];
  assert.match(key, /^weekly\/bpay-backup-\d{4}-\d{2}-\d{2}-\d{4}-[0-9a-f]{6}\.json$/);
  const ist = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10); assert.ok(key.includes(ist), 'named with the Asia/Kolkata date');
  // the same JSON as "Download full backup", accepted by the restore validator
  const bk = JSON.parse(env.BACKUPS.m.get(key).body); assert.equal(bk.app, 'bagbul-pay'); assert.equal(bk.format, 3); assert.equal(mod._internals.validateBackup(bk), true);
  assert.ok(!('backup_state' in bk.tables), 'backup bookkeeping is not inside the backup');
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='backup.snapshot.create'`).get().n, 1);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM backup_state WHERE k='lock'`).get().n, 0, 'lock released');
  // the lock itself: two direct concurrent runs, only one writes
  DB.raw.prepare(`DELETE FROM backup_state WHERE k='last_snapshot'`).run();
  const out = await Promise.all([mod._internals.weeklySnapshotIfDue(env), mod._internals.weeklySnapshotIfDue(env), mod._internals.weeklySnapshotIfDue(env)]);
  assert.deepEqual(out.filter((x) => x === 'written').length, 1, JSON.stringify(out));
  // not due again: a later burst writes nothing
  mod._internals.resetSnapshotMemo(); const before = env.BACKUPS.puts;
  const again = await fetchWithCtx(env, '/api/config'); await Promise.all(again.waits);
  assert.equal(env.BACKUPS.puts, before);
  // 8 days later it is due again
  DB.raw.prepare(`UPDATE backup_state SET n=? WHERE k='last_snapshot'`).run(Date.now() - 8 * 86400e3); mod._internals.resetSnapshotMemo();
  const later = await fetchWithCtx(env, '/api/config'); await Promise.all(later.waits);
  assert.equal(env.BACKUPS.puts, before + 1);
});

test('lazy trigger: a storage error never breaks the request, is audit-logged, and is retried later', async () => {
  const { env, DB } = await env5({ failPut: true });
  const { res, waits } = await fetchWithCtx(env, '/api/config'); assert.equal(res.status, 200); await Promise.all(waits);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='backup.snapshot.fail'`).get().n, 1);
  const p1 = env.BACKUPS.puts; mod._internals.resetSnapshotMemo();
  const r2 = await fetchWithCtx(env, '/api/config'); await Promise.all(r2.waits); assert.equal(env.BACKUPS.puts, p1, 'waits before retrying');
  DB.raw.prepare(`UPDATE backup_state SET n=? WHERE k='last_snapshot_fail'`).run(Date.now() - 2 * 3600e3); env.BACKUPS.failPut = false; mod._internals.resetSnapshotMemo();
  const r3 = await fetchWithCtx(env, '/api/config'); await Promise.all(r3.waits); assert.equal(env.BACKUPS.m.size, 1, 'retried and written');
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM backup_state WHERE k='last_snapshot_fail'`).get().n, 0);
  // no BACKUPS binding / no execution context: nothing happens, nothing breaks
  const e2 = await freshEnv(); assert.equal((await new Client(e2.env).get('/api/config')).status, 200);
});

test('retention keeps the newest 8; owner list, download, make-now and restore-from-snapshot', async () => {
  const { env, DB, admin } = await env5();
  for (let d = 1; d <= 9; d++) env.BACKUPS.m.set(oldKey(d), { body: '{}', size: 2, uploaded: new Date('2026-09-0' + Math.min(d, 9) + 'T03:30:00Z'), customMetadata: {} });
  const mk = await admin.post('/admin/api/backup/snapshots', {}); assert.equal(mk.status, 200, mk.text);
  const keys = [...env.BACKUPS.m.keys()].sort();
  assert.equal(keys.length, 8); assert.ok(keys.includes(mk.json.snapshot.key));
  assert.ok(!keys.some((k) => k.includes('2026-09-01-') || k.includes('2026-09-02-')), 'the 2 oldest were deleted');
  const ls = await admin.get('/admin/api/backup/snapshots'); assert.equal(ls.status, 200);
  assert.equal(ls.json.snapshots.length, 8); assert.equal(ls.json.snapshots[0].key, mk.json.snapshot.key, 'newest first');
  assert.match(ls.json.snapshots[0].date_ist, /^\d{4}-\d{2}-\d{2}$/); assert.ok(ls.json.snapshots[0].size > 100);
  const dl = await admin.get('/admin/api/backup/snapshots/download?key=' + encodeURIComponent(mk.json.snapshot.key));
  assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /attachment; filename="bpay-full-backup-/);
  assert.equal(mod._internals.validateBackup(dl.json), true);
  // same file shape as the existing "Download full backup"
  const full = await admin.get('/admin/api/backup/full'); assert.deepEqual(Object.keys(full.json), Object.keys(dl.json)); assert.deepEqual(Object.keys(full.json.tables), Object.keys(dl.json.tables));
  assert.equal((await admin.get('/admin/api/backup/snapshots/download?key=' + encodeURIComponent('../settings'))).status, 404);
  // restore uses the existing restore path and its RESTORE confirmation
  const A = await signup(env, '9000005001', 'Asha');
  assert.equal((await admin.post('/admin/api/backup/snapshots/restore', { key: mk.json.snapshot.key })).status, 400);
  const rs = await admin.post('/admin/api/backup/snapshots/restore', { key: mk.json.snapshot.key, confirm: 'RESTORE' }); assert.equal(rs.status, 200, rs.text);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM customers`).get().n, 0, 'restored to the snapshot (made before Asha signed up)');
  assert.equal((await A.get('/api/me')).status, 401, 'customer sessions end after a restore, as with the normal restore');
  const acts = DB.raw.prepare(`SELECT action FROM audit WHERE action LIKE 'backup.%'`).all().map((r) => r.action);
  for (const a of ['backup.snapshot.create', 'backup.snapshot.download', 'backup.restore']) assert.ok(acts.includes(a), a);
  // reset keeps snapshots and the key
  const key = await newKey(admin);
  assert.equal((await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' })).status, 200);
  assert.equal(env.BACKUPS.m.size, 8, 'reset does not delete snapshots');
  assert.equal((await new Client(env, '10.60.0.1').get('/api/backup-export', bearer(key))).status, 200, 'reset does not turn the key off');
});

test('backup key: off 401, wrong 401, right 200 with a valid backup; fresh snapshot when newest > 1 day; turn off is immediate', async () => {
  const { env, DB, admin } = await env5();
  const c = () => new Client(env, '10.61.0.' + (ipn++));
  assert.equal((await c().get('/api/backup-export')).status, 401, 'no key');
  assert.equal((await c().get('/api/backup-export', bearer('bpk_' + 'x'.repeat(43)))).status, 401, 'key is off');
  const st0 = await admin.get('/admin/api/backup-key'); assert.equal(st0.json.key.on, false);
  // an old snapshot (2 days) exists: the key gets a fresh one
  env.BACKUPS.m.set(oldKey(3), { body: '{}', size: 2, uploaded: new Date(Date.now() - 2 * 86400e3), customMetadata: { created_at: new Date(Date.now() - 2 * 86400e3).toISOString() } });
  const key = await newKey(admin);
  assert.ok(!DB.raw.prepare(`SELECT group_concat(v) s FROM backup_state`).get().s.includes(key), 'only a hash is stored');
  assert.ok(!JSON.stringify(DB.raw.prepare(`SELECT * FROM audit`).all()).includes(key), 'the key is never in the audit log');
  assert.equal((await c().get('/api/backup-export', bearer(key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A')))).status, 401, 'wrong key');
  const r = await c().get('/api/backup-export', bearer(key));
  assert.equal(r.status, 200, r.text); assert.equal(r.headers.get('set-cookie'), null, 'no session is made');
  assert.equal(mod._internals.validateBackup(r.json), true); assert.equal(r.json.format, 3);
  assert.equal(env.BACKUPS.puts, 1, 'fresh snapshot made because the newest was 2 days old');
  const r2 = await c().get('/api/backup-export', bearer(key)); assert.equal(r2.status, 200); assert.equal(env.BACKUPS.puts, 1, 'no new snapshot within a day');
  assert.ok(!r.text.includes(DB.raw.prepare(`SELECT v FROM backup_state WHERE k='export_key'`).get().v), 'the key hash is not in the backup');
  const st = await admin.get('/admin/api/backup-key'); assert.equal(st.json.key.on, true); assert.ok(st.json.key.last_used_at); assert.equal(st.json.key.uses, 2); assert.ok(st.json.key.last_used_ip);
  const uses = DB.raw.prepare(`SELECT ip FROM audit WHERE action='backup_export.download'`).all(); assert.equal(uses.length, 2); assert.ok(uses.every((u) => u.ip && u.ip.startsWith('10.61.')));
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action='backup_export.denied'`).get().n, 3);
  // a new key stops the old one; turning off stops the key at once
  const key2 = await newKey(admin);
  assert.equal((await c().get('/api/backup-export', bearer(key))).status, 401, 'old key stops');
  assert.equal((await c().get('/api/backup-export', bearer(key2))).status, 200);
  assert.equal((await admin.post('/admin/api/backup-key/off', {})).status, 200);
  assert.equal((await c().get('/api/backup-export', bearer(key2))).status, 401, 'off is immediate');
  assert.equal((await admin.post('/admin/api/backup-key/new', {})).status, 400, 'new key needs confirmation');
  // rate limit: 10 tries per hour per IP
  const one = new Client(env, '10.62.0.1'); const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await one.get('/api/backup-export', bearer('bpk_wrongwrongwrong'))).status);
  assert.deepEqual(codes.slice(0, 10), Array(10).fill(401)); assert.equal(codes[10], 429);
  // POST is not a door
  assert.equal((await c().post('/api/backup-export', {}, bearer(key2))).status, 404);
});

test('backup key can do nothing else: /admin and every other route refuse it', async () => {
  const { env, admin } = await env5();
  const key = await newKey(admin);
  const k = new Client(env, '10.63.0.1');
  for (const p of ['/admin', '/admin/', '/admin/admin.js', '/admin/api/me', '/admin/api/backup/full', '/admin/api/backup/snapshots', '/admin/api/backup-key', '/admin/api/settings'])
    assert.equal((await k.get(p, bearer(key))).status, 404, p);
  for (const p of ['/api/me', '/api/requests', '/api/wallet', '/api/tickets', '/api/numbers']) { const r = await k.get(p, bearer(key)); assert.ok([401, 404].includes(r.status), p + ' ' + r.status); }
  for (const [p, b] of [['/api/requests', { service: 'mobile', operator: 'JIO', account: '9876543210', amount: '20', utr: '123456789012' }], ['/admin/api/backup/snapshots', {}], ['/admin/api/backup-key/new', { confirm: 'NEW' }], ['/admin/api/restore', { confirm: 'RESTORE' }], ['/admin/api/reset', { confirm: 'DELETE ALL' }], ['/api/staff/maint', { key }]]) {
    const r = await k.post(p, b, bearer(key)); assert.ok([401, 403, 404].includes(r.status), p + ' ' + r.status);
  }
  assert.deepEqual(k.jar, {}, 'never got a cookie');
});

test('staff and manager: 403 on every new route (default deny), and no Backup / Login & security screens', async () => {
  const { env, admin } = await env5();
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  const ROUTES = [['GET', '/backup/snapshots'], ['POST', '/backup/snapshots', {}], ['GET', '/backup/snapshots/download?key=weekly%2Fbpay-backup-2026-09-01-0900-abcdef.json'],
    ['POST', '/backup/snapshots/restore', { key: 'weekly/bpay-backup-2026-09-01-0900-abcdef.json', confirm: 'RESTORE' }], ['GET', '/backup-key'], ['POST', '/backup-key/new', { confirm: 'NEW' }], ['POST', '/backup-key/off', {}]];
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const c = new Client(env, '10.64.0.' + (ipn++)); const r = await c.post('/api/auth/firebase', { idToken: tok({ email }) }); assert.equal(r.status, 200, r.text);
    assert.equal((await c.get('/admin/api/me')).status, 200);
    for (const [m, p, b] of ROUTES) { const x = await c.req(m, '/admin/api' + p, b); assert.equal(x.status, 403, `${email} ${m} ${p}`); }
  }
  assert.equal(env.BACKUPS.puts, 0); assert.equal((await admin.get('/admin/api/backup-key')).json.key.on, false);
  // the admin screens: staff/manager role views never include backup or security
  const js = await admin.get('/admin/admin.js');
  assert.match(js.text, /ROLE_VIEWS = \{ staff: \['pending', 'requests', 'more'\], manager: \['pending', 'requests', 'customers', 'plans', 'more'\] \}/);
});
