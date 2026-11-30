// v15 tests: one translation table for English / বাংলা / हिंदी, English by default (no auto-detect), the language saved per
// device and per account (customers.lang, staff.lang, owner = settings admin_lang), carried by backup/restore, and phone alerts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, mod } from './helpers.mjs';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
// load the tables + engine the way the browser does (customer bundle and admin bundle)
function engine({ stored = null, navLang = 'bn-IN', admin = true } = {}) {
  const store = stored ? { bp_lang: stored } : {};
  const ctx = { console, navigator: { language: navLang }, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: { body: null, addEventListener() {}, getElementById: () => null, documentElement: { classList: { toggle() {} } } } };
  ctx.window = ctx; ctx.window.confirm = () => true; ctx.window.alert = () => {}; ctx.window.prompt = () => '';
  vm.createContext(ctx);
  for (const f of ['src/public/i18n.js', ...(admin ? ['src/admin/i18n-admin.js'] : []), 'src/public/lang.js']) vm.runInContext(read(f), ctx);
  return { BPL: ctx.BPL, I: ctx.BP_I18N, store };
}
const KEEP = ['UTR', 'UPI', 'B Pay', 'JIO', 'Jio', 'Airtel', 'BSNL', '₹', 'OTP', 'BharatPe', 'WhatsApp'];

test('v15 every key of the translation table exists in all 3 languages (en = the key, bn, hi), placeholders and kept words intact', () => {
  const { I } = engine();
  const keys = Object.keys(I.T); assert.ok(keys.length > 1000, 'table has ' + keys.length + ' keys');
  for (const k of keys) {
    const row = I.T[k];
    assert.ok(Array.isArray(row) && row.length === 2, 'row shape: ' + k);
    const [bn, hi] = row;
    assert.ok(typeof bn === 'string' && bn.trim(), 'bn missing: ' + k); assert.ok(typeof hi === 'string' && hi.trim(), 'hi missing: ' + k);
    const ph = (s) => (s.match(/\{\d+\}/g) || []).sort().join();
    assert.equal(ph(bn), ph(k), 'bn placeholders: ' + k); assert.equal(ph(hi), ph(k), 'hi placeholders: ' + k);
    assert.ok(!/[০-৯०-९]/.test(bn + hi), 'numbers stay 0-9: ' + k);
    for (const t of KEEP) if (k.includes(t)) { assert.ok(bn.includes(t), `bn keeps ${t}: ${k}`); assert.ok(hi.includes(t), `hi keeps ${t}: ${k}`); }
    for (const d of k.match(/\d+/g) || []) { assert.ok(bn.includes(d) && hi.includes(d), `number ${d} kept: ${k}`); }
  }
  for (const p of I.P) { assert.ok(typeof p[0].exec === 'function' && p.length === 3 && p[1] && p[2], 'pattern has bn + hi: ' + p[0]); }
  // the customer bundle alone also has every key in both languages
  const c = engine({ admin: false }); for (const [k, r] of Object.entries(c.I.T)) assert.ok(r[0] && r[1], k);
});

test('v15→v21 English only: every visitor gets English (a saved bn/hi choice is ignored), no auto-detect', () => {
  for (const nav of ['bn-IN', 'hi-IN', 'en-US']) { const { BPL } = engine({ navLang: nav }); assert.equal(BPL.lang, 'en', nav); assert.equal(BPL.tr('Wallet'), 'Wallet'); }
  for (const s of ['bn', 'hi', 'xx']) { const { BPL } = engine({ stored: s }); assert.equal(BPL.lang, 'en', 'saved ' + s + ' is ignored'); assert.equal(BPL.tr('Wallet'), 'Wallet'); }
  assert.ok(!/navigator\.language/.test(read('src/public/app.main.js') + read('src/public/lang.js')), 'no auto-detect');
  // the bn/hi tables are no longer shipped in any bundle
  const w = read('site/_worker.js'); assert.ok(!w.includes('ওয়ালেট') || !w.includes('"Wallet": ["'), 'no translation table in the build');
});

test('v15→v21 engine: English passes through unchanged; choosing another language does nothing; no switcher', async () => {
  const { BPL, store } = engine({ stored: 'hi' });
  assert.equal(BPL.tr('You will earn ₹12.5 cashback'), 'You will earn ₹12.5 cashback');
  assert.equal(BPL.tr('Jio'), 'Jio'); assert.equal(BPL.tr('512398765401'), '512398765401');
  await BPL.set('bn'); assert.equal(BPL.lang, 'en'); assert.notEqual(store.bp_lang, 'bn-set');
  assert.equal(BPL.switcher(), ''); assert.equal(BPL.segment(), '');
});

test('v15→v21 no language switcher on the login screen, the customer header, Profile, the admin header + More, or /staff-login', () => {
  const app = read('src/public/app.main.js'); const adm = read('src/admin/admin.js');
  assert.ok(!/BPL\.segment\(\)/.test(app + adm), 'no Profile / More language card'); assert.ok(!/id="langcard"/.test(app + adm));
  assert.ok(!/data-langopen/.test(read('src/public/staff.html')), 'no switcher on /staff-login');
  for (const f of ['src/public/app.main.js', 'src/admin/admin.js']) {
    const s = read(f).replace(/const BP_HELP_(BN|HI) = `[^`]*`;/g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/[ঀ-৿]/.test(s), 'no Bengali script in English source: ' + f);
    assert.ok(!/\b(hoye|dhukbe|koro|kore dao|jabe)\b/.test(s), 'no Banglish in English source: ' + f);
  }
});

test('v15 customer language is saved on the account (en / bn / hi), refused otherwise, and travels in backup + restore', async () => {
  const { DB, env } = await freshEnv();
  const c = await signup(env, '9876501111', 'Rahim');
  assert.equal((await c.get('/api/me')).json.me.lang, '');
  for (const l of ['hi', 'bn', 'en', 'hi']) { const r = await c.post('/api/lang', { lang: l }); assert.equal(r.status, 200); assert.equal((await c.get('/api/me')).json.me.lang, l); }
  assert.equal((await c.post('/api/lang', { lang: 'fr' })).status, 400);
  assert.equal((await new Client(env).post('/api/lang', { lang: 'hi' })).status, 401);
  const admin = await adminLogin(env);
  const bk = JSON.parse((await admin.get('/admin/api/backup/full')).text);
  assert.equal(bk.tables.customers[0].lang, 'hi');
  await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' });
  assert.equal((await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: bk })).status, 200);
  assert.equal(DB.raw.prepare(`SELECT lang FROM customers`).get().lang, 'hi');
});

test('v15 owner language is saved on the server (settings admin_lang), returned by /me, and the migration added staff.lang (additive)', async () => {
  const { DB, env } = await freshEnv();
  const admin = await adminLogin(env);
  assert.equal((await admin.get('/admin/api/me')).json.lang, '');
  assert.equal((await admin.post('/admin/api/lang', { lang: 'bn' })).status, 200);
  assert.equal((await admin.get('/admin/api/me')).json.lang, 'bn');
  assert.equal((await admin.post('/admin/api/lang', { lang: 'xx' })).status, 400);
  assert.equal((await new Client(env).post('/admin/api/lang', { lang: 'bn' })).status, 404, 'no admin session = not found');
  assert.ok(DB.raw.prepare(`PRAGMA table_info(staff)`).all().some((r) => r.name === 'lang'));
  assert.ok(DB.raw.prepare(`PRAGMA table_info(customers)`).all().some((r) => r.name === 'lang'));
  const bk = JSON.parse((await admin.get('/admin/api/backup/full')).text);
  assert.ok(bk.tables.settings.some((r) => r.k === 'admin_lang' && r.v === 'bn'), 'owner language is in the backup');
});

test('v15 phone alerts are written in the reader\'s language; numbers, ₹ and UTR stay as they are', () => {
  const { pushFor } = mod._internals;
  const msg = { title: 'B Pay: New add-money UTR', body: '₹500 Add money · UTR xxxx1234', bodyParts: ['₹500 ', 'Add money', ' · UTR xxxx1234'], tag: 't', url: '/admin' };
  assert.equal(pushFor(msg, 'en'), msg);
  const bn = pushFor(msg, 'bn'); assert.match(bn.title, /^B Pay: /); assert.equal(bn.body, '₹500 টাকা যোগ · UTR xxxx1234');
  const hi = pushFor(msg, 'hi'); assert.equal(hi.body, '₹500 पैसे जोड़ें · UTR xxxx1234'); assert.equal(hi.url, '/admin');
  assert.equal(pushFor({ title: 'B Pay: Test alert', body: 'Alerts are working on this phone ✓' }, 'hi').body, 'इस फ़ोन पर अलर्ट चालू हैं ✓');
});
