// v5 live checks: weekly snapshots + backup key for Tab. usage: MAINT_KEY=... KEY_FILE=... node test/live-tests-v5.mjs BASE OUTFILE PHASE
// PHASE "main": snapshot make/list/download, backup key (new, wrong, off, new), export, key isolation. Writes the final backup key to KEY_FILE (600).
// PHASE "digest": prints per-table digests (no row data is written anywhere).
import fs from 'node:fs'; import crypto from 'node:crypto'; import path from 'node:path';
const [BASE, OUT, PHASE] = process.argv.slice(2);
const mod = await import(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../site/_worker.js'));
const validate = mod._internals.validateBackup;
const ev = { base: BASE, phase: PHASE, started_at: new Date().toISOString(), steps: [] }; let failures = 0;
class C { constructor() { this.jar = {}; }
  async req(method, p, body, headers = {}) { const h = { 'user-agent': 'bpay-live-test-v5', ...headers }; const ck = Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; '); if (ck) h.cookie = ck;
    if (body !== undefined) h['content-type'] = 'application/json'; if (method !== 'GET') h.origin = BASE;
    const res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const setc = res.headers.getSetCookie(); for (const c of setc) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) {} return { status: res.status, text, json, headers: res.headers, setCookie: setc.length }; }
  get(p, h) { return this.req('GET', p, undefined, h); } post(p, b, h) { return this.req('POST', p, b ?? {}, h); } }
const redact = (s) => String(s).replace(/bpk_[A-Za-z0-9_-]+/g, 'bpk_[redacted]');
function check(label, cond, r, expect) { const st = { label, pass: !!cond, expected: expect, status: r ? r.status : null, body: r ? redact(String(r.json ? JSON.stringify(r.json) : (r.text ?? '')).slice(0, 200)) : null }; ev.steps.push(st); if (!cond) failures++; console.log((cond ? 'PASS ' : 'FAIL ') + label + ' -> ' + (r ? r.status : '') + ' ' + String(st.body || '').slice(0, 110)); }
const M = new C(); const anon = new C();
const H = { 'x-maint-key': process.env.MAINT_KEY };
if (PHASE === 'digest') {
  const r = await anon.get('/api/staff/maint-export', H); const d = {};
  for (const [t, rows] of Object.entries(r.json.tables)) d[t] = { n: rows.length, sha: crypto.createHash('sha256').update(JSON.stringify(t === 'settings' ? rows.filter((x) => x.k !== 'last_full_backup_at') : rows)).digest('hex').slice(0, 16) };
  fs.writeFileSync(OUT, JSON.stringify({ taken_at: new Date().toISOString(), digests: d }, null, 1)); console.log(JSON.stringify(d)); process.exit(0);
}
let r = await anon.get('/admin'); check('/admin logged out is 404', r.status === 404, r, 404);
r = await M.post('/api/staff/maint', { key: process.env.MAINT_KEY }); check('owner session via temporary key', r.status === 200, r, 200);
r = await M.get('/admin/api/backup/snapshots'); check('list weekly backups (owner)', r.status === 200 && Array.isArray(r.json.snapshots), r, '200 list');
ev.list_before = r.json && r.json.snapshots.map((s) => ({ name: s.name, size: s.size, trigger: s.trigger }));
r = await M.post('/admin/api/backup/snapshots', {}); if (r.status === 409) { ev.make_now_first = '409 while the automatic weekly backup was being written; retried'; await new Promise((s) => setTimeout(s, 5000)); r = await M.post('/admin/api/backup/snapshots', {}); }
check('Make backup now', r.status === 200 && /^weekly\/bpay-backup-\d{4}-\d{2}-\d{2}-\d{4}-[0-9a-f]{6}\.json$/.test(r.json.snapshot.key), r, '200 + IST-dated name');
const made = r.json.snapshot.key;
r = await M.get('/admin/api/backup/snapshots'); check('new backup is first in the list, with date and size', r.status === 200 && r.json.snapshots[0].key === made && r.json.snapshots[0].size > 1000 && /^\d{4}-\d{2}-\d{2}$/.test(r.json.snapshots[0].date_ist), r, 'newest first');
ev.list_after = r.json.snapshots.map((s) => ({ name: s.name, date_ist: s.date_ist, time_ist: s.time_ist, size: s.size, trigger: s.trigger }));
r = await M.get('/admin/api/backup/snapshots/download?key=' + encodeURIComponent(made));
let okv = false; try { okv = validate(r.json) === true; } catch (e) { ev.validate_error = e.message; }
check('download it (owner): restore validator accepts it', r.status === 200 && okv && r.json.format === 3 && /attachment/.test(r.headers.get('content-disposition')), { status: r.status, json: { counts: r.json && r.json.counts } }, 'valid backup');
ev.snapshot_counts = r.json.counts; ev.snapshot_bytes = r.text.length;
const full = await M.get('/admin/api/backup/full'); check('same shape as "Download full backup"', JSON.stringify(Object.keys(full.json.tables)) === JSON.stringify(Object.keys(r.json.tables)) && full.json.format === r.json.format && !('backup_state' in r.json.tables), full, 'same tables');
// backup key
r = await anon.get('/api/backup-export'); check('export without key: 401', r.status === 401, r, 401);
r = await M.get('/admin/api/backup-key'); ev.key_before = r.json && r.json.key;
r = await M.post('/admin/api/backup-key/new', { confirm: 'NEW' }); check('make backup key (owner)', r.status === 200 && /^bpk_/.test(r.json.key), r, '200');
let key = r.json.key;
r = await anon.get('/api/backup-export', { authorization: 'Bearer ' + key.slice(0, -2) + (key.endsWith('xy') ? 'ab' : 'xy') }); check('wrong key: 401', r.status === 401, r, 401);
r = await anon.get('/api/backup-export', { authorization: 'Bearer ' + key }); okv = false; try { okv = validate(r.json) === true; } catch (e) { ev.validate_error2 = e.message; }
check('right key: 200, parses as backup JSON the restore validator accepts', r.status === 200 && okv && r.setCookie === 0, { status: r.status, json: { counts: r.json && r.json.counts, filename: r.headers.get('content-disposition') } }, '200 valid');
fs.writeFileSync(OUT.replace(/\.json$/, '.export-sample.json'), r.text, { mode: 0o600 }); // for the local restore dry-run; deleted after
const kc = new C();
for (const p of ['/admin', '/admin/api/me', '/admin/api/backup/full', '/admin/api/backup/snapshots', '/admin/api/backup-key']) { const x = await kc.get(p, { authorization: 'Bearer ' + key }); check('key cannot open ' + p + ' (404)', x.status === 404, x, 404); }
for (const p of ['/api/me', '/api/wallet', '/api/requests']) { const x = await kc.get(p, { authorization: 'Bearer ' + key }); check('key cannot use ' + p + ' (401)', x.status === 401 || x.status === 404, x, '401'); }
{ const x = await kc.post('/admin/api/backup-key/new', { confirm: 'NEW' }, { authorization: 'Bearer ' + key }); check('key cannot make keys (404)', x.status === 404, x, 404); }
check('key never got a cookie', Object.keys(kc.jar).length === 0, null, 'no cookie');
r = await M.post('/admin/api/backup-key/off', {}); check('Turn off', r.status === 200 && r.json.key.on === false, r, 'off');
r = await anon.get('/api/backup-export', { authorization: 'Bearer ' + key }); check('key off: 401 at once', r.status === 401, r, 401);
r = await M.post('/admin/api/backup-key/new', { confirm: 'NEW' }); check('make the final key', r.status === 200, r, 200); key = r.json.key;
fs.writeFileSync(process.env.KEY_FILE, key + '\n', { mode: 0o600 }); fs.chmodSync(process.env.KEY_FILE, 0o600);
r = await anon.get('/api/backup-export', { authorization: 'Bearer ' + key }); check('final key works: 200', r.status === 200 && r.json && r.json.format === 3, { status: r.status }, 200);
r = await M.get('/admin/api/backup-key'); check('status shows On + last used + IP', r.json.key.on && !!r.json.key.last_used_at && !!r.json.key.last_used_ip, r, 'on');
r = await M.get('/admin/api/audit?q=backup'); const acts = (r.json.entries || []).map((e) => e.action);
check('audit log has snapshot, download, key, export (with IP), denied', ['backup.snapshot.create', 'backup.snapshot.download', 'backup_key.new', 'backup_key.off', 'backup_export.download', 'backup_export.denied'].every((a) => acts.includes(a)) && r.json.entries.filter((e) => e.action === 'backup_export.download').every((e) => e.ip), { status: r.status, json: [...new Set(acts)] }, 'all present');
check('the key is not in the audit log', !r.text.includes(key), null, 'absent');
ev.finished_at = new Date().toISOString(); ev.failures = failures; fs.writeFileSync(OUT, JSON.stringify(ev, null, 1)); console.log('FAILURES', failures);
