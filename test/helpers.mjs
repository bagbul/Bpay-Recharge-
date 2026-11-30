// Test helpers: an in-memory D1, the built Worker, and cookie-keeping clients.
import path from 'node:path';
import crypto from 'node:crypto';
import { makeD1 } from './d1shim.mjs';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const mod = await import(path.join(root, 'site/_worker.js') + '?t=' + Date.now());
export const worker = mod.default;

export const ADMIN_PW = 'correct horse battery staple 42'; // test-only password for the local test admin row
export async function pbkdf2Hex(pw, saltHex, iter) {
  return crypto.pbkdf2Sync(pw, Buffer.from(saltHex, 'hex'), iter, 32, 'sha256').toString('hex');
}
// v2-style admin row (20000 iterations, no pw_iter column) — the format of Bagbul's live row.
export async function freshEnv({ adminPw = ADMIN_PW, v2 = false } = {}) {
  const DB = makeD1(':memory:');
  mod._internals.resetForTests();
  const salt = crypto.randomBytes(16).toString('hex');
  DB.raw.exec(`CREATE TABLE admins (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL)`);
  DB.raw.prepare(`INSERT INTO admins (username, pass_hash, salt, created_at) VALUES ('admin', ?, ?, ?)`).run(await pbkdf2Hex(adminPw, salt, 20000), salt, new Date().toISOString());
  if (v2) v2Tables(DB);
  return { DB, env: { DB } };
}
export function v2Tables(DB) {
  DB.raw.exec(`CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, mobile TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, balance REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
    CREATE TABLE sessions (token TEXT PRIMARY KEY, kind TEXT NOT NULL, subject_id INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE operators (code TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, region TEXT, enabled INTEGER NOT NULL DEFAULT 1, commission REAL NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, comm_type TEXT NOT NULL DEFAULT 'pct', cust_comm REAL NOT NULL DEFAULT 0, cust_type TEXT NOT NULL DEFAULT 'pct');
    CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL, type TEXT NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, amount REAL NOT NULL, note TEXT, entry_date TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT);
    INSERT INTO meta VALUES ('schema','2'),('seeded','2026-10-24');
    INSERT INTO operators (code,name,category,region,enabled,commission,sort) VALUES ('JIO','Jio','mobile','',1,0.5,0),('AIRTEL','Airtel','mobile','',1,0.5,1),('MSEDCL','MSEDCL (Maharashtra)','electricity','Maharashtra',1,0.6,12);
    INSERT INTO settings VALUES ('upi_id','9734984453@apl'),('support_phone','9734984453'),('upi_name','Bagbul Pay'),('provider_api_key','SECRET-SHOULD-NEVER-LEAK'),('upi_qr','data:image/png;base64,iVBORw0KGgo=');
    INSERT INTO sessions VALUES ('oldtoken','admin',1,'2026-10-01');`);
}

export class Client {
  constructor(env, ip = '10.0.0.1') { this.env = env; this.ip = ip; this.jar = {}; }
  async req(method, path, body, extraHeaders = {}) {
    const headers = new Headers({ 'cf-connecting-ip': this.ip, 'user-agent': 'node-test', ...extraHeaders });
    const ck = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ');
    if (ck) headers.set('cookie', ck);
    let b;
    if (body !== undefined) { if (!headers.has('content-type')) headers.set('content-type', 'application/json'); b = typeof body === 'string' ? body : JSON.stringify(body); }
    const res = await worker.fetch(new Request('https://bpay.sites.tab.bot' + path, { method, headers, body: b }), this.env);
    for (const c of res.headers.getSetCookie()) { const [kv, ...attrs] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (attrs.some((a) => /max-age=0/i.test(a))) delete this.jar[k]; else this.jar[k] = v; }
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer()); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, text, json, headers: res.headers };
  }
  get(p, h) { return this.req('GET', p, undefined, h); }
  post(p, b, h) { return this.req('POST', p, b ?? {}, h); }
}
export async function signup(env, mobile, name = 'Test Customer', ip) {
  const c = new Client(env, ip || '10.1.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250));
  const r = await c.post('/api/auth/signup', { name, mobile, dob: '1990-05-17', password: 'cust-pass-123' });
  if (r.status !== 200) throw new Error('signup failed ' + r.text);
  return c;
}
export async function adminLogin(env, pw = ADMIN_PW, ip = '10.9.9.9') {
  const a = new Client(env, ip);
  const r = await a.post('/api/staff/login', { password: pw });
  if (r.status !== 200) throw new Error('admin login failed ' + r.text);
  return a;
}
let utrN = 100000000000 + Math.floor(Math.random() * 1e9);
export const nextUtr = () => String(++utrN);
