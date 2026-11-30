// Bagbul Pay v3 — Cloudflare Worker (D1 "DB"). Every page, script and API goes through this file.
// Security model in short: cookie sessions (random token, stored as SHA-256), server-side checks on every
// write, amounts in paise computed on the server, admin pages served only to a valid admin session.
import { SERIES } from './series.js';
import { COMMON_PASSWORDS } from './common-passwords.js';
import { ASSETS_MAP } from './assets.gen.js';

// Set ONLY in a temporary maintenance build (SHA-256 of a one-off key held outside the code). Empty = disabled.
const MAINT_KEY_SHA256 = '';

const ADMIN_EMAIL = 'bagbulshops@gmail.com';
const SCHEMA_VERSION = '4';
// Additive feature tables (tickets, provider ledger) and new default settings, on top of schema 4. Bumping it re-runs the
// idempotent CREATE ... IF NOT EXISTS / INSERT OR IGNORE steps once; nothing is ever dropped or overwritten.
const EXT_VERSION = '11'; // 11: v24 hardening (customers.mobile_verified + deleted_at, push_subs.keep_until, delete_requests); 10: ai_chat (v21 Talk to Arjun); 9: ai_runs + ai_media (v20 AI Team);  8: staff.lang (v15 language per staff account);  7: bp_checks (BharatPe auto-check);  6: push_keys + push_subs (Web Push); 5: sess.remembered + sess.last_seen (owner "Remember this phone")
// Owner (password + Google), staff/manager and customer sessions: 365 days, sliding, with or without "remember".
// A session ends only on Logout, "Log out all devices", staff disabled/removed, customer blocked, or a backup restore
// (plus the existing rules: password change signs out other devices, password login switched off, Google admin email check).
const SESSION_MS = 365 * 86400e3;
const SESSION_SLIDE_WRITE_MS = 3600e3; // each authenticated request pushes expiry + idle to now+365d; written to the DB at most once an hour per session
const MAINT_TTL_MS = 8 * 3600e3, MAINT_IDLE_MS = 60 * 60e3; // temporary maintenance-key sessions only: unchanged 8 h / 1 h, not sliding
const LOCK_BASE_MS = 15 * 60e3, LOCK_MAX_MS = 24 * 3600e3; // owner/admin password lock: 15 min doubling to 24 h
// v24 (owner's rules, 26 Oct 2026): customer password lock 15 min doubling to 2 h at most; owner, manager and staff sessions last
// 8 hours at most and end after 1 hour without use (enforced in createSession() and loadSession() below). Customers keep 365 days.
const CUST_LOCK_MAX_MS = 2 * 3600e3;
const ADMIN_SESSION_MAX_MS = 8 * 3600e3, ADMIN_IDLE_MS = 60 * 60e3, ADMIN_IDLE_WRITE_MS = 60e3;
const PUSH_KEEP_MS = 30 * 86400e3; // a phone's new-request alerts outlive its 8 h admin session (until logout or 30 days after its last sign-in)
const ADMIN_MIN_PW = 12, CUST_MIN_PW = 10; // v24: customers 10+ (new passwords and changes; older shorter passwords still log in)
const COOKIE_ADMIN = '__Host-bpa', COOKIE_CUST = '__Host-bpc';

const nowIso = () => new Date().toISOString();
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const newRef = (p) => p + Date.now().toString(36).toUpperCase().slice(-6) + randHex(3).toUpperCase();

// ---------------------------------------------------------------- money (integer paise everywhere)
// Parse a rupee amount typed by a person: digits with up to 2 decimals. Returns paise or null.
function toPaise(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const [r, d = ''] = s.split('.');
  return Number(r) * 100 + Number((d + '00').slice(0, 2));
}
const rupees = (p) => (Number(p || 0) / 100);
const fmtR = (p) => '₹' + (Number(p || 0) / 100).toFixed(2).replace(/\.00$/, '');
function rateAmount(amountPaise, val, type) {
  const v = Number(val || 0);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return type === 'flat' ? Math.round(v * 100) : Math.round(amountPaise * v / 100);
}

// ---------------------------------------------------------------- responses + headers
const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  'cross-origin-resource-policy': 'same-origin',
};
// Firebase Auth needs: its SDK (gstatic), Google sign-in popup/redirect (authDomain + apis.google.com), reCAPTCHA for phone OTP.
const CSP_PUBLIC = `default-src 'self'; script-src 'self' https://www.gstatic.com https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://www.gstatic.com https://www.google.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com https://www.google.com; frame-src 'self' https://*.firebaseapp.com https://*.web.app https://www.google.com https://recaptcha.google.com https://accounts.google.com; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
const CSP_ADMIN = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
const CSP_API = `default-src 'none'; frame-ancestors 'none'`;
// v23: the owner's admin pages (served only to a signed-in admin) may use THEIR OWN microphone: v21 "Talk to Arjun" 🎤 and "Record my voice".
// microphone=() blocked both in every browser. Customer pages, APIs and files keep microphone=(); nothing else changes.
const ADMIN_EXTRA_HEADERS = { 'permissions-policy': 'camera=(), microphone=(self), geolocation=(), payment=()' };

function withHeaders(res, csp, extra = {}) {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(BASE_HEADERS)) h.set(k, v);
  h.set('content-security-policy', csp || CSP_API);
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const fail = (message, status = 400, extra = {}) => json({ ok: false, error: message, ...extra }, status);
const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || {}; } }
const bad = (msg, status = 400, extra) => { throw new HttpError(status, msg, extra); };

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
// Session cookies (admin + customer) are SameSite=Lax so they are sent when the app is opened from the home-screen icon or the
// Android app (an outside-app launch counts as cross-site, and Strict cookies are dropped on it). Cross-site POSTs still never carry
// them (Lax), and every state-changing /api and /admin/api request is also refused unless it comes from this site (see handle()).
const setCookie = (name, value, maxAgeSec) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
const clearCookie = (name) => `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
const clientIp = (req) => req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || 'unknown';
const clientUa = (req) => String(req.headers.get('user-agent') || '').slice(0, 160);

async function readBody(req) {
  const ct = req.headers.get('content-type') || '';
  if (ct.split(';')[0].trim().toLowerCase() !== 'application/json') bad('Send JSON', 415); // v23: the type itself (not "text/plain; x=application/json")
  const len = Number(req.headers.get('content-length') || 0);
  if (len > 3_000_000) bad('Request too large', 413);
  const text = await req.text();
  if (text.length > 3_000_000) bad('Request too large', 413);
  try { const b = JSON.parse(text || '{}'); if (!b || typeof b !== 'object' || Array.isArray(b)) bad('Bad request'); return b; }
  catch (e) { if (e instanceof HttpError) throw e; bad('Bad JSON'); }
}

// ---------------------------------------------------------------- input validation
const V = {
  mobile(v) { const m = String(v ?? '').replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(m) ? m : null; },
  name(v) { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length >= 2 && s.length <= 60 && !/[<>{}\u0000-\u001f]/.test(s) ? s : null; },
  text(v, max = 200) { const s = String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim(); return s.slice(0, max); },
  utr(v) { const s = String(v ?? '').trim(); return /^\d{12}$/.test(s) ? s : null; },
  account(v, category) {
    const s = String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (['mobile', 'postpaid', 'giftcard'].includes(category)) return V.mobile(s);
    return /^[A-Z0-9\-\/_.]{3,30}$/.test(s) ? s : null;
  },
  // Date of birth: a real calendar date, age 10 to 110 years (IST "today").
  dob(v) {
    const s = String(v ?? '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const d = new Date(s + 'T00:00:00Z'); if (isNaN(d) || d.toISOString().slice(0, 10) !== s) return null;
    const today = new Date(Date.now() + 5.5 * 3600e3); const y = today.getUTCFullYear(), md = today.toISOString().slice(5, 10);
    const age = y - d.getUTCFullYear() - (md < s.slice(5) ? 1 : 0);
    return age >= 10 && age <= 110 ? s : null;
  },
  email(v) { const s = String(v ?? '').trim().toLowerCase(); return s.length <= 120 && /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(s) && !s.includes('..') ? s : null; },
  date(v) { const s = String(v ?? ''); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) ? s : null; },
  key(v) { const s = String(v ?? '').trim().toLowerCase(); return /^[a-z][a-z0-9_]{1,23}$/.test(s) ? s : null; },
  code(v) { const s = String(v ?? '').trim().toUpperCase(); return /^[A-Z0-9_]{2,16}$/.test(s) ? s : null; },
  int(v, min, max) { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; },
  rate(v) { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 1000) / 1000 : null; },
  url(v) { const s = String(v ?? '').trim(); if (!s) return ''; try { const u = new URL(s); return ['https:', 'upi:'].includes(u.protocol) && s.length <= 500 ? s : null; } catch (_) { return null; } },
  upi(v) { const s = String(v ?? '').trim(); return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(s) ? s : null; },
};

// ---------------------------------------------------------------- crypto: passwords
async function pbkdf2(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return hex(bits);
}
const PW_ITER = 100000;
async function hashPassword(pw) { const salt = randHex(16); return { salt, hash: await pbkdf2(pw, salt, PW_ITER), iter: PW_ITER }; }
function safeEqual(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
async function checkPassword(pw, row) {
  if (!row || !row.pass_hash || !row.salt) { await pbkdf2(String(pw), 'ab'.repeat(16), 1000); return false; }
  return safeEqual(await pbkdf2(String(pw), row.salt, row.pw_iter || 20000), row.pass_hash);
}

// ---------------------------------------------------------------- catalog seeds (base data only — never sample plans)
const CIRCLES = ['West Bengal', 'Kolkata', 'Assam', 'Bihar & Jharkhand', 'Odisha', 'North East', 'Delhi NCR', 'Mumbai',
  'Maharashtra & Goa', 'Gujarat', 'Karnataka', 'Tamil Nadu', 'Chennai', 'Kerala', 'Andhra Pradesh & Telangana',
  'UP East', 'UP West', 'Rajasthan', 'Madhya Pradesh', 'Punjab', 'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir'];
const CIRCLE_CODES = { WB: 'West Bengal', KO: 'Kolkata', AS: 'Assam', BR: 'Bihar & Jharkhand', OR: 'Odisha', NE: 'North East', DL: 'Delhi NCR', MU: 'Mumbai',
  MH: 'Maharashtra & Goa', GJ: 'Gujarat', KA: 'Karnataka', TN: 'Tamil Nadu', CH: 'Chennai', KL: 'Kerala', AP: 'Andhra Pradesh & Telangana', UE: 'UP East', UP: 'UP East',
  UW: 'UP West', RJ: 'Rajasthan', MP: 'Madhya Pradesh', PB: 'Punjab', HR: 'Haryana', HP: 'Himachal Pradesh', JK: 'Jammu & Kashmir' };
const SERIES_OPS = { J: 'JIO', A: 'AIRTEL', V: 'VI', B: 'BSNL' };

const SERVICES_SEED = [
  ['mobile', 'Mobile Recharge', 'phone', 'mobile', 'Mobile number'],
  ['postpaid', 'Postpaid', 'receipt', 'postpaid', 'Postpaid mobile number'],
  ['dth', 'DTH', 'dish', 'dth', 'Subscriber / Customer ID'],
  ['electricity', 'Electricity', 'bolt', 'electricity', 'Consumer number'],
  ['broadband', 'Broadband', 'wifi', 'broadband', 'Account / Customer ID'],
  ['gas', 'Gas / LPG', 'flame', 'gas', 'Consumer / LPG ID'],
  ['water', 'Water', 'drop', 'water', 'Consumer / Connection number'],
  ['fastag', 'FASTag', 'car', 'fastag', 'Vehicle number'],
  ['giftcard', 'Google Play Gift Card', 'gift', 'giftcard', 'WhatsApp number to send the code'],
];
// Operators/billers seeded only when missing (existing rows and his rates are never overwritten).
const OPERATORS_SEED = [
  ['JIO', 'Jio', 'mobile', ''], ['AIRTEL', 'Airtel', 'mobile', ''], ['VI', 'Vi (Vodafone Idea)', 'mobile', ''], ['BSNL', 'BSNL', 'mobile', ''],
  ['TATAPLAY', 'Tata Play', 'dth', ''], ['AIRTELDTH', 'Airtel Digital TV', 'dth', ''], ['DISHTV', 'Dish TV', 'dth', ''], ['SUNDIRECT', 'Sun Direct', 'dth', ''], ['D2H', 'd2h', 'dth', ''],
  ['WBSEDCL', 'WBSEDCL (West Bengal)', 'electricity', 'West Bengal'], ['CESC', 'CESC Limited (Kolkata)', 'electricity', 'Kolkata'],
  ['JIOPOST', 'Jio Postpaid', 'postpaid', ''], ['AIRTELPOST', 'Airtel Postpaid', 'postpaid', ''], ['VIPOST', 'Vi Postpaid', 'postpaid', ''], ['BSNLPOST', 'BSNL Postpaid', 'postpaid', ''],
  ['JIOFIBER', 'JioFiber', 'broadband', ''], ['AIRTELFIBER', 'Airtel Xstream Fiber', 'broadband', ''], ['BSNLFIBRE', 'BSNL Bharat Fibre', 'broadband', ''],
  ['INDANE', 'Indane Gas (LPG)', 'gas', ''], ['BHARATGAS', 'Bharat Gas (LPG)', 'gas', ''], ['HPGAS', 'HP Gas (LPG)', 'gas', ''],
  ['FASTAG', 'FASTag (any bank)', 'fastag', ''], ['GPLAY', 'Google Play Gift Card', 'giftcard', ''],
];

const DEFAULT_SETTINGS = {
  app_name: 'B Pay', shop_name: 'B Pay', logo_text: 'BP', support_phone: '', support_whatsapp: '',
  announcement: '', shop_closed: '0', closed_message: 'Shop is closed now. Please try again later.',
  min_amount: '10', max_amount: '10000',
  upi_id: '', upi_name: 'B Pay', upi_qr: '', custom_pay_link: '',
  pay_upi_link: '1', pay_qr: '1', pay_copy_upi: '1', pay_custom_link: '0',
  allow_wallet_use: '1', add_money_enabled: '0', min_add: '10', max_add: '10000',
  firebase_api_key: '', firebase_auth_domain: '', firebase_project_id: '', firebase_app_id: '', phone_otp_enabled: '0',
  customer_password_login: '1', admin_password_login_disabled: '0',
  last_full_backup_at: '',
  // v4: WhatsApp message templates ({name} {service} {amount} {number} {utr} {reason}, plus {ref} {shop} {cashback})
  tpl_done: 'Hi {name}, your {service} of {amount} for {number} is done ✅\nUTR: {utr}\nRef: {ref}\nThank you - {shop}',
  tpl_rejected: 'Hi {name}, sorry, your {service} of {amount} for {number} could not be done ❌\nReason: {reason}\nUTR: {utr}\nRef: {ref}\nIf you paid by UPI, please contact us for your refund - {shop}',
  tpl_custom: 'Hi {name}, about your {service} of {amount} for {number} (Ref {ref}): ',
  // v4: provider (Lapu / wholesale) balance tracker
  provider_auto_deduct: '1', provider_minus_commission: '1', provider_low_limit: '500',
  // v4 batch 2: the most cashback one request can get in total (normal + offer + promo), in ₹; empty = only "never more than the amount"
  cashback_cap: '',
};
const TEMPLATE_KEYS = ['tpl_done', 'tpl_rejected', 'tpl_custom'];
const TEMPLATE_MAX = 1000;
const PROVIDER_SETTINGS = ['provider_auto_deduct', 'provider_minus_commission', 'provider_low_limit'];
// Support tickets
const TICKET_CATS = { not_received: 'Recharge not received', wrong_number: 'Wrong number or operator', payment: 'Payment / UTR problem', cashback: 'Cashback or wallet', other: 'Other' };
const MY_NUMBERS_MAX = 10;
const TICKET_MAX_OPEN = 5, TICKET_MSG_MAX = 500, TICKET_REPLY_MAX = 1000;
// Keys an admin can change through the normal Settings form (security keys have their own rules).
const EDITABLE_SETTINGS = ['app_name', 'shop_name', 'support_phone', 'support_whatsapp', 'announcement', 'shop_closed', 'closed_message',
  'min_amount', 'max_amount', 'upi_id', 'upi_name', 'upi_qr', 'custom_pay_link', 'pay_upi_link', 'pay_qr', 'pay_copy_upi', 'pay_custom_link',
  'allow_wallet_use', 'add_money_enabled', 'min_add', 'max_add', 'cashback_cap', ...TEMPLATE_KEYS];
const FIREBASE_KEYS = ['firebase_api_key', 'firebase_auth_domain', 'firebase_project_id', 'firebase_app_id'];
const SECURITY_SETTINGS = [...FIREBASE_KEYS, 'phone_otp_enabled', 'customer_password_login', 'admin_password_login_disabled'];
const firebaseConfig = (s) => FIREBASE_KEYS.every((k) => s[k]) ? { apiKey: s.firebase_api_key, authDomain: s.firebase_auth_domain, projectId: s.firebase_project_id, appId: s.firebase_app_id } : null;
// Old keys from v1/v2 that may hold secrets: kept in the DB untouched, never sent anywhere, never in backups.
// v13 BharatPe auto-check: stored in settings but kept like the VAPID private key (never in any API response, backup, restore, Excel
// or maintenance dump; a restore leaves them as they are). The token itself is write-only: only "saved" + its last 4 characters are ever shown.
const BP_KEYS = ['bharatpe_merchant_id', 'bharatpe_token', 'bharatpe_enabled', 'bharatpe_state', 'bharatpe_state_at', 'bharatpe_alert_at', 'bharatpe_last_test'];
// v20 AI Team: the Gemini key, the Meta (Facebook/Instagram) IDs + token and the AI preferences. All hidden: never in any API
// response (only "saved · …last4"), backup, Excel, restore or maintenance dump; restore and reset leave them as they are.
const AI_KEYS = ['ai_gemini_key', 'ai_model', 'ai_cap', 'ai_pending_min', 'ai_auto', 'ai_last_test', 'meta_enabled', 'meta_page_id', 'meta_fb_token', 'meta_ig_id'];
const HIDDEN_SETTINGS = ['provider_api_key', 'razorpay_key_secret', 'razorpay_key_id', 'provider_member_id', 'provider_url', 'provider_name', 'provider_mode', ...BP_KEYS, ...AI_KEYS];

// ---------------------------------------------------------------- schema + migration
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS operators (code TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, region TEXT, enabled INTEGER NOT NULL DEFAULT 1, commission REAL NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, mobile TEXT UNIQUE, email TEXT, firebase_uid TEXT UNIQUE, phone TEXT,
     pass_hash TEXT, salt TEXT, pw_iter INTEGER, balance INTEGER NOT NULL DEFAULT 0, on_hold INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, last_login_at TEXT,
     CHECK (balance >= 0), CHECK (on_hold >= 0), CHECK (on_hold <= balance), CHECK (status IN ('active','blocked')))`,
  `CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL,
     service_key TEXT NOT NULL, service_name TEXT, category TEXT, operator_code TEXT, operator_name TEXT, circle TEXT, account TEXT NOT NULL,
     plan_id INTEGER, plan_desc TEXT, amount INTEGER NOT NULL, wallet_used INTEGER NOT NULL DEFAULT 0, pay_amount INTEGER NOT NULL,
     utr TEXT UNIQUE, exp_earned INTEGER NOT NULL DEFAULT 0, exp_cashback INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0, cashback INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'pending', reason TEXT, op_ref TEXT, admin_note TEXT, done_by TEXT, done_at TEXT, claim TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     CHECK (amount > 0), CHECK (wallet_used >= 0), CHECK (pay_amount >= 0), CHECK (wallet_used + pay_amount = amount),
     CHECK (status IN ('pending','success','rejected')), CHECK (cashback >= 0), CHECK (utr IS NULL OR length(utr) = 12))`,
  `CREATE INDEX IF NOT EXISTS req_cust ON requests(customer_id, id)`,
  `CREATE INDEX IF NOT EXISTS req_status ON requests(status, id)`,
  `CREATE INDEX IF NOT EXISTS req_done ON requests(done_at)`,
  `CREATE TABLE IF NOT EXISTS utrs (utr TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, created_at TEXT NOT NULL, CHECK (length(utr) = 12))`,
  `CREATE TABLE IF NOT EXISTS topups (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL, amount INTEGER NOT NULL,
     utr TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', reason TEXT, done_by TEXT, done_at TEXT, claim TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     CHECK (amount > 0), CHECK (status IN ('pending','approved','rejected')), CHECK (length(utr) = 12))`,
  `CREATE TABLE IF NOT EXISTS wallet_tx (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL,
     balance_after INTEGER, ref TEXT, note TEXT, by TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS wtx_cust ON wallet_tx(customer_id, id)`,
  `CREATE TABLE IF NOT EXISTS saved_numbers (customer_id INTEGER NOT NULL, service_key TEXT NOT NULL, account TEXT NOT NULL, operator_code TEXT, circle TEXT, nickname TEXT, last_at TEXT NOT NULL,
     PRIMARY KEY (customer_id, service_key, account))`,
  `CREATE TABLE IF NOT EXISTS services (key TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'star', category TEXT NOT NULL, account_label TEXT NOT NULL DEFAULT 'Account number',
     hint TEXT, enabled INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS plans (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_code TEXT NOT NULL, circle TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'popular',
     price INTEGER NOT NULL, validity TEXT, data TEXT, benefits TEXT, enabled INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     CHECK (price > 0))`,
  `CREATE INDEX IF NOT EXISTS plans_op ON plans(operator_code, circle)`,
  `CREATE TABLE IF NOT EXISTS offers (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, subtitle TEXT, color TEXT NOT NULL DEFAULT 'indigo', service_key TEXT,
     active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cashbook (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT, entry_date TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT,
     CHECK (kind IN ('income','expense')), CHECK (amount > 0))`,
  `CREATE INDEX IF NOT EXISTS cashbook_date ON cashbook(entry_date)`,
  `CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, before TEXT, after TEXT, ip TEXT, ua TEXT)`,
  `CREATE INDEX IF NOT EXISTS audit_action ON audit(action, id)`,
  `CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END`,
  `CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END`,
  `CREATE TABLE IF NOT EXISTS sess (id_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, subject_id INTEGER NOT NULL, method TEXT NOT NULL, email TEXT, must_change INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, idle_until INTEGER NOT NULL, ip TEXT, ua TEXT)`,
  `CREATE INDEX IF NOT EXISTS sess_subject ON sess(kind, subject_id)`,
  `CREATE TABLE IF NOT EXISTS guard (k TEXT PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, locks INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, last_fail INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS rate (k TEXT NOT NULL, ts INTEGER NOT NULL)`,
  // v4 (additive): support tickets, their messages, and the provider (Lapu/wholesale) balance ledger
  `CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL, request_id INTEGER NOT NULL, request_ref TEXT NOT NULL,
     category TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', admin_unread INTEGER NOT NULL DEFAULT 1, customer_unread INTEGER NOT NULL DEFAULT 0,
     closed_by TEXT, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     CHECK (status IN ('open','replied','closed')), CHECK (category IN ('not_received','wrong_number','payment','cashback','other')))`,
  `CREATE INDEX IF NOT EXISTS tickets_cust ON tickets(customer_id, id)`,
  `CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status, id)`,
  `CREATE TABLE IF NOT EXISTS ticket_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, by TEXT, created_at TEXT NOT NULL,
     CHECK (sender IN ('customer','admin')), CHECK (length(body) BETWEEN 1 AND 1000))`,
  `CREATE INDEX IF NOT EXISTS tmsg_ticket ON ticket_msgs(ticket_id, id)`,
  `CREATE TABLE IF NOT EXISTS provider_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, amount INTEGER NOT NULL, balance_after INTEGER NOT NULL, ref TEXT, note TEXT,
     entry_date TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT, CHECK (kind IN ('set','topup','done')))`,
  `CREATE INDEX IF NOT EXISTS prov_date ON provider_ledger(entry_date)`,
  // v4 batch 2 (additive): promo codes, their uses (reserved at submit, used at Done, released at Reject), happy hours / festival offers
  `CREATE TABLE IF NOT EXISTS promo_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'pct', value REAL NOT NULL,
     max_cashback INTEGER NOT NULL DEFAULT 0, min_amount INTEGER NOT NULL DEFAULT 0, valid_from TEXT, valid_to TEXT, usage_limit INTEGER NOT NULL DEFAULT 0,
     one_per_customer INTEGER NOT NULL DEFAULT 1, services TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     CHECK (kind IN ('pct','flat')), CHECK (value > 0), CHECK (max_cashback >= 0), CHECK (min_amount >= 0), CHECK (usage_limit >= 0))`,
  `CREATE TABLE IF NOT EXISTS promo_uses (id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, request_ref TEXT NOT NULL UNIQUE,
     amount INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
     CONSTRAINT promo_limit CHECK (status IN ('reserved','used','released')))`,
  `CREATE INDEX IF NOT EXISTS promo_uses_p ON promo_uses(promo_id, status)`,
  `CREATE INDEX IF NOT EXISTS promo_uses_c ON promo_uses(customer_id, promo_id)`,
  `CREATE TABLE IF NOT EXISTS happy_hours (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'happy', service_key TEXT NOT NULL DEFAULT '',
     extra_pct REAL NOT NULL, days TEXT NOT NULL DEFAULT '', start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '', start_date TEXT NOT NULL DEFAULT '', end_date TEXT NOT NULL DEFAULT '',
     active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, CHECK (kind IN ('happy','festival')), CHECK (extra_pct > 0 AND extra_pct <= 100))`,
  `CREATE INDEX IF NOT EXISTS rate_k ON rate(k, ts)`,
  // v4 batch 3 (additive): staff accounts (Google sign-in only) and private customer notes/tags (never in a customer response)
  `CREATE TABLE IF NOT EXISTS staff (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT, last_login_at TEXT, CHECK (role IN ('staff','manager')))`,
  `CREATE TABLE IF NOT EXISTS customer_notes (customer_id INTEGER PRIMARY KEY, note TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, updated_by TEXT)`,
  // v5 (additive): weekly backup bookkeeping + the backup-only key (hash only). Deliberately NOT in the backup, restore or reset.
  `CREATE TABLE IF NOT EXISTS backup_state (k TEXT PRIMARY KEY, v TEXT, n INTEGER)`,
  // v12 (additive): Web Push. push_keys holds the VAPID key pair (private key server-side only: never returned by any API, backup,
  // Excel, restore, reset or maintenance dump). push_subs = admin phones that turned the bell ON. Neither is in backup/restore.
  `CREATE TABLE IF NOT EXISTS push_keys (k TEXT PRIMARY KEY, pub TEXT NOT NULL, priv TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS push_subs (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
     user_key TEXT NOT NULL, role TEXT NOT NULL, email TEXT, sess_hash TEXT NOT NULL, ua TEXT, created_at TEXT NOT NULL, last_ok_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_key)`,
  // v13 (additive): BharatPe auto-check results, one row per checked request/add-money (ref). Not in backup/restore (a hint for the owner, not money).
  `CREATE TABLE IF NOT EXISTS bp_checks (ref TEXT PRIMARY KEY, kind TEXT NOT NULL, utr TEXT NOT NULL, amount INTEGER NOT NULL, result TEXT NOT NULL DEFAULT 'pending',
     tries INTEGER NOT NULL DEFAULT 0, last_at INTEGER, verified_at TEXT, created_at TEXT NOT NULL,
     CHECK (kind IN ('request','topup')), CHECK (result IN ('pending','verified','not_found','error')))`,
  // v20 (additive): AI Team. ai_runs = each agent run (its output, whether Gemini wrote it); ai_media = generated images/videos stored in
  // R2 under a random key for Facebook/Instagram auto-post. Neither is in backup/restore (drafts, not money).
  `CREATE TABLE IF NOT EXISTS ai_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, ok INTEGER NOT NULL DEFAULT 1, ai INTEGER NOT NULL DEFAULT 0, kind TEXT,
     output TEXT NOT NULL, model TEXT, auto INTEGER NOT NULL DEFAULT 0, by TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ai_runs_agent ON ai_runs(agent, id)`,
  `CREATE TABLE IF NOT EXISTS ai_media (k TEXT PRIMARY KEY, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL)`,
  // v21 (additive): the owner's chat with Arjun (last 50 rows; in backups; owner words are masked before they are stored)
  `CREATE TABLE IF NOT EXISTS ai_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, text TEXT NOT NULL, lang TEXT, kind TEXT, data TEXT, status TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
  // v24 (additive): "Delete my account / data" requests from customers. The owner completes (anonymises) or rejects each one. In backup/restore.
  `CREATE TABLE IF NOT EXISTS delete_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending',
     created_at TEXT NOT NULL, done_at TEXT, done_by TEXT, note TEXT, CHECK (status IN ('pending','done','rejected','cancelled')))`,
  `CREATE INDEX IF NOT EXISTS delete_requests_cust ON delete_requests(customer_id, status)`,
];
const MIGRATIONS = [
  ['operators', 'comm_type', `TEXT NOT NULL DEFAULT 'pct'`],
  ['operators', 'cust_comm', `REAL NOT NULL DEFAULT 0`],
  ['operators', 'cust_type', `TEXT NOT NULL DEFAULT 'pct'`],
  ['admins', 'pw_iter', `INTEGER`],
  ['admins', 'pw_changed_at', `TEXT`],
  ['customers', 'dob', `TEXT`],
  // v4 batch 2 (additive)
  ['customers', 'lang', `TEXT`],
  ['saved_numbers', 'saved', `INTEGER NOT NULL DEFAULT 0`],
  ['requests', 'base_cashback', `INTEGER NOT NULL DEFAULT 0`],
  ['requests', 'offer_cashback', `INTEGER NOT NULL DEFAULT 0`],
  ['requests', 'offer_title', `TEXT`],
  ['requests', 'promo_code', `TEXT`],
  ['requests', 'promo_cashback', `INTEGER NOT NULL DEFAULT 0`],
  // v8 (additive): owner "Remember this phone" sessions + last seen for the active-sessions list
  ['sess', 'remembered', `INTEGER NOT NULL DEFAULT 0`],
  ['sess', 'last_seen', `INTEGER`],
  // v15 (additive): the language a staff member chose (en / bn / hi). staff is in backup/restore, so this column travels with it.
  ['staff', 'lang', `TEXT`],
  // v24 (additive): a typed mobile number is only contact info until a phone OTP proves it (1 = proved by OTP); deleted_at = the
  // customer's own "Delete my account / data" request was completed (profile anonymised, money records kept); keep_until = how long a
  // phone's alert subscription outlives its 8-hour admin session (explicit logout still removes it at once).
  ['customers', 'mobile_verified', `INTEGER NOT NULL DEFAULT 0`],
  ['customers', 'deleted_at', `TEXT`],
  ['push_subs', 'keep_until', `INTEGER`],
];

let ready = null;
async function ensureDb(DB) {
  if (!ready) ready = (async () => {
    let ver = null;
    let ext = null;
    try { ver = await DB.prepare(`SELECT v FROM meta WHERE k='schema'`).first('v'); ext = await DB.prepare(`SELECT v FROM meta WHERE k='schema_ext'`).first('v'); } catch (_) { ver = null; }
    if (ver === SCHEMA_VERSION && ext === EXT_VERSION) return;
    for (const s of SCHEMA) await DB.prepare(s).run();
    for (const [table, col, def] of MIGRATIONS) {
      const { results } = await DB.prepare(`PRAGMA table_info(${table})`).all();
      if (results.some((r) => r.name === col)) continue;
      try { await DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run(); }
      catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
    }
    await migrateLegacy(DB);
    // v24 one-time: phones already subscribed to alerts keep them for 30 days after this update, even though their old 365-day
    // admin sessions are cut to the new 8-hour rule (the next sign-in on that phone renews it).
    await DB.prepare(`UPDATE push_subs SET keep_until=? WHERE keep_until IS NULL`).bind(Date.now() + PUSH_KEEP_MS).run();
    await seedBase(DB);
    await brandOnce(DB);
    await DB.prepare(`INSERT INTO meta (k, v) VALUES ('schema', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(SCHEMA_VERSION).run();
    await DB.prepare(`INSERT INTO meta (k, v) VALUES ('schema_ext', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(EXT_VERSION).run();
    await DB.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('v3_migrated_at', ?)`).bind(nowIso()).run();
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

// One-time: the owner asked (Oct 2026) for the brand "B Pay" everywhere instead of "BAGBUL SHOPS" / "Bagbul Pay".
// Changes only those two settings, only if they still hold the old names, once, and writes it to the audit log.
async function brandOnce(DB) {
  if (await DB.prepare(`SELECT v FROM meta WHERE k='brand_bpay'`).first('v')) return;
  const { results } = await DB.prepare(`SELECT k, v FROM settings WHERE k IN ('app_name','shop_name')`).all();
  const before = {}, after = {}; const stmts = [];
  for (const r of results) if (['bagbul shops', 'bagbul pay'].includes(String(r.v || '').trim().toLowerCase())) { before[r.k] = r.v; after[r.k] = 'B Pay'; stmts.push(DB.prepare(`UPDATE settings SET v='B Pay' WHERE k=?`).bind(r.k)); }
  if (stmts.length) stmts.push(auditStmt(DB, { ip: 'server', ua: 'one-time update' }, 'system (brand change asked for by the owner)', 'settings.update', 'brand', before, after));
  stmts.push(DB.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('brand_bpay', ?)`).bind(nowIso()));
  await DB.batch(stmts);
}

async function tableExists(DB, name) { return !!(await DB.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).bind(name).first()); }
async function countRows(DB, name) { return Number(await DB.prepare(`SELECT COUNT(*) n FROM ${name}`).first('n')); }

// v1/v2 tables: users, transactions, sessions, ledger. Rows are moved into the v3 tables; an old table is
// dropped ONLY when it is empty (or after its rows were copied), so nothing is ever lost.
async function migrateLegacy(DB) {
  if (await tableExists(DB, 'ledger')) {
    const { results } = await DB.prepare(`SELECT * FROM ledger`).all();
    if (results.length && !(await DB.prepare(`SELECT v FROM meta WHERE k='ledger_copied'`).first('v'))) {
      const stmts = results.filter((r) => ['income', 'expense'].includes(r.kind) && Number(r.amount) > 0).map((r) => DB.prepare(`INSERT INTO cashbook (kind,amount,note,entry_date,created_at,created_by) VALUES (?,?,?,?,?,?)`)
        .bind(r.kind, Math.round(Number(r.amount) * 100), r.note || '', r.entry_date, r.created_at || nowIso(), r.created_by || 'admin'));
      stmts.push(DB.prepare(`INSERT OR IGNORE INTO meta (k,v) VALUES ('ledger_copied', ?)`).bind(nowIso()));
      await DB.batch(stmts);
    }
    if (!results.length) await DB.prepare(`DROP TABLE ledger`).run();
  }
  for (const t of ['sessions']) if (await tableExists(DB, t)) await DB.prepare(`DROP TABLE ${t}`).run(); // old bearer tokens: logged out
  for (const t of ['users', 'transactions']) if (await tableExists(DB, t) && (await countRows(DB, t)) === 0) await DB.prepare(`DROP TABLE ${t}`).run();
  await DB.prepare(`DELETE FROM meta WHERE k='seeded'`).run();
}

async function seedBase(DB) {
  const stmts = [];
  SERVICES_SEED.forEach(([key, name, icon, category, label], i) => stmts.push(DB.prepare(`INSERT OR IGNORE INTO services (key,name,icon,category,account_label,enabled,sort) VALUES (?,?,?,?,?,1,?)`).bind(key, name, icon, category, label, i)));
  const maxSort = Number(await DB.prepare(`SELECT COALESCE(MAX(sort),0) m FROM operators`).first('m'));
  OPERATORS_SEED.forEach(([code, name, category, region], i) => stmts.push(DB.prepare(`INSERT OR IGNORE INTO operators (code,name,category,region,enabled,commission,sort) VALUES (?,?,?,?,1,0,?)`).bind(code, name, category, region, maxSort + 1 + i)));
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) stmts.push(DB.prepare(`INSERT OR IGNORE INTO settings (k,v) VALUES (?,?)`).bind(k, v));
  await DB.batch(stmts);
  // Carry his v2 values into the new keys when they are still empty.
  await DB.prepare(`UPDATE settings SET v=(SELECT v FROM settings WHERE k='support_phone') WHERE k='support_whatsapp' AND COALESCE(v,'')=''`).run();
  // No default admin password, ever. The admin row is created only by a person, never by code.
}

// ---------------------------------------------------------------- settings
// Bagbul's own Firebase web config (project "bagbul-shops"). Not secret: Firebase web config is public by design.
// It is the built-in default used while the admin "Login & security" Firebase fields are all empty;
// filling those four fields in admin overrides it.
const BUILTIN_FIREBASE = {
  firebase_api_key: 'AIzaSyBWjrxJ0kU4czdZWE0mljfgRdHoIP84fpw',
  firebase_auth_domain: 'bagbul-shops.firebaseapp.com',
  firebase_project_id: 'bagbul-shops',
  firebase_app_id: '1:759141886970:web:679aa6d04d149e28bf5243',
};
async function getSettings(DB) {
  const { results } = await DB.prepare(`SELECT k, v FROM settings`).all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of results) s[r.k] = r.v ?? '';
  if (FIREBASE_KEYS.every((k) => !s[k])) {
    Object.assign(s, BUILTIN_FIREBASE);
    Object.defineProperty(s, '__fb_builtin', { value: true, enumerable: false });
  }
  return s;
}
const on = (v) => String(v) === '1';

// ---------------------------------------------------------------- audit log (append-only; DB triggers refuse UPDATE/DELETE)
const trimJson = (o) => { if (o === undefined || o === null) return null; const s = JSON.stringify(o); return s.length > 4000 ? s.slice(0, 4000) + '…' : s; };
function auditStmt(DB, ctx, actor, action, target, before, after) {
  return DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) VALUES (?,?,?,?,?,?,?,?)`)
    .bind(nowIso(), String(actor).slice(0, 120), action, target == null ? null : String(target).slice(0, 200), trimJson(before), trimJson(after), ctx.ip, ctx.ua);
}
const audit = (DB, ctx, actor, action, target, before, after) => auditStmt(DB, ctx, actor, action, target, before, after).run();
const adminActor = (a) => adminActor0(a) + (a.via_ai ? ' · via AI chat, confirmed by owner' : '');
const adminActor0 = (a) => a.method === 'staff' ? `${a.role} (Google ${a.email})` : a.method === 'google' ? `admin (Google ${a.email})` : a.method === 'maint' ? 'admin (temporary maintenance key)' : `admin (password, ${a.username})`;

// ---------------------------------------------------------------- login lockout (per account AND per IP, escalating)
// 5 wrong tries -> locked 15 min; each further lock doubles (30, 60 … up to 24 h). Quiet for 24 h -> back to 15 min.
async function guardCheck(DB, keys) {
  const now = Date.now();
  for (const k of keys) {
    const g = await DB.prepare(`SELECT * FROM guard WHERE k=?`).bind(k).first();
    if (g && g.locked_until > now) return Math.ceil((g.locked_until - now) / 60000);
  }
  return 0;
}
async function guardFail(DB, entries, maxMs = LOCK_MAX_MS) {
  const now = Date.now(); let lockedMin = 0;
  for (const [k, limit] of entries) {
    const g = (await DB.prepare(`SELECT * FROM guard WHERE k=?`).bind(k).first()) || { fails: 0, locks: 0, locked_until: 0, last_fail: 0 };
    let { fails, locks } = g;
    if (now - g.last_fail > 24 * 3600e3) { locks = 0; fails = 0; }
    fails += 1; let until = g.locked_until;
    if (fails >= limit) { locks += 1; fails = 0; const ms = Math.min(LOCK_BASE_MS * 2 ** (Math.min(locks, 20) - 1), maxMs); until = now + ms; lockedMin = Math.max(lockedMin, Math.ceil(ms / 60000)); }
    await DB.prepare(`INSERT INTO guard (k,fails,locks,locked_until,last_fail) VALUES (?,?,?,?,?) ON CONFLICT(k) DO UPDATE SET fails=excluded.fails, locks=excluded.locks, locked_until=excluded.locked_until, last_fail=excluded.last_fail`)
      .bind(k, fails, locks, until, now).run();
  }
  return lockedMin;
}
async function guardSuccess(DB, keys) { for (const k of keys) await DB.prepare(`UPDATE guard SET fails=0 WHERE k=?`).bind(k).run(); }
// v24 customer password lock (owner's rule): counted per number+IP together, per IP, and per number across all IPs.
//   - 5 wrong tries for one number from one IP  -> that number is locked FROM THAT IP (15 min, doubling, at most 2 h)
//   - 20 wrong tries from one IP (any numbers)   -> that IP is locked (15 min, doubling, at most 2 h)
//   - 30 wrong tries for one number from all IPs -> that number's password login is locked (15 min, doubling, at most 2 h)
// So one person typing wrong passwords for someone else's number locks themselves first, and nobody can lock a customer for more
// than 2 hours. Google sign-in never reads these locks. (Old v23 keys 'c:m:'/'c:ip:' are no longer read.)
const CUST_GUARD = [['c:mi:', 5], ['c:i:', 20], ['c:a:', 30]];
const custGuardKeys = (mobile, ip) => ['c:mi:' + mobile + '|' + ip, 'c:i:' + ip, 'c:a:' + mobile];
async function custGuardCheck(DB, mobile, ip) { return guardCheck(DB, custGuardKeys(mobile, ip)); }
async function custGuardFail(DB, mobile, ip) { const k = custGuardKeys(mobile, ip); return guardFail(DB, k.map((x, i) => [x, CUST_GUARD[i][1]]), CUST_LOCK_MAX_MS); }
async function custGuardSuccess(DB, mobile, ip) { return guardSuccess(DB, custGuardKeys(mobile, ip)); }
const custLockMsg = (min, settings) => `Too many wrong tries. Password login for this number is paused for ${min} min.` + (firebaseConfig(settings || {}) ? ' You can still sign in with Google right now.' : '');
// v24 customer password rule: 10 to 128 characters, not a common password, not the mobile number, not one repeated character.
function customerPasswordProblem(pw, mobile) {
  pw = String(pw || '');
  if (pw.length < CUST_MIN_PW || pw.length > 128) return `Password must be ${CUST_MIN_PW} to 128 characters`;
  const low = pw.toLowerCase();
  if (commonPwSet().has(low)) return 'This password is too common. Please choose a less common one (for example three random words).';
  const digits = pw.replace(/\D/g, '');
  if (mobile && digits.includes(String(mobile))) return 'Your password must not contain your mobile number';
  if (new Set(low).size < 4) return 'This password is too easy to guess. Please use more different characters.';
  if (/^\d+$/.test(pw) && ('01234567890123456789'.includes(pw) || '98765432109876543210'.includes(pw))) return 'This password is too easy to guess.';
  return null;
}
let commonPwMemo = null;
const commonPwSet = () => commonPwMemo || (commonPwMemo = new Set(COMMON_PASSWORDS.split('\n')));

// ---------------------------------------------------------------- simple rate limit (rows in a window)
async function rateHit(DB, key, limit, windowMs) {
  const now = Date.now();
  const n = Number(await DB.prepare(`SELECT COUNT(*) n FROM rate WHERE k=? AND ts>?`).bind(key, now - windowMs).first('n'));
  if (n >= limit) return false;
  await DB.prepare(`INSERT INTO rate (k, ts) VALUES (?, ?)`).bind(key, now).run();
  if (Math.random() < 0.02) await DB.prepare(`DELETE FROM rate WHERE ts<?`).bind(now - 2 * 86400e3).run();
  return true;
}

// ---------------------------------------------------------------- sessions (random token in cookie, SHA-256 in DB)
async function createSession(DB, ctx, kind, subjectId, method, extra = {}) {
  const token = randHex(32); const now = Date.now();
  // v24: owner, manager and staff (kind 'admin', every sign-in method) = 8 hours at most and 1 hour idle; customers = 365 days, sliding.
  const adminKind = kind === 'admin';
  const remembered = !adminKind;
  const ttl = adminKind ? ADMIN_SESSION_MAX_MS : SESSION_MS;
  const idle = adminKind ? ADMIN_IDLE_MS : SESSION_MS;
  await DB.prepare(`INSERT INTO sess (id_hash,kind,subject_id,method,email,must_change,created_at,expires_at,idle_until,ip,ua,remembered,last_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(await sha256(token), kind, subjectId, method, extra.email || null, extra.must_change ? 1 : 0, now, now + ttl, now + idle, ctx.ip, ctx.ua, remembered ? 1 : 0, now).run();
  if (Math.random() < 0.05) await DB.prepare(`DELETE FROM sess WHERE expires_at<? OR idle_until<?`).bind(now, now).run();
  return setCookie(kind === 'admin' ? COOKIE_ADMIN : COOKIE_CUST, token, Math.floor(ttl / 1000));
}
const SLID = new WeakMap(); // request -> refreshed session cookie, added to the response in fetch() unless the response sets that cookie itself
async function loadSession(DB, req, kind) {
  const token = parseCookies(req)[kind === 'admin' ? COOKIE_ADMIN : COOKIE_CUST];
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const idh = await sha256(token);
  const s = await DB.prepare(`SELECT * FROM sess WHERE id_hash=? AND kind=?`).bind(idh, kind).first();
  const now = Date.now();
  if (!s) return null;
  if (s.expires_at < now || s.idle_until < now) { await DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(idh).run(); return null; }
  if (kind === 'admin') {
    // v24 SERVER ENFORCEMENT of the owner/manager/staff session limits. Checked on every admin request (pages and APIs), from the
    // session's own created_at and last_seen, so sessions made by older builds (365 days) are cut to the same limits:
    //   - 8 hours after sign-in (ADMIN_SESSION_MAX_MS) the session is deleted, whatever is used;
    //   - 1 hour without any request (ADMIN_IDLE_MS) the session is deleted.
    // Use slides only the idle clock (written at most once a minute), never past the 8-hour limit.
    const hardEnd = Number(s.created_at) + ADMIN_SESSION_MAX_MS;
    const seen = Number(s.last_seen || s.created_at);
    const idleEnd = Math.min(Number(s.idle_until), seen + ADMIN_IDLE_MS + ADMIN_IDLE_WRITE_MS);
    if (now >= hardEnd || now >= idleEnd) { await DB.batch([DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(idh), auditStmt(DB, { ip: '-', ua: '' }, 'system', 'session.admin.expired', s.email || `${s.method} session`, null, { method: s.method, reason: now >= hardEnd ? '8 hours since sign-in' : '1 hour without use' })]); return null; }
    if (now - seen >= ADMIN_IDLE_WRITE_MS || Number(s.expires_at) > hardEnd) {
      const idleUntil = Math.min(now + ADMIN_IDLE_MS, hardEnd);
      await DB.prepare(`UPDATE sess SET idle_until=?, expires_at=?, last_seen=?, remembered=0 WHERE id_hash=?`).bind(idleUntil, hardEnd, now, idh).run();
      return { ...s, id_hash: idh, idle_until: idleUntil, expires_at: hardEnd, last_seen: now, remembered: 0 };
    }
    return { ...s, id_hash: idh };
  }
  // Sliding 365 days: write at most once an hour per session, and re-send the cookie (Max-Age 365 days) when it slides.
  if (Math.min(Number(s.expires_at), Number(s.idle_until)) < now + SESSION_MS - SESSION_SLIDE_WRITE_MS) {
    const until = now + SESSION_MS;
    await DB.prepare(`UPDATE sess SET expires_at=?, idle_until=?, last_seen=?, remembered=1 WHERE id_hash=?`).bind(until, until, now, idh).run();
    SLID.set(req, [...(SLID.get(req) || []), setCookie(kind === 'admin' ? COOKIE_ADMIN : COOKIE_CUST, token, Math.floor(SESSION_MS / 1000))]);
    return { ...s, id_hash: idh, expires_at: until, idle_until: until, last_seen: now, remembered: 1 };
  }
  return { ...s, id_hash: idh };
}
async function loadAdmin(DB, req, settings) {
  const s = await loadSession(DB, req, 'admin');
  if (!s) return null;
  // If password login was switched off, password and maintenance sessions stop working at once.
  if (s.method !== 'google' && on(settings.admin_password_login_disabled)) { await DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(s.id_hash).run(); return null; }
  if (s.method === 'maint' && !MAINT_KEY_SHA256) { await DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(s.id_hash).run(); return null; }
  if (s.method === 'google' && (String(s.email || '').toLowerCase() !== ADMIN_EMAIL || !firebaseConfig(settings))) return null;
  if (s.method === 'staff') {
    // Staff: checked against the staff list on EVERY request. Disabled, removed or role-less = signed out at once.
    const st = s.email ? await DB.prepare(`SELECT * FROM staff WHERE email=? AND active=1`).bind(String(s.email).toLowerCase()).first() : null;
    if (!st || !firebaseConfig(settings)) { await DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(s.id_hash).run(); return null; }
    return { sess: s, id: 0, username: st.email, method: 'staff', email: st.email, role: st.role, staff_id: st.id, must_change: false };
  }
  const a = s.subject_id ? await DB.prepare(`SELECT id, username FROM admins WHERE id=?`).bind(s.subject_id).first() : null;
  return { sess: s, id: a ? a.id : 0, username: a ? a.username : 'google', method: s.method, email: s.email, role: 'owner', must_change: !!s.must_change };
}
async function loadCustomer(DB, req) {
  const s = await loadSession(DB, req, 'customer');
  if (!s) return null;
  const c = await DB.prepare(`SELECT id,name,mobile,email,dob,firebase_uid,phone,balance,on_hold,status,created_at,lang,mobile_verified,(pass_hash IS NOT NULL) has_password FROM customers WHERE id=?`).bind(s.subject_id).first();
  return c ? { ...c, sess: s } : null;
}

// ---------------------------------------------------------------- Firebase ID token verification (RS256 vs Google's securetoken JWKS)
// No Firebase Admin SDK and no service account: the Worker checks the token itself, then makes its own session cookie.
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { keys: null, exp: 0 };
let jwksFetcher = async () => {
  const r = await fetch(FIREBASE_JWKS_URL, { cf: { cacheTtl: 3600 } });
  if (!r.ok) throw new Error('Could not reach Google keys');
  const m = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
  return { keys: (await r.json()).keys, ttl: m ? Number(m[1]) * 1000 : 3600e3 };
};
async function signingKeys(force) {
  if (!force && jwksCache.keys && jwksCache.exp > Date.now()) return jwksCache.keys;
  const { keys, ttl } = await jwksFetcher();
  jwksCache = { keys, exp: Date.now() + Math.min(ttl, 6 * 3600e3) };
  return keys;
}
const b64urlBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s); return Uint8Array.from(bin, (c) => c.charCodeAt(0)); };
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
async function verifyFirebaseIdToken(token, projectId) {
  if (!projectId) bad('Sign-in is not set up yet', 400);
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || token.length > 8192) bad('Sign-in failed (bad token)', 401);
  let header, payload;
  try { header = b64urlJson(parts[0]); payload = b64urlJson(parts[1]); } catch (_) { bad('Sign-in failed (bad token)', 401); }
  if (header.alg !== 'RS256' || !header.kid) bad('Sign-in failed (bad token)', 401);
  let keys = await signingKeys(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await signingKeys(true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) bad('Sign-in failed (unknown key)', 401);
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const okSig = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!okSig) bad('Sign-in failed (signature)', 401);
  const now = Math.floor(Date.now() / 1000), skew = 60;
  if (payload.aud !== projectId) bad('Sign-in failed (wrong project)', 401);
  if (payload.iss !== 'https://securetoken.google.com/' + projectId) bad('Sign-in failed (issuer)', 401);
  if (typeof payload.exp !== 'number' || payload.exp <= now - skew) bad('Sign-in expired, please try again', 401);
  if (typeof payload.iat !== 'number' || payload.iat > now + skew) bad('Sign-in failed (time)', 401);
  if (typeof payload.auth_time !== 'number' || payload.auth_time > now + skew) bad('Sign-in failed (time)', 401);
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) bad('Sign-in failed', 401);
  return payload;
}
const tokenProvider = (p) => (p.firebase && p.firebase.sign_in_provider) || '';
// Admin = Google sign-in (provider google.com) with the verified email bagbulshops@gmail.com. Nothing else is admin.
const isAdminToken = (p) => tokenProvider(p) === 'google.com' && String(p.email || '').toLowerCase() === ADMIN_EMAIL && p.email_verified === true;

// ---------------------------------------------------------------- shared reads
async function servicesList(DB, all) {
  const { results } = await DB.prepare(`SELECT * FROM services ${all ? '' : 'WHERE enabled=1'} ORDER BY sort, name`).all();
  return results;
}
async function operatorsList(DB, all) {
  const { results } = await DB.prepare(`SELECT * FROM operators ${all ? '' : 'WHERE enabled=1'} ORDER BY sort, name`).all();
  return results;
}
// Mobile Recharge operators for "My Lapu commission": always Jio, Airtel, Vi, BSNL (if present) plus any other enabled ones.
const LAPU_BASE = ['JIO', 'AIRTEL', 'VI', 'BSNL'];
async function lapuOperators(DB) {
  const { results } = await DB.prepare(`SELECT code,name,enabled,commission,comm_type FROM operators WHERE category='mobile' ORDER BY sort, name`).all();
  const base = LAPU_BASE.map((c) => results.find((o) => o.code === c)).filter(Boolean);
  return [...base, ...results.filter((o) => !LAPU_BASE.includes(o.code) && o.enabled)];
}
// Upper bound of a flat (₹) commission: the largest recharge amount allowed (Settings → max amount), in rupees.
const lapuFlatMax = (s) => (toPaise(s.max_amount) || 1000000) / 100;
const publicOperator = (o) => ({ code: o.code, name: o.name, category: o.category, region: o.region || '' });
function cashbackFor(op, amount) { return op ? Math.min(rateAmount(amount, op.cust_comm, op.cust_type), amount) : 0; }
function earnedFor(op, amount) { return op ? rateAmount(amount, op.commission, op.comm_type) : 0; }
const profileComplete = (c) => !!(c.mobile && c.dob && c.name);
const custView = (c) => ({ id: c.id, name: c.name, mobile: c.mobile || '', mobile_verified: !!c.mobile_verified, email: c.email || '', dob: c.dob || '', status: c.status, balance: c.balance, on_hold: c.on_hold,
  available: c.balance - c.on_hold, has_password: !!c.has_password, firebase: !!c.firebase_uid, created_at: c.created_at, needs_profile: !profileComplete(c), need_mobile: !c.mobile, lang: LANGS.includes(c.lang) ? c.lang : '' });
const maskMobile = (m) => m ? '••••••' + String(m).slice(-4) : '';
const REQ_PUBLIC = `ref,service_key,service_name,category,operator_code,operator_name,circle,account,plan_desc,amount,wallet_used,pay_amount,utr,exp_cashback,cashback,status,reason,created_at,updated_at,done_at,offer_title,offer_cashback,promo_code,promo_cashback`;

function publicConfig(s, services, operators, offers) {
  const fb = firebaseConfig(s);
  return {
    app_name: s.app_name, shop_name: s.shop_name, logo_text: s.logo_text, support_phone: s.support_phone, support_whatsapp: s.support_whatsapp,
    announcement: s.announcement || '', shop_open: !on(s.shop_closed), closed_message: s.closed_message,
    min_amount: toPaise(s.min_amount) || 100, max_amount: toPaise(s.max_amount) || 1000000,
    payment: { upi_id: s.upi_id, upi_name: s.upi_name, upi_link: on(s.pay_upi_link) && !!s.upi_id, qr: on(s.pay_qr) && (!!s.upi_qr || !!s.upi_id), qr_uploaded: on(s.pay_qr) && !!s.upi_qr,
      copy_upi: on(s.pay_copy_upi) && !!s.upi_id, custom_link: on(s.pay_custom_link) && s.custom_pay_link ? s.custom_pay_link : '' },
    wallet: { use_allowed: on(s.allow_wallet_use), add_money: on(s.add_money_enabled), min_add: toPaise(s.min_add) || 1000, max_add: toPaise(s.max_add) || 1000000 },
    login: { firebase: fb, google: !!fb, phone_otp: !!fb && on(s.phone_otp_enabled), password: on(s.customer_password_login) || !fb },
    circles: CIRCLES, services: services.map((x) => ({ key: x.key, name: x.name, icon: x.icon, category: x.category, account_label: x.account_label, hint: x.hint || '' })),
    operators: operators.map(publicOperator), offers,
  };
}

// ---------------------------------------------------------------- v4 batch 2: offers (happy hours / festival) and promo codes
// All times are India time (Asia/Kolkata). The server decides every cashback; the browser only shows it.
const istNow = (d = new Date()) => { const t = new Date(d.getTime() + 330 * 60e3); const iso = t.toISOString(); return { date: iso.slice(0, 10), hm: iso.slice(11, 16), dt: iso.slice(0, 16), day: t.getUTCDay() }; };
function offerLive(o, now) {
  if (!o.active) return false;
  if (o.start_date && now.date < o.start_date) return false;
  if (o.end_date && now.date > o.end_date) return false;
  if (o.kind === 'festival') return !!(o.start_date && o.end_date);
  const days = String(o.days || '').split(',').filter(Boolean).map(Number);
  if (days.length && !days.includes(now.day)) return false;
  if (!o.start_time || !o.end_time) return true;
  return o.start_time <= o.end_time ? now.hm >= o.start_time && now.hm < o.end_time : now.hm >= o.start_time || now.hm < o.end_time; // a window may cross midnight
}
async function activeOffers(DB, now = istNow()) {
  const { results } = await DB.prepare(`SELECT * FROM happy_hours WHERE active=1 ORDER BY id`).all();
  return results.filter((o) => offerLive(o, now));
}
function promoAmount(p, amount) { let x = p.kind === 'flat' ? Math.round(Number(p.value) * 100) : Math.round(amount * Number(p.value) / 100); if (p.max_cashback > 0) x = Math.min(x, p.max_cashback); return Math.max(0, Math.min(x, amount)); }
// Checks a promo code for this customer, service and amount. Returns { promo, amount } or throws a plain-words error.
async function checkPromo(DB, code, customerId, svcKey, amount, now = istNow()) {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(c)) bad('This promo code is not valid');
  const p = await DB.prepare(`SELECT * FROM promo_codes WHERE code=?`).bind(c).first();
  if (!p || !p.active) bad('This promo code is not valid');
  if (p.valid_from && now.dt < p.valid_from) bad('This promo code is not active yet');
  if (p.valid_to && now.dt > p.valid_to) bad('This promo code has expired');
  const svcs = String(p.services || '').split(',').filter(Boolean);
  if (svcs.length && !svcs.includes(svcKey)) bad('This promo code does not work for this service');
  if (amount < p.min_amount) bad(`This promo code needs a minimum amount of ${fmtR(p.min_amount)}`);
  if (p.usage_limit > 0 && Number(await DB.prepare(`SELECT COUNT(*) n FROM promo_uses WHERE promo_id=? AND status<>'released'`).bind(p.id).first('n')) >= p.usage_limit) bad('This promo code has been fully used');
  if (p.one_per_customer && await DB.prepare(`SELECT 1 x FROM promo_uses WHERE promo_id=? AND customer_id=? AND status<>'released'`).bind(p.id, customerId).first()) bad('You have already used this promo code');
  return { promo: p, amount: promoAmount(p, amount) };
}
// Final cashback, never more than the amount and never more than the admin cap:
//  - no promo code: normal (operator rate) + best live offer (unchanged);
//  - promo code applied: ONLY the promo cashback (owner's rule: "promo code dile sudhu promo er cashback, onno kono cashback na").
//    Operator cashback and offers are worked out only to show what was left out; they are stored as 0 on the request.
async function cashbackPlan(DB, settings, svc, op, amount, customerId, promoCode) {
  const plan = await cashbackPlanRaw(DB, settings, svc, op, amount, customerId, promoCode);
  if (!plan.promo_row) return { ...plan, promo_only: false };
  const cap = toPaise(settings.cashback_cap);
  let total = Math.min(plan.promo, amount);
  if (cap) total = Math.min(total, cap);
  const p = plan.promo_row; let full = p.kind === 'flat' ? Math.round(Number(p.value) * 100) : Math.round(amount * Number(p.value) / 100);
  if (p.max_cashback > 0) full = Math.min(full, p.max_cashback);
  return { ...plan, base: 0, offer: 0, offer_title: null, total, capped: total < full, promo_only: true, skipped_base: plan.base, skipped_offer: plan.offer };
}
// For a request that carries a promo code, the most Done may credit: the promo cashback (and never more than what was
// stored at submit, which already had the admin cap). Old pending requests saved before the rule also fall under it.
const promoOnlyCeiling = (r) => Math.max(0, Math.min(Number(r.promo_cashback) || 0, Number(r.exp_cashback) || 0, Number(r.amount) || 0));
async function cashbackPlanRaw(DB, settings, svc, op, amount, customerId, promoCode) {
  const base = cashbackFor(op, amount);
  let offer = 0, offerTitle = null;
  for (const o of await activeOffers(DB)) {
    if (o.service_key && o.service_key !== svc.key) continue;
    const x = Math.round(amount * Number(o.extra_pct) / 100);
    if (x > offer) { offer = x; offerTitle = o.title; }
  }
  let promo = 0, promoRow = null;
  if (promoCode) { const pr = await checkPromo(DB, promoCode, customerId, svc.key, amount); promo = pr.amount; promoRow = pr.promo; }
  const cap = toPaise(settings.cashback_cap);
  let total = Math.min(base + offer + promo, amount);
  if (cap) total = Math.min(total, cap);
  return { base, offer, offer_title: offerTitle, promo, promo_code: promoRow ? promoRow.code : null, promo_row: promoRow, total, capped: total < base + offer + promo };
}

// ---------------------------------------------------------------- public + customer API
async function customerApi(req, env, url, ctx) {
  const DB = env.DB; const path = url.pathname; const m = req.method;
  const settings = await getSettings(DB);

  if (path === '/api/config' && m === 'GET') {
    const { results: offers } = await DB.prepare(`SELECT id,title,subtitle,color,service_key FROM offers WHERE active=1 ORDER BY sort, id DESC LIMIT 12`).all();
    const cfg = publicConfig(settings, await servicesList(DB), await operatorsList(DB), offers);
    cfg.active_offers = (await activeOffers(DB)).map((o) => ({ title: o.title, kind: o.kind, service_key: o.service_key, extra_pct: o.extra_pct, start_time: o.start_time, end_time: o.end_time, end_date: o.end_date }));
    return json({ ok: true, config: cfg });
  }
  if (path === '/api/upi-qr' && m === 'GET') {
    const q = settings.upi_qr || '';
    const mm = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(q);
    if (!mm || !on(settings.pay_qr)) return notFound();
    return new Response(b64urlBytes(mm[3].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')), { headers: { 'content-type': mm[1], 'cache-control': 'private, max-age=300' } });
  }

  // ----- sign in / sign up
  if (path === '/api/auth/firebase' && m === 'POST') {
    const b = await readBody(req);
    if (!(await rateHit(DB, 'fb:ip:' + ctx.ip, 30, 15 * 60e3))) bad('Too many tries. Please wait a few minutes.', 429);
    const fb = firebaseConfig(settings);
    if (!fb) bad('Sign-in is not set up yet', 400);
    let p;
    try { p = await verifyFirebaseIdToken(b.idToken, fb.projectId); }
    catch (e) { await audit(DB, ctx, 'visitor', 'login.firebase.fail', null, null, { reason: e.message }); throw e; }
    const provider = tokenProvider(p);
    const email = p.email ? String(p.email).toLowerCase() : null;
    if (isAdminToken(p)) {
      const a = await DB.prepare(`SELECT id FROM admins ORDER BY id LIMIT 1`).first();
      const remember = false; // v24: owner sessions are 8 h max / 1 h idle; the old "remember" checkbox value is ignored
      const cookie = await createSession(DB, ctx, 'admin', a ? a.id : 0, 'google', { email, remember });
      await audit(DB, ctx, `admin (Google ${email})`, 'login.admin.google', email, null, { provider, remembered: remember });
      return json({ ok: true, admin: true, redirect: '/admin' }, 200, { 'set-cookie': cookie });
    }
    if (email === ADMIN_EMAIL) await audit(DB, ctx, 'visitor', 'login.admin.google.refused', email, null, { provider, email_verified: p.email_verified === true, note: 'admin needs Google sign-in with a verified email' });
    // Staff: Google sign-in only, with a Google-verified email that matches an ACTIVE staff row (case-insensitive).
    if (email && email !== ADMIN_EMAIL && provider === 'google.com' && p.email_verified === true) {
      const st = await DB.prepare(`SELECT * FROM staff WHERE email=? AND active=1`).bind(email).first();
      if (st) {
        const cookie = await createSession(DB, ctx, 'admin', 0, 'staff', { email });
        await DB.batch([DB.prepare(`UPDATE staff SET last_login_at=? WHERE id=?`).bind(nowIso(), st.id), auditStmt(DB, ctx, `${st.role} (Google ${email})`, 'login.staff.google', email, null, { role: st.role })]);
        return json({ ok: true, admin: true, staff: true, redirect: '/admin' }, 200, { 'set-cookie': cookie });
      }
    }
    const phone = typeof p.phone_number === 'string' && /^\+91[6-9]\d{9}$/.test(p.phone_number) ? p.phone_number.slice(3) : null;
    const uid = String(p.sub);
    const gEmail = email && p.email_verified === true ? email : null; // only a Google-verified email is trusted for matching
    let c = await DB.prepare(`SELECT * FROM customers WHERE firebase_uid=?`).bind(uid).first();
    let how = 'existing';
    // Link this Google/phone login to an existing customer. Linking always needs proof: the existing account's password
    // (or, for phone OTP, the verified number itself). An email match alone never links, because emails typed at sign-up are not verified.
    const linkTo = async (target, why) => {
      if (target.firebase_uid) bad('This account is already linked to another Google login. Please contact the shop.', 409);
      const r = await DB.prepare(`UPDATE customers SET firebase_uid=?, email=COALESCE(email, ?), phone=COALESCE(phone, ?), mobile_verified=CASE WHEN ? THEN 1 ELSE mobile_verified END WHERE id=? AND firebase_uid IS NULL AND deleted_at IS NULL`).bind(uid, gEmail, p.phone_number || null, why === 'phone otp matched mobile' ? 1 : 0, target.id).run();
      if (!r.meta.changes) bad('This account is already linked to another login. Please contact the shop.', 409);
      await audit(DB, ctx, `customer #${target.id}`, 'customer.link.firebase', `customer #${target.id}`, null, { provider, email: gEmail, phone, why });
      how = 'linked';
      return DB.prepare(`SELECT * FROM customers WHERE id=?`).bind(target.id).first();
    };
    const passwordProof = async (target, pw) => {
      const lockedMin = await custGuardCheck(DB, target.mobile, ctx.ip);
      if (lockedMin) { await audit(DB, ctx, 'visitor', 'login.customer.locked', target.mobile); bad(`Too many wrong tries. Linking with this number's password is paused for ${lockedMin} min.`, 429); }
      if (!(await checkPassword(String(pw || '').slice(0, 200), target))) {
        const lm = await custGuardFail(DB, target.mobile, ctx.ip);
        await audit(DB, ctx, 'visitor', 'login.customer.link.fail', target.mobile, null, lm ? { locked_minutes: lm } : null);
        bad(lm ? `Too many wrong tries. Linking with this number's password is paused for ${lm} min.` : 'Wrong password for that account', lm ? 429 : 401);
      }
      await custGuardSuccess(DB, target.mobile, ctx.ip);
    };
    if (!c && phone) {
      // Phone OTP proves the number: link an existing customer with the same mobile.
      const ex = await DB.prepare(`SELECT * FROM customers WHERE mobile=?`).bind(phone).first();
      if (ex) c = await linkTo(ex, 'phone otp matched mobile');
    }
    if (!c && b.link && typeof b.link === 'object') {
      // "This is my account": prove it with that account's password.
      const lm = b.link.mobile ? V.mobile(b.link.mobile) : null;
      let target = null;
      if (lm) target = await DB.prepare(`SELECT * FROM customers WHERE mobile=?`).bind(lm).first();
      else if (gEmail) { const { results } = await DB.prepare(`SELECT * FROM customers WHERE lower(email)=? AND firebase_uid IS NULL AND pass_hash IS NOT NULL LIMIT 2`).bind(gEmail).all(); if (results.length === 1) target = results[0]; }
      if (!target || !target.pass_hash) bad('No account found to link. Please check the mobile number.', 404);
      await passwordProof(target, b.link.password);
      c = await linkTo(target, lm ? 'password, by mobile' : 'password, email match');
    }
    if (!c && !phone && !b.profile && !b.skip_link && gEmail) {
      // Same email as an existing mobile + password customer: offer to link (needs that account's password).
      const { results } = await DB.prepare(`SELECT id, mobile FROM customers WHERE lower(email)=? AND firebase_uid IS NULL AND pass_hash IS NOT NULL LIMIT 2`).bind(gEmail).all();
      if (results.length === 1) return json({ ok: true, step: 'link', mobile_hint: maskMobile(results[0].mobile), email: gEmail });
    }
    if (!c && !phone && !b.profile) {
      // First Google login: ask for mobile, name and date of birth before creating the customer.
      return json({ ok: true, step: 'profile', name: V.name(p.name) || '', email: gEmail || '' });
    }
    if (!c) {
      const pr = b.profile && typeof b.profile === 'object' ? b.profile : {};
      const name = V.name(pr.name) || (phone ? V.name(p.name) || 'Customer' : null);
      const mobile = phone || V.mobile(pr.mobile);
      const dob = pr.dob ? V.dob(pr.dob) : null;
      if (!name) bad('Please enter your name (2–60 letters)');
      if (!mobile) bad('Please enter a valid 10-digit mobile number');
      if (!phone && !dob) bad('Please enter your real date of birth');
      const ex = await DB.prepare(`SELECT id, firebase_uid, pass_hash, mobile FROM customers WHERE mobile=?`).bind(mobile).first();
      if (ex) {
        if (!ex.firebase_uid && ex.pass_hash) return json({ ok: false, step: 'link_mobile', mobile_hint: maskMobile(ex.mobile), error: 'This mobile number already has an account. Enter its password to link it with Google.' }, 409);
        bad('This mobile number is linked to another login. Please contact the shop.', 409);
      }
      if (!(await rateHit(DB, 'su:ip:' + ctx.ip, 10, 3600e3))) bad('Too many sign-ups from here. Please try later.', 429);
      const r = await DB.prepare(`INSERT INTO customers (name,mobile,email,dob,firebase_uid,phone,created_at,mobile_verified) VALUES (?,?,?,?,?,?,?,?)`).bind(name, mobile, gEmail, dob, uid, p.phone_number || null, nowIso(), phone ? 1 : 0).run();
      c = await DB.prepare(`SELECT * FROM customers WHERE id=?`).bind(r.meta.last_row_id).first();
      how = 'new';
      await audit(DB, ctx, `customer #${c.id}`, 'customer.signup.firebase', `customer #${c.id}`, null, { name, email: gEmail, mobile, dob, provider });
    }
    if (c.status !== 'active') { await audit(DB, ctx, `customer #${c.id}`, 'login.customer.blocked', `customer #${c.id}`); bad('Your account is blocked. Please contact the shop.', 403); }
    await DB.prepare(`UPDATE customers SET last_login_at=?, email=COALESCE(email, ?) WHERE id=?`).bind(nowIso(), gEmail, c.id).run();
    const cookie = await createSession(DB, ctx, 'customer', c.id, 'firebase', { email });
    await audit(DB, ctx, `customer #${c.id}`, 'login.customer.firebase', `customer #${c.id}`, null, { provider, how });
    return json({ ok: true, admin: false, redirect: '/', how, needs_profile: !profileComplete(c), need_mobile: !c.mobile }, 200, { 'set-cookie': cookie });
  }
  const custPwAllowed = on(settings.customer_password_login) || !firebaseConfig(settings);
  if (path === '/api/auth/signup' && m === 'POST') {
    if (!custPwAllowed) bad('Please use Google sign-in', 403);
    const b = await readBody(req);
    const name = V.name(b.name), mobile = V.mobile(b.mobile), pw = String(b.password || '');
    const dob = V.dob(b.dob); const emailIn = String(b.email || '').trim(); const email = emailIn ? V.email(emailIn) : null;
    if (!name) bad('Please enter your name (2–60 letters)');
    if (!mobile) bad('Please enter a valid 10-digit mobile number');
    if (!dob) bad('Please enter your real date of birth');
    if (emailIn && !email) bad('Email looks wrong (example: name@gmail.com)');
    const pwProblem = customerPasswordProblem(pw, mobile); if (pwProblem) bad(pwProblem);
    if (!(await rateHit(DB, 'su:ip:' + ctx.ip, 10, 3600e3))) bad('Too many sign-ups from here. Please try later.', 429);
    // v24 rule 1: a typed mobile number is NOT proof of identity. If the number already belongs to an account, the sign-up is refused:
    // nothing is created, joined, merged or logged in, and nothing about the other account is returned.
    if (await DB.prepare(`SELECT id FROM customers WHERE mobile=?`).bind(mobile).first()) {
      await audit(DB, ctx, 'visitor', 'customer.signup.refused', maskMobile(mobile), null, { reason: 'mobile already has an account' });
      bad('This mobile number already has an account. Please log in, or sign in with Google. If this is your number and you did not make that account, please contact the shop.', 409);
    }
    const h = await hashPassword(pw);
    const r = await DB.prepare(`INSERT INTO customers (name,mobile,email,dob,pass_hash,salt,pw_iter,created_at,last_login_at) VALUES (?,?,?,?,?,?,?,?,?)`).bind(name, mobile, email, dob, h.hash, h.salt, h.iter, nowIso(), nowIso()).run();
    const id = r.meta.last_row_id;
    await audit(DB, ctx, `customer #${id}`, 'customer.signup.password', `customer #${id}`, null, { name, mobile, email, dob });
    return json({ ok: true }, 200, { 'set-cookie': await createSession(DB, ctx, 'customer', id, 'password') });
  }
  if (path === '/api/auth/login' && m === 'POST') {
    if (!custPwAllowed) bad('Please use Google sign-in', 403);
    const b = await readBody(req);
    const mobile = V.mobile(b.mobile); const pw = String(b.password || '').slice(0, 200);
    if (!mobile) bad('Please enter a valid 10-digit mobile number');
    const lockedMin = await custGuardCheck(DB, mobile, ctx.ip);
    if (lockedMin) { await audit(DB, ctx, 'visitor', 'login.customer.locked', mobile); bad(custLockMsg(lockedMin, settings), 429, { locked_minutes: lockedMin, google: !!firebaseConfig(settings) }); }
    const c = await DB.prepare(`SELECT * FROM customers WHERE mobile=?`).bind(mobile).first();
    if (!(await checkPassword(pw, c))) {
      const lm = await custGuardFail(DB, mobile, ctx.ip);
      await audit(DB, ctx, 'visitor', 'login.customer.fail', mobile, null, lm ? { locked_minutes: lm } : null);
      if (lm) bad(custLockMsg(lm, settings), 429, { locked_minutes: lm, google: !!firebaseConfig(settings) });
      bad('Wrong mobile number or password', 401);
    }
    if (c.status !== 'active') { await audit(DB, ctx, `customer #${c.id}`, 'login.customer.blocked', `customer #${c.id}`); bad(c.deleted_at ? 'This account was deleted at your request.' : 'Your account is blocked. Please contact the shop.', 403); }
    await custGuardSuccess(DB, mobile, ctx.ip);
    await DB.prepare(`UPDATE customers SET last_login_at=? WHERE id=?`).bind(nowIso(), c.id).run();
    const weak = !!customerPasswordProblem(pw, mobile); // v24: an older, shorter or common password still logs in; the app asks for a new one
    await audit(DB, ctx, `customer #${c.id}`, 'login.customer.password', `customer #${c.id}`, null, weak ? { password_upgrade_suggested: true } : null);
    return json({ ok: true, password_upgrade: weak }, 200, { 'set-cookie': await createSession(DB, ctx, 'customer', c.id, 'password') });
  }

  // ----- everything below needs a customer session; every query is scoped by the session's customer id
  const me = await loadCustomer(DB, req);
  if (path === '/api/auth/logout' && m === 'POST') {
    if (me) await DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(me.sess.id_hash).run();
    return json({ ok: true }, 200, { 'set-cookie': clearCookie(COOKIE_CUST) });
  }
  if (!me) return fail('Please log in', 401);
  const uid = me.id;
  const actor = `customer #${uid}`;

  // ----- v24 "Delete my account / data": the customer asks; the owner completes it in the admin (profile anonymised, money records kept).
  if (path === '/api/account/delete-request' && m === 'GET') {
    const r = await DB.prepare(`SELECT id, status, created_at, done_at, note FROM delete_requests WHERE customer_id=? ORDER BY id DESC LIMIT 1`).bind(uid).first();
    return json({ ok: true, request: r || null });
  }
  if (path === '/api/account/delete-request' && m === 'POST') {
    const b = await readBody(req);
    if (String(b.confirm || '').trim().toUpperCase() !== 'DELETE') bad('Type DELETE to confirm');
    if (!(await rateHit(DB, 'del:c:' + uid, 5, 24 * 3600e3))) bad('Too many tries. Please try tomorrow.', 429);
    if (await DB.prepare(`SELECT id FROM delete_requests WHERE customer_id=? AND status='pending'`).bind(uid).first()) bad('Your request is already with the shop.', 409);
    const reason = String(b.reason || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300) || null;
    await DB.batch([DB.prepare(`INSERT INTO delete_requests (customer_id, reason, status, created_at) VALUES (?,?, 'pending', ?)`).bind(uid, reason, nowIso()),
      auditStmt(DB, ctx, actor, 'customer.delete.request', actor, null, { reason })]);
    return json({ ok: true });
  }
  if (path === '/api/account/delete-request/cancel' && m === 'POST') {
    const r = await DB.prepare(`UPDATE delete_requests SET status='cancelled', done_at=?, done_by=? WHERE customer_id=? AND status='pending'`).bind(nowIso(), actor, uid).run();
    if (!r.meta.changes) bad('No open request', 404);
    await audit(DB, ctx, actor, 'customer.delete.cancel', actor);
    return json({ ok: true });
  }

  // A customer with no mobile number (e.g. an older Google sign-in) must add one before using the app.
  // Until then only these answer: read-only profile (GET /api/me), adding the number, and logout (above).
  if (!me.mobile && !((path === '/api/me' && m === 'GET') || (path === '/api/profile/mobile' && m === 'POST'))) {
    return json({ ok: false, need_mobile: true, error: 'Please add your mobile number to continue.' }, 403);
  }
  if (path === '/api/profile/mobile' && m === 'POST') {
    // Adds the mobile number once, into the same customers.mobile field that sign-up uses (so it is in backup, restore and Excel).
    // No OTP yet. A number that belongs to another customer is refused; accounts are never merged.
    const b = await readBody(req);
    if (me.mobile) bad('Your mobile number is already added. To change it, please contact the shop.', 409);
    if (!(await rateHit(DB, 'mob:c:' + uid, 10, 60 * 60e3))) bad('Too many tries. Please wait a while.', 429);
    const mobile = V.mobile(b.mobile);
    if (!mobile) bad('Please enter a valid 10-digit Indian mobile number (starts with 6, 7, 8 or 9).');
    const dupMsg = 'This mobile number is already used by another account. Please use your own number or contact the shop.';
    if (await DB.prepare(`SELECT id FROM customers WHERE mobile=? AND id<>?`).bind(mobile, uid).first()) {
      await audit(DB, ctx, actor, 'customer.mobile.refused', actor, null, { reason: 'number used by another account', mobile: maskMobile(mobile) });
      bad(dupMsg, 409);
    }
    let changed;
    try { changed = await DB.prepare(`UPDATE customers SET mobile=? WHERE id=? AND (mobile IS NULL OR mobile='')`).bind(mobile, uid).run(); }
    catch (e) { if (/UNIQUE/i.test(String(e.message))) bad(dupMsg, 409); throw e; }
    if (changed && changed.meta && changed.meta.changes === 0) bad('Your mobile number is already added. To change it, please contact the shop.', 409);
    await audit(DB, ctx, actor, 'customer.mobile.set', actor, { mobile: null }, { mobile, method: me.sess.method, verified: false });
    return json({ ok: true, mobile });
  }

  if (path === '/api/me' && m === 'GET') {
    const { results: recent } = await DB.prepare(`SELECT ${REQ_PUBLIC} FROM requests WHERE customer_id=? ORDER BY id DESC LIMIT 3`).bind(uid).all();
    const pendingHold = Number(await DB.prepare(`SELECT COALESCE(SUM(wallet_used),0) s FROM requests WHERE customer_id=? AND status='pending'`).bind(uid).first('s'));
    return json({ ok: true, me: custView(me), pending_hold: pendingHold, recent });
  }
  if (path === '/api/profile' && m === 'POST') {
    // Name, date of birth and email are editable. The mobile number can only be added once (when missing); after that only the shop can change it.
    const b = await readBody(req);
    const name = V.name(b.name); if (!name) bad('Please enter your name (2–60 letters)');
    const dob = V.dob(b.dob); if (!dob) bad('Please enter your real date of birth');
    const emailIn = String(b.email ?? '').trim(); const email = emailIn ? V.email(emailIn) : null;
    if (emailIn && !email) bad('Email looks wrong (example: name@gmail.com)');
    let mobile = me.mobile;
    if (!me.mobile) {
      mobile = V.mobile(b.mobile); if (!mobile) bad('Please enter a valid 10-digit mobile number');
      if (await DB.prepare(`SELECT id FROM customers WHERE mobile=? AND id<>?`).bind(mobile, uid).first()) bad('This mobile number is used by another account. Please contact the shop.', 409);
    } else if (b.mobile !== undefined && V.mobile(b.mobile) !== me.mobile) bad('Your mobile number cannot be changed here. Please contact the shop.');
    try { await DB.prepare(`UPDATE customers SET name=?, dob=?, email=?, mobile=? WHERE id=?`).bind(name, dob, email, mobile, uid).run(); }
    catch (e) { if (/UNIQUE/i.test(String(e.message))) bad('This mobile number is used by another account. Please contact the shop.', 409); throw e; }
    await audit(DB, ctx, actor, 'customer.profile', actor, { name: me.name, mobile: me.mobile, email: me.email, dob: me.dob }, { name, mobile, email, dob });
    return json({ ok: true });
  }
  if (path === '/api/password' && m === 'POST') {
    const b = await readBody(req);
    const row = await DB.prepare(`SELECT * FROM customers WHERE id=?`).bind(uid).first();
    const gm = row.mobile || 'id' + uid;
    if (row.pass_hash) { const lk = await custGuardCheck(DB, gm, ctx.ip); if (lk) bad(`Too many wrong tries. Please wait ${lk} min.`, 429); }
    if (row.pass_hash && !(await checkPassword(String(b.current || ''), row))) {
      await custGuardFail(DB, gm, ctx.ip);
      bad('Current password is wrong', 401);
    }
    const next = String(b.next || '');
    const pwProblem = customerPasswordProblem(next, row.mobile); if (pwProblem) bad(pwProblem.replace(/^Password/, 'New password'));
    if (!row.mobile) bad('Please add your mobile number in Profile first');
    const h = await hashPassword(next);
    await DB.batch([
      DB.prepare(`UPDATE customers SET pass_hash=?, salt=?, pw_iter=? WHERE id=?`).bind(h.hash, h.salt, h.iter, uid),
      DB.prepare(`DELETE FROM sess WHERE kind='customer' AND subject_id=? AND id_hash<>?`).bind(uid, me.sess.id_hash),
      auditStmt(DB, ctx, actor, 'customer.password.change', actor),
    ]);
    return json({ ok: true });
  }
  if (path === '/api/detect' && m === 'GET') {
    const number = V.mobile(url.searchParams.get('number'));
    if (!number) bad('Enter a 10-digit number');
    const svc = V.key(url.searchParams.get('service')) || 'mobile';
    const mine = await DB.prepare(`SELECT operator_code, circle FROM saved_numbers WHERE customer_id=? AND service_key=? AND account=?`).bind(uid, svc, number).first();
    if (mine && mine.operator_code) return json({ ok: true, operator: mine.operator_code, circle: mine.circle || '', source: 'last' });
    if (svc !== 'mobile') return json({ ok: true, operator: '', circle: '', source: 'none' });
    const learned = await DB.prepare(`SELECT operator_code, circle, COUNT(*) n FROM requests WHERE status='success' AND service_key='mobile' AND substr(account,1,4)=? GROUP BY operator_code, circle ORDER BY n DESC LIMIT 1`).bind(number.slice(0, 4)).first();
    if (learned && learned.n >= 2) return json({ ok: true, operator: learned.operator_code, circle: learned.circle || '', source: 'shop' });
    const s = seriesLookup(number);
    return json({ ok: true, operator: s ? s.operator : '', circle: s ? s.circle : '', source: s ? 'series' : 'none' });
  }
  if (path === '/api/plans' && m === 'GET') {
    const op = V.code(url.searchParams.get('operator')); if (!op) bad('Choose an operator');
    const circle = String(url.searchParams.get('circle') || '');
    const { results } = await DB.prepare(`SELECT id,operator_code,circle,category,price,validity,data,benefits FROM plans WHERE enabled=1 AND operator_code=? AND (circle='' OR circle=?) ORDER BY sort, price`).bind(op, circle).all();
    return json({ ok: true, plans: results });
  }
  if (path === '/api/quote' && m === 'GET') {
    const op = await DB.prepare(`SELECT * FROM operators WHERE code=? AND enabled=1`).bind(V.code(url.searchParams.get('operator')) || '').first();
    const amount = toPaise(url.searchParams.get('amount'));
    if (!op || !amount) bad('Choose operator and amount');
    const svc = (await DB.prepare(`SELECT * FROM services WHERE key=? AND enabled=1`).bind(V.key(url.searchParams.get('service')) || '').first()) || { key: '', category: op.category };
    const promoCode = String(url.searchParams.get('promo') || '').trim();
    if (promoCode && !(await rateHit(DB, 'promo:c:' + uid, 30, 15 * 60e3))) bad('Too many tries. Please wait a few minutes.', 429);
    const plan = await cashbackPlan(DB, settings, svc, op, amount, uid, promoCode);
    return json({ ok: true, cashback: plan.total, base: plan.base, offer: plan.offer, offer_title: plan.offer_title, promo: plan.promo, promo_code: plan.promo_code, capped: plan.capped, promo_only: plan.promo_only });
  }
  if (path === '/api/saved-numbers' && m === 'GET') {
    const { results } = await DB.prepare(`SELECT service_key, account, operator_code, circle, last_at FROM saved_numbers WHERE customer_id=? ORDER BY last_at DESC LIMIT 20`).bind(uid).all();
    return json({ ok: true, numbers: results });
  }
  if (path === '/api/requests' && m === 'POST') return createRequest(req, DB, ctx, me, settings);
  if (path === '/api/requests' && m === 'GET') {
    const before = V.int(url.searchParams.get('before') || 0, 0, 1e12) || 0;
    const { results } = await DB.prepare(`SELECT id, ${REQ_PUBLIC} FROM requests WHERE customer_id=? ${before ? 'AND id<?' : ''} ORDER BY id DESC LIMIT 30`).bind(...(before ? [uid, before] : [uid])).all();
    return json({ ok: true, requests: results });
  }
  const mref = /^\/api\/requests\/([A-Z0-9]{6,24})$/.exec(path);
  const rcp = /^\/api\/requests\/([A-Z0-9]{6,24})\/receipt$/.exec(path);
  if (rcp && m === 'GET') {
    // Receipt data: only the customer's own request, and only once it is Done. Anything else looks like "not found".
    const r = await DB.prepare(`SELECT ref,service_name,operator_name,circle,account,amount,wallet_used,pay_amount,utr,cashback,status,done_at,created_at,plan_desc FROM requests WHERE ref=? AND customer_id=?`).bind(rcp[1], uid).first();
    if (!r) return fail('Not found', 404);
    if (r.status !== 'success') return fail('A receipt is only available after the request is done', 409);
    return json({ ok: true, receipt: { ...r, shop: settings.app_name || 'B Pay', support: settings.support_phone || settings.support_whatsapp || '', customer_name: me.name } });
  }
  if (mref && m === 'GET') {
    const r = await DB.prepare(`SELECT ${REQ_PUBLIC} FROM requests WHERE ref=? AND customer_id=?`).bind(mref[1], uid).first();
    if (!r) return fail('Not found', 404);
    return json({ ok: true, request: r });
  }
  if (path === '/api/wallet' && m === 'GET') {
    const { results: tx } = await DB.prepare(`SELECT kind,amount,balance_after,ref,note,created_at FROM wallet_tx WHERE customer_id=? ORDER BY id DESC LIMIT 50`).bind(uid).all();
    const { results: holds } = await DB.prepare(`SELECT ref,service_name,operator_name,account,wallet_used,created_at FROM requests WHERE customer_id=? AND status='pending' AND wallet_used>0 ORDER BY id DESC`).bind(uid).all();
    const { results: topups } = await DB.prepare(`SELECT ref,amount,utr,status,reason,created_at FROM topups WHERE customer_id=? ORDER BY id DESC LIMIT 20`).bind(uid).all();
    return json({ ok: true, balance: me.balance, on_hold: me.on_hold, available: me.balance - me.on_hold, tx, holds, topups });
  }
  if (path === '/api/wallet/topup' && m === 'POST') {
    if (!on(settings.add_money_enabled)) bad('Add money is turned off. Wallet is only for cashback.', 403);
    if (me.status !== 'active') bad('Your account is blocked. Please contact the shop.', 403);
    const b = await readBody(req);
    const amount = toPaise(b.amount); const utr = V.utr(b.utr);
    const min = toPaise(settings.min_add) || 1000, max = toPaise(settings.max_add) || 1000000;
    if (!amount || amount < min || amount > max) bad(`Amount must be between ${fmtR(min)} and ${fmtR(max)}`);
    if (!(await rateHit(DB, 'utr:c:' + uid, 10, 3600e3))) bad('Too many submissions. Please wait a while.', 429);
    if (!utr) bad('UTR must be exactly 12 digits');
    if (await DB.prepare(`SELECT utr FROM utrs WHERE utr=?`).bind(utr).first()) { await audit(DB, ctx, actor, 'utr.duplicate', utr, null, { where: 'topup' }); bad('This UTR is already used. Each UTR can be used only once.', 409); }
    const ref = newRef('T'); const ts = nowIso();
    try {
      await DB.batch([
        DB.prepare(`INSERT INTO utrs (utr,kind,ref,created_at) VALUES (?,?,?,?)`).bind(utr, 'topup', ref, ts),
        DB.prepare(`INSERT INTO topups (ref,customer_id,amount,utr,status,created_at,updated_at) VALUES (?,?,?,?,'pending',?,?)`).bind(ref, uid, amount, utr, ts, ts),
        auditStmt(DB, ctx, actor, 'topup.submit', ref, null, { amount, utr }),
      ]);
    } catch (e) { if (/UNIQUE/i.test(String(e.message))) bad('This UTR is already used. Each UTR can be used only once.', 409); throw e; }
    // Add-money approvals are the owner's (staff cannot see them), so this alert goes to the owner's phones only.
    queuePush(DB, ctx, 'owner', { title: 'B Pay: New add-money UTR', body: `${pushRupees(amount)} Add money · UTR ${maskAccount(utr)}`, bodyParts: [`${pushRupees(amount)} `, 'Add money', ` · UTR ${maskAccount(utr)}`], tag: 'top-' + ref, url: '/admin#/more' });
    bpQueue(DB, ctx, settings, [{ kind: 'topup', ref }]); // v13: BharatPe auto-check (only when the owner turned it ON)
    return json({ ok: true, ref });
  }

  // ----- language (stored on the customer; the browser also keeps it before login)
  if (path === '/api/lang' && m === 'POST') {
    const b = await readBody(req); const lang = LANGS.includes(b.lang) ? b.lang : null;
    if (!lang) bad('Choose English, Bengali or Hindi');
    await DB.prepare(`UPDATE customers SET lang=? WHERE id=?`).bind(lang, uid).run();
    return json({ ok: true, lang });
  }
  // ----- "My numbers": saved numbers with a nickname (max 10), only ever the customer's own
  if (path === '/api/my-numbers' && m === 'GET') {
    const { results } = await DB.prepare(`SELECT s.service_key, s.account, s.operator_code, s.circle, s.nickname, s.last_at, o.name operator_name FROM saved_numbers s LEFT JOIN operators o ON o.code=s.operator_code
      WHERE s.customer_id=? AND s.saved=1 ORDER BY s.nickname COLLATE NOCASE, s.account`).bind(uid).all();
    return json({ ok: true, numbers: results, max: MY_NUMBERS_MAX });
  }
  if (path === '/api/my-numbers' && m === 'POST') {
    const b = await readBody(req);
    const svc = await DB.prepare(`SELECT * FROM services WHERE key=? AND enabled=1`).bind(V.key(b.service) || '').first();
    if (!svc) bad('Please choose a service');
    const account = V.account(b.account, svc.category);
    if (!account) bad(['mobile', 'postpaid', 'giftcard'].includes(svc.category) ? 'Please enter a valid 10-digit mobile number' : `Please enter a valid ${svc.account_label}`);
    const nickname = V.text(b.nickname, 60);
    if (!nickname || nickname.length > 24 || /[<>]/.test(nickname)) bad('Nickname must be 1 to 24 characters (for example Maa, Baba, My number)');
    let opCode = null;
    if (b.operator) { const op = await DB.prepare(`SELECT code FROM operators WHERE code=? AND enabled=1 AND category=?`).bind(V.code(b.operator) || '', svc.category).first(); if (!op) bad('Please choose the operator / biller'); opCode = op.code; }
    let circle = ''; if (svc.category === 'mobile' && b.circle) { circle = String(b.circle); if (!CIRCLES.includes(circle)) bad('Please choose a valid circle'); }
    const before = await DB.prepare(`SELECT nickname, operator_code, circle, saved FROM saved_numbers WHERE customer_id=? AND service_key=? AND account=?`).bind(uid, svc.key, account).first();
    const ts = nowIso();
    // The 10-number limit is checked inside the same statement, so two quick taps cannot pass it.
    const r = await DB.prepare(`INSERT INTO saved_numbers (customer_id,service_key,account,operator_code,circle,nickname,last_at,saved)
      SELECT ?,?,?,?,?,?,?,1 WHERE (SELECT COUNT(*) FROM saved_numbers WHERE customer_id=? AND saved=1 AND NOT (service_key=? AND account=?)) < ?
      ON CONFLICT(customer_id,service_key,account) DO UPDATE SET nickname=excluded.nickname, operator_code=COALESCE(excluded.operator_code, saved_numbers.operator_code), circle=excluded.circle, saved=1`)
      .bind(uid, svc.key, account, opCode, circle, nickname, ts, uid, svc.key, account, MY_NUMBERS_MAX).run();
    if (!r.meta.changes) bad(`You can save up to ${MY_NUMBERS_MAX} numbers. Delete one first.`, 409);
    await audit(DB, ctx, actor, before && before.saved ? 'customer.number.edit' : 'customer.number.add', `${svc.key}:${account}`, before && before.saved ? before : null, { nickname, operator: opCode, circle });
    return json({ ok: true });
  }
  if (path === '/api/my-numbers/delete' && m === 'POST') {
    const b = await readBody(req);
    const row = await DB.prepare(`SELECT * FROM saved_numbers WHERE customer_id=? AND service_key=? AND account=? AND saved=1`).bind(uid, V.key(b.service) || '', String(b.account || '').trim().toUpperCase()).first();
    if (!row) return fail('Not found', 404);
    // Keeps the "last operator used" memory for this number; only the saved entry and its nickname go.
    await DB.batch([DB.prepare(`UPDATE saved_numbers SET saved=0, nickname=NULL WHERE customer_id=? AND service_key=? AND account=?`).bind(uid, row.service_key, row.account),
      auditStmt(DB, ctx, actor, 'customer.number.delete', `${row.service_key}:${row.account}`, { nickname: row.nickname }, null)]);
    return json({ ok: true });
  }
  if (path === '/api/promo/check' && m === 'GET') {
    if (!(await rateHit(DB, 'promo:c:' + uid, 30, 15 * 60e3))) bad('Too many tries. Please wait a few minutes.', 429);
    const svc = await DB.prepare(`SELECT * FROM services WHERE key=? AND enabled=1`).bind(V.key(url.searchParams.get('service')) || '').first();
    const op = svc ? await DB.prepare(`SELECT * FROM operators WHERE code=? AND enabled=1 AND category=?`).bind(V.code(url.searchParams.get('operator')) || '', svc.category).first() : null;
    const amount = toPaise(url.searchParams.get('amount'));
    if (!svc || !op || !amount) bad('Choose service, operator and amount first');
    const plan = await cashbackPlan(DB, settings, svc, op, amount, uid, url.searchParams.get('code'));
    return json({ ok: true, cashback: plan.total, base: plan.base, offer: plan.offer, offer_title: plan.offer_title, promo: plan.promo, promo_code: plan.promo_code, capped: plan.capped, promo_only: plan.promo_only });
  }

  // ----- support tickets (customer): only ever the customer's own tickets, only on the customer's own requests
  if (path === '/api/tickets' && m === 'GET') {
    const { results } = await DB.prepare(`SELECT t.id, t.ref, t.request_ref, t.category, t.status, t.customer_unread, t.created_at, t.updated_at, t.closed_at,
      r.operator_name, r.service_name, r.account, r.amount FROM tickets t LEFT JOIN requests r ON r.id=t.request_id AND r.customer_id=t.customer_id
      WHERE t.customer_id=? ORDER BY t.id DESC LIMIT 50`).bind(uid).all();
    const ids = results.map((t) => t.id);
    const msgs = ids.length ? (await DB.prepare(`SELECT ticket_id, sender, body, created_at FROM ticket_msgs WHERE ticket_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).bind(...ids).all()).results : [];
    const open = results.filter((t) => t.status !== 'closed').length;
    return json({ ok: true, open, max_open: TICKET_MAX_OPEN, unread: results.filter((t) => t.customer_unread).length, categories: TICKET_CATS,
      tickets: results.map(({ id, ...t }) => ({ ...t, category_label: TICKET_CATS[t.category] || t.category, messages: msgs.filter((x) => x.ticket_id === id).map(({ ticket_id, ...x }) => x) })) });
  }
  if (path === '/api/tickets' && m === 'POST') {
    const b = await readBody(req);
    if (me.status !== 'active') bad('Your account is blocked. Please contact the shop.', 403);
    const reqRef = String(b.request_ref || '').trim().toUpperCase();
    const category = String(b.category || '');
    const message = V.text(b.message, 2000);
    if (!/^[A-Z0-9]{6,24}$/.test(reqRef)) bad('Choose the request this is about');
    const r = await DB.prepare(`SELECT id, ref FROM requests WHERE ref=? AND customer_id=?`).bind(reqRef, uid).first();
    if (!r) { await audit(DB, ctx, actor, 'ticket.create.refused', reqRef, null, { reason: 'not this customer\'s request' }); return fail('Request not found', 404); }
    if (!TICKET_CATS[category]) bad('Choose what the problem is');
    if (!message) bad('Please write what happened');
    if (message.length > TICKET_MSG_MAX) bad(`Message is too long (max ${TICKET_MSG_MAX} characters)`);
    if (!(await rateHit(DB, 'tk:c:' + uid, 10, 3600e3)) || !(await rateHit(DB, 'tk:ip:' + ctx.ip, 20, 3600e3))) bad('Too many tickets. Please wait a while.', 429);
    const openCount = Number(await DB.prepare(`SELECT COUNT(*) n FROM tickets WHERE customer_id=? AND status<>'closed'`).bind(uid).first('n'));
    if (openCount >= TICKET_MAX_OPEN) bad(`You already have ${TICKET_MAX_OPEN} open tickets. Please wait for the shop to reply.`, 409);
    if (await DB.prepare(`SELECT 1 x FROM tickets WHERE customer_id=? AND request_id=? AND status<>'closed'`).bind(uid, r.id).first()) bad('You already have an open ticket for this request. Add a message there.', 409);
    const ref = newRef('S'); const ts = nowIso();
    // The WHERE re-checks ownership, the open-ticket limit and one-open-per-request inside the same transaction.
    await DB.batch([
      DB.prepare(`INSERT INTO tickets (ref,customer_id,request_id,request_ref,category,status,admin_unread,customer_unread,created_at,updated_at)
        SELECT ?,?,?,?,?,'open',1,0,?,? WHERE EXISTS (SELECT 1 FROM requests WHERE id=? AND customer_id=?)
        AND (SELECT COUNT(*) FROM tickets WHERE customer_id=? AND status<>'closed') < ?
        AND NOT EXISTS (SELECT 1 FROM tickets WHERE customer_id=? AND request_id=? AND status<>'closed')`)
        .bind(ref, uid, r.id, r.ref, category, ts, ts, r.id, uid, uid, TICKET_MAX_OPEN, uid, r.id),
      DB.prepare(`INSERT INTO ticket_msgs (ticket_id,sender,body,by,created_at) SELECT id,'customer',?,?,? FROM tickets WHERE ref=?`).bind(message, actor, ts, ref),
      DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM tickets WHERE ref=?)`)
        .bind(ts, actor, 'ticket.create', ref, null, trimJson({ request: r.ref, category, message }), ctx.ip, ctx.ua, ref),
    ]);
    if (!(await DB.prepare(`SELECT 1 x FROM tickets WHERE ref=?`).bind(ref).first())) bad('Could not open the ticket. Please try again.', 409);
    return json({ ok: true, ref });
  }
  const mt = /^\/api\/tickets\/([A-Z0-9]{6,24})(\/reply|\/read)?$/.exec(path);
  if (mt) {
    const t = await DB.prepare(`SELECT * FROM tickets WHERE ref=? AND customer_id=?`).bind(mt[1], uid).first();
    if (!t) { if (m === 'POST') await audit(DB, ctx, actor, 'ticket.access.refused', mt[1]); return fail('Not found', 404); }
    if (!mt[2] && m === 'GET') {
      const { results: msgs } = await DB.prepare(`SELECT sender, body, created_at FROM ticket_msgs WHERE ticket_id=? ORDER BY id`).bind(t.id).all();
      const r = await DB.prepare(`SELECT ${REQ_PUBLIC} FROM requests WHERE id=? AND customer_id=?`).bind(t.request_id, uid).first();
      if (t.customer_unread) await DB.prepare(`UPDATE tickets SET customer_unread=0 WHERE id=? AND customer_id=?`).bind(t.id, uid).run();
      return json({ ok: true, ticket: { ref: t.ref, request_ref: t.request_ref, category: t.category, category_label: TICKET_CATS[t.category] || t.category, status: t.status, created_at: t.created_at, updated_at: t.updated_at, closed_at: t.closed_at, messages: msgs }, request: r });
    }
    if (mt[2] === '/reply' && m === 'POST') {
      const b = await readBody(req);
      const message = V.text(b.message, 2000);
      if (!message) bad('Please write a message');
      if (message.length > TICKET_MSG_MAX) bad(`Message is too long (max ${TICKET_MSG_MAX} characters)`);
      if (t.status === 'closed') bad('This ticket is closed. Open a new one from the request if you still need help.', 409);
      if (!(await rateHit(DB, 'tkr:c:' + uid, 20, 3600e3))) bad('Too many messages. Please wait a while.', 429);
      const ts = nowIso();
      await DB.batch([
        DB.prepare(`UPDATE tickets SET status='open', admin_unread=1, updated_at=? WHERE id=? AND customer_id=? AND status<>'closed'`).bind(ts, t.id, uid),
        DB.prepare(`INSERT INTO ticket_msgs (ticket_id,sender,body,by,created_at) SELECT ?,'customer',?,?,? WHERE changes() = 1`).bind(t.id, message, actor, ts),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE changes() = 1`).bind(ts, actor, 'ticket.customer_reply', t.ref, trimJson({ status: t.status }), trimJson({ status: 'open', message }), ctx.ip, ctx.ua),
      ]);
      return json({ ok: true });
    }
    return fail('Not found', 404);
  }
  return fail('Not found', 404);
}

function seriesLookup(number) {
  const p = number.slice(0, 4);
  let lo = 0, hi = SERIES.length / 7 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1; const s = SERIES.substr(mid * 7, 4);
    if (s === p) { const op = SERIES_OPS[SERIES[mid * 7 + 4]]; const cc = SERIES.substr(mid * 7 + 5, 2); return op ? { operator: op, circle: CIRCLE_CODES[cc] || '' } : null; }
    if (s < p) lo = mid + 1; else hi = mid - 1;
  }
  return null;
}

// ---------------------------------------------------------------- create a request (customer)
// The server decides the amount (plan price from DB, or a typed amount inside min/max), the cashback (from the
// operator's rate in DB), the wallet hold (never more than the available balance) and the status (always 'pending').
// Fields like price, cashback, status, balance or customer id sent by the browser are ignored.
async function createRequest(req, DB, ctx, me, settings) {
  const b = await readBody(req);
  const uid = me.id; const actor = `customer #${uid}`;
  if (me.status !== 'active') bad('Your account is blocked. Please contact the shop.', 403);
  if (!profileComplete(me)) bad('Please complete your profile (name, mobile, date of birth) first', 409);
  if (on(settings.shop_closed)) bad(settings.closed_message || 'Shop is closed now.', 403);
  const svc = await DB.prepare(`SELECT * FROM services WHERE key=? AND enabled=1`).bind(V.key(b.service) || '').first();
  if (!svc) bad('Please choose a service');
  const op = await DB.prepare(`SELECT * FROM operators WHERE code=? AND enabled=1 AND category=?`).bind(V.code(b.operator) || '', svc.category).first();
  if (!op) bad('Please choose the operator / biller');
  const account = V.account(b.account, svc.category);
  if (!account) bad(['mobile', 'postpaid', 'giftcard'].includes(svc.category) ? 'Please enter a valid 10-digit mobile number' : `Please enter a valid ${svc.account_label}`);
  let circle = '';
  if (svc.category === 'mobile') { circle = String(b.circle || ''); if (circle && !CIRCLES.includes(circle)) bad('Please choose a valid circle'); }
  let amount, planId = null, planDesc = null;
  if (b.plan_id !== undefined && b.plan_id !== null && b.plan_id !== '') {
    const plan = await DB.prepare(`SELECT * FROM plans WHERE id=? AND enabled=1 AND operator_code=?`).bind(V.int(b.plan_id, 1, 1e9) || 0, op.code).first();
    if (!plan || (plan.circle && plan.circle !== circle)) bad('This plan is not available any more. Please choose again.');
    amount = plan.price; planId = plan.id;
    planDesc = [plan.validity, plan.data, plan.benefits].filter(Boolean).join(' · ').slice(0, 200);
  } else {
    amount = toPaise(b.amount);
    if (!amount) bad('Please enter a valid amount');
  }
  const min = toPaise(settings.min_amount) || 100, max = toPaise(settings.max_amount) || 1000000;
  if (amount < min || amount > max) bad(`Amount must be between ${fmtR(min)} and ${fmtR(max)}`);

  // Wallet use: hold up to the available balance. The DB CHECK (on_hold <= balance) makes overspending impossible.
  let walletUse = 0;
  if (b.use_wallet === true && on(settings.allow_wallet_use)) walletUse = Math.max(0, Math.min(me.balance - me.on_hold, amount));
  const pay = amount - walletUse;
  let utr = null;
  if (pay > 0) {
    if (!(await rateHit(DB, 'utr:c:' + uid, 10, 3600e3))) bad('Too many submissions. Please wait a while.', 429);
    utr = V.utr(b.utr);
    if (!utr) bad('UTR must be exactly 12 digits');
    if (await DB.prepare(`SELECT utr FROM utrs WHERE utr=?`).bind(utr).first()) {
      await audit(DB, ctx, actor, 'utr.duplicate', utr, null, { where: 'request' });
      bad('This UTR is already used. Each UTR can be used only once.', 409);
    }
  } else if (!(await rateHit(DB, 'req:c:' + uid, 20, 3600e3))) bad('Too many submissions. Please wait a while.', 429);

  const ref = newRef('R'); const ts = nowIso();
  const promoIn = String(b.promo_code || '').trim();
  if (promoIn && !(await rateHit(DB, 'promo:c:' + uid, 30, 15 * 60e3))) bad('Too many tries. Please wait a few minutes.', 429);
  const cb = await cashbackPlan(DB, settings, svc, op, amount, uid, promoIn);
  const expEarned = earnedFor(op, amount), expCashback = cb.total;
  const stmts = [];
  if (cb.promo_row) {
    // Reserve one use of the promo inside the same transaction. If the total limit or the one-per-customer rule is already
    // used up (even by a request that arrived a moment earlier), the status is not a valid value, the named CHECK fails and
    // the whole request is refused: nothing is saved.
    const p = cb.promo_row;
    stmts.push(DB.prepare(`INSERT INTO promo_uses (promo_id,customer_id,request_ref,amount,status,created_at,updated_at)
      SELECT ?,?,?,?, CASE WHEN (? = 0 OR (SELECT COUNT(*) FROM promo_uses WHERE promo_id=? AND status<>'released') < ?)
        AND (? = 0 OR NOT EXISTS (SELECT 1 FROM promo_uses WHERE promo_id=? AND customer_id=? AND status<>'released'))
        AND EXISTS (SELECT 1 FROM promo_codes WHERE id=? AND active=1) THEN 'reserved' ELSE 'limit_reached' END, ?, ?`)
      .bind(p.id, uid, ref, cb.promo, p.usage_limit, p.id, p.usage_limit, p.one_per_customer, p.id, uid, p.id, ts, ts));
  }
  if (walletUse > 0) stmts.push(DB.prepare(`UPDATE customers SET on_hold = on_hold + ? WHERE id=?`).bind(walletUse, uid));
  if (utr) stmts.push(DB.prepare(`INSERT INTO utrs (utr,kind,ref,created_at) VALUES (?,?,?,?)`).bind(utr, 'request', ref, ts));
  stmts.push(DB.prepare(`INSERT INTO requests (ref,customer_id,service_key,service_name,category,operator_code,operator_name,circle,account,plan_id,plan_desc,amount,wallet_used,pay_amount,utr,exp_earned,exp_cashback,status,created_at,updated_at,base_cashback,offer_cashback,offer_title,promo_code,promo_cashback)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?,?)`).bind(ref, uid, svc.key, svc.name, svc.category, op.code, op.name, circle, account, planId, planDesc, amount, walletUse, pay, utr, expEarned, expCashback, ts, ts,
    cb.base, cb.offer, cb.offer_title, cb.promo_code, cb.promo));
  stmts.push(DB.prepare(`INSERT INTO saved_numbers (customer_id,service_key,account,operator_code,circle,last_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(customer_id,service_key,account) DO UPDATE SET operator_code=excluded.operator_code, circle=excluded.circle, last_at=excluded.last_at`).bind(uid, svc.key, account, op.code, circle, ts));
  stmts.push(auditStmt(DB, ctx, actor, 'request.submit', ref, null, { service: svc.key, operator: op.code, account, amount, wallet_used: walletUse, pay, utr,
    cashback: { base: cb.base, offer: cb.offer, offer_title: cb.offer_title, promo: cb.promo, promo_code: cb.promo_code, total: cb.total, promo_only: cb.promo_only } }));
  try { await DB.batch(stmts); }
  catch (e) {
    const msg = String(e && e.message);
    if (/promo_limit|limit_reached/i.test(msg)) bad('This promo code has just been fully used. Remove it and submit again.', 409);
    if (/UNIQUE/i.test(msg) && /utr/i.test(msg)) { await audit(DB, ctx, actor, 'request.utr_reused', utr, null, { where: 'request (same moment)' }); bad('This UTR is already used. Each UTR can be used only once.', 409); }
    if (/CHECK/i.test(msg)) bad('Wallet balance changed. Please try again.', 409);
    throw e;
  }
  // Phone alert for the owner and staff (in the background; the customer's request never waits for it or fails because of it).
  queuePush(DB, ctx, 'all', { title: 'B Pay: New request', body: `${pushRupees(amount)} ${String(op.name || '').slice(0, 30)} · ${maskAccount(account)}`, tag: 'req-' + ref, url: '/admin#/pending' });
  if (utr) bpQueue(DB, ctx, settings, [{ kind: 'request', ref }]); // v13: verifies the payment only; Done stays manual
  const r = await DB.prepare(`SELECT ${REQ_PUBLIC} FROM requests WHERE ref=?`).bind(ref).first();
  return json({ ok: true, request: r });
}

// ---------------------------------------------------------------- Web Push (VAPID, RFC 8291 aes128gcm, RFC 8292), WebCrypto only
// New customer request / new add-money UTR -> a phone alert for the owner and staff, even when the app is closed.
// The VAPID key pair is made once inside the Worker and kept in push_keys (private key never leaves this table: no API,
// backup, Excel, restore, reset or maintenance dump returns it). Subscriptions live in push_subs, bound to the admin session
// that made them; they are never part of a customer response and deliberately NOT in backup/restore (phones re-subscribe).
const PUSH_TTL = 3600;
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^jmt\d{1,3}\.google\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
let pushFetch = (u, init) => fetch(u, init);
const b64u = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(t + '==='.slice((t.length + 3) % 4)); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const cat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
function validPushEndpoint(u) {
  let x; try { x = new URL(String(u || '')); } catch (_) { return false; }
  return x.protocol === 'https:' && !x.username && !x.password && (!x.port || x.port === '443') && String(u).length <= 1000 && PUSH_HOSTS.some((re) => re.test(x.hostname));
}
let vapidMemo = null;
async function vapidKeys(DB) {
  if (vapidMemo) return vapidMemo;
  let row = await DB.prepare(`SELECT pub, priv FROM push_keys WHERE k='vapid'`).first();
  if (!row) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    const priv = JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey));
    await DB.prepare(`INSERT OR IGNORE INTO push_keys (k, pub, priv, created_at) VALUES ('vapid', ?, ?, ?)`).bind(pub, priv, nowIso()).run(); // first writer wins
    row = await DB.prepare(`SELECT pub, priv FROM push_keys WHERE k='vapid'`).first();
  }
  const jwk = JSON.parse(row.priv);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y, ext: false }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidMemo = { pub: row.pub, key };
  return vapidMemo;
}
async function vapidJwt(vk, endpoint, subject, now = Date.now()) {
  const u = new URL(endpoint);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: u.origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vk.key, enc.encode(head + '.' + body)); // raw r||s (64 bytes), as JWS ES256 wants
  return `${head}.${body}.${b64u(sig)}`;
}
async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}
// RFC 8291: one record, aes128gcm. Returns the request body.
async function encryptPush(p256dhB64, authB64, plaintext, fixed = {}) {
  const uaPub = unb64u(p256dhB64), auth = unb64u(authB64);
  if (uaPub.length !== 65 || uaPub[0] !== 4 || auth.length < 16) throw new Error('bad subscription keys');
  const as = fixed.asKeys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(plaintext), new Uint8Array([2]))));
  const rs = 4096; const header = new Uint8Array(21); header.set(salt, 0); new DataView(header.buffer).setUint32(16, rs); header[20] = 65;
  return cat(header, asPub, ct);
}
// v15: app languages, and the words of the phone alerts in each (numbers, ₹ amounts, UTR, operator names stay as they are)
const LANGS = ['en', 'bn', 'hi'];
const PUSH_T = {
  'B Pay: New request': { bn: 'B Pay: নতুন রিকোয়েস্ট', hi: 'B Pay: नई रिक्वेस्ट' },
  'B Pay: New add-money UTR': { bn: 'B Pay: টাকা যোগের নতুন UTR', hi: 'B Pay: पैसे जोड़ने का नया UTR' },
  'Add money': { bn: 'টাকা যোগ', hi: 'पैसे जोड़ें' },
  'B Pay: BharatPe': { bn: 'B Pay: BharatPe', hi: 'B Pay: BharatPe' },
  'BharatPe token expired, paste new token': { bn: 'BharatPe টোকেনের মেয়াদ শেষ, নতুন টোকেন দিন', hi: 'BharatPe टोकन की अवधि खत्म, नया टोकन डालें' },
  'B Pay: Test alert': { bn: 'B Pay: টেস্ট অ্যালার্ট', hi: 'B Pay: टेस्ट अलर्ट' },
  'Alerts are working on this phone ✓': { bn: 'এই ফোনে অ্যালার্ট চালু আছে ✓', hi: 'इस फ़ोन पर अलर्ट चालू हैं ✓' },
};
const pushT = (lang, s) => (PUSH_T[s] && PUSH_T[s][lang]) || s;
// the alert as this phone's user reads it: English words are swapped whole; anything else is left as it is
function pushFor(msg, lang) {
  if (!lang || lang === 'en') return msg;
  const out = { ...msg, title: pushT(lang, msg.title) };
  if (msg.bodyParts) out.body = msg.bodyParts.map((p) => pushT(lang, p)).join(''); else out.body = pushT(lang, msg.body);
  return out;
}
const maskAccount = (a) => { const d = String(a || '').replace(/\s/g, ''); return d.length <= 4 ? '••••' : 'x'.repeat(Math.min(6, d.length - 4)) + d.slice(-4); };
const pushRupees = (p) => '₹' + (Number(p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
// Every subscription whose admin session is still valid (and, for staff, whose staff row is still active). Dead ones are removed.
async function pushTargets(DB, who) {
  const now = Date.now();
  // v24: a phone keeps its alerts after its 8-hour admin session times out (keep_until = 30 days after that phone last signed in);
  // Logout, "Log out all devices", a password change, password login turned off, staff removed/disabled and a restore remove them at once.
  await DB.prepare(`DELETE FROM push_subs WHERE sess_hash NOT IN (SELECT id_hash FROM sess WHERE kind='admin' AND expires_at>? AND idle_until>?) AND (keep_until IS NULL OR keep_until<?)`).bind(now, now, now).run();
  const { results } = await DB.prepare(`SELECT p.id, p.endpoint, p.p256dh, p.auth, p.user_key, p.role,
      CASE WHEN p.role='owner' THEN (SELECT v FROM settings WHERE k='admin_lang') ELSE (SELECT s2.lang FROM staff s2 WHERE p.user_key='staff:' || s2.id) END lang FROM push_subs p
    WHERE p.role='owner' OR EXISTS (SELECT 1 FROM staff s WHERE s.active=1 AND p.user_key='staff:' || s.id)`).all();
  return results.filter((r) => who === 'all' || (who === 'owner' && r.role === 'owner') || (typeof who === 'function' && who(r)));
}
async function sendPushTo(DB, subs, msg, origin) {
  if (!subs.length) return { sent: 0, gone: 0, failed: 0 };
  const vk = await vapidKeys(DB); const out = { sent: 0, gone: 0, failed: 0 };
  const { bodyParts, ...plain } = msg; const payloads = {};
  // v15: each phone gets the alert in its user's language (text only; keys, encryption and delivery are unchanged)
  const payloadFor = (lang) => { const l = LANGS.includes(lang) ? lang : 'en'; if (!payloads[l]) { const p = pushFor(msg, l); delete p.bodyParts; payloads[l] = JSON.stringify(l === 'en' ? plain : p); } return payloads[l]; };
  await Promise.all(subs.map(async (s) => {
    try {
      const body = await encryptPush(s.p256dh, s.auth, payloadFor(s.lang));
      const jwt = await vapidJwt(vk, s.endpoint, origin || 'https://bpay.sites.tab.bot');
      const r = await pushFetch(s.endpoint, { method: 'POST', headers: { authorization: `vapid t=${jwt}, k=${vk.pub}`, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(PUSH_TTL), urgency: 'high' }, body });
      if (r.status === 404 || r.status === 410) { out.gone++; await DB.prepare(`DELETE FROM push_subs WHERE id=?`).bind(s.id).run(); }
      else if (r.status >= 200 && r.status < 300) { out.sent++; await DB.prepare(`UPDATE push_subs SET last_ok_at=? WHERE id=?`).bind(nowIso(), s.id).run(); }
      else { out.failed++; console.error('push', r.status); }
    } catch (e) { out.failed++; console.error('push', e && e.message); }
  }));
  return out;
}
// Fire-and-forget: never slows or fails the customer's request.
function queuePush(DB, ctx, who, msg) {
  const p = (async () => sendPushTo(DB, await pushTargets(DB, who), msg, ctx.origin))().catch((e) => console.error('push queue', e && e.message));
  if (ctx.exec && typeof ctx.exec.waitUntil === 'function') ctx.exec.waitUntil(p);
  if (ctx.pushJobs) ctx.pushJobs.push(p); // tests only
  return p;
}

// ---------------------------------------------------------------- BharatPe auto-check (v13)
// Unofficial: the same private endpoint the BharatPe merchant web dashboard uses (files: bharatpe-utr-research.md). A match only ever
// VERIFIES a payment. A recharge is never made Done by it (Done = the recharge was made, and cashback is credited only at Done);
// an add-money is approved through the very same path as the owner's Approve. Any failure falls back to today's manual flow,
// silently for the customer. The token is never logged, never returned by any API and never in a backup.
const BP_URL = 'https://payments-tesseract.bharatpe.in/api/v1/merchant/transactions';
const BP_TIMEOUT_MS = 6000;
const BP_MAX_AGE_MS = 48 * 3600e3;
const BP_PER_REF_MS = 20e3; // at most 1 call per 20 s per request
const BP_HOURLY = 60; // at most 60 BharatPe calls per hour in total
const BP_RECHECK_WINDOW_MS = 15 * 60e3, BP_RECHECK_GAP_MS = 60e3, BP_MAX_TRIES = 3; // the first check + up to 2 lazy re-checks
const BP_ALERT_GAP_MS = 6 * 3600e3;
const BP_ACTOR = 'BharatPe check (auto)';
const BP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
let bpFetch = (u, init) => fetch(u, init);
let bpMemo = { key: '', at: 0, list: null };

const bpOn = (s) => on(s.bharatpe_enabled) && !!s.bharatpe_merchant_id && !!s.bharatpe_token;
const bpLive = (s) => bpOn(s) && s.bharatpe_state !== 'expired'; // an expired token makes no more calls until a new one is saved or Test passes
const bpLast4 = (t) => String(t || '').slice(-4);
function bpTxnPaise(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*\d+(\.\d{1,2})?\s*$/.test(v) ? Number(v) : NaN);
  if (!Number.isFinite(n) || n <= 0) return null;
  const p = Math.round(n * 100); return Math.abs(p - n * 100) < 1e-6 ? p : null;
}
function bpTxnMs(v) {
  let n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : Date.parse(v));
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n; // seconds or milliseconds
}
// Pure: the transaction that proves this payment, or null. Same UTR, the same amount to the paisa, a successful incoming payment, at most ~48 h old.
function bpMatch(list, want, now = Date.now()) {
  if (!Array.isArray(list) || !want || !/^\d{12}$/.test(String(want.utr || '')) || !(Number(want.amount) > 0)) return null;
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    if (String(t.bankReferenceNo ?? '').trim() !== want.utr) continue;
    if (bpTxnPaise(t.amount) !== Number(want.amount)) continue;
    if (String(t.status ?? '').toUpperCase() !== 'SUCCESS') continue;
    if (t.type !== undefined && t.type !== null && String(t.type).toUpperCase() !== 'PAYMENT_RECV') continue;
    const ms = bpTxnMs(t.paymentTimestamp);
    if (ms === null || ms < now - BP_MAX_AGE_MS || ms > now + 10 * 60e3) continue;
    return t;
  }
  return null;
}
// One call for IST today-2 .. today. { ok:true, list } or { ok:false, kind:'expired'|'error'|'limit', detail }. Never throws.
async function bpFetchList(DB, s, { useCache = true, now = Date.now() } = {}) {
  const mid = String(s.bharatpe_merchant_id || ''), token = String(s.bharatpe_token || '');
  if (!mid || !token) return { ok: false, kind: 'error', detail: 'not set' };
  const eDate = istDate(new Date(now)), sDate = istDate(new Date(now - 2 * 86400e3));
  const key = [mid, sDate, eDate, token.length, bpLast4(token)].join('|');
  if (useCache && bpMemo.list && bpMemo.key === key && now - bpMemo.at < BP_PER_REF_MS) return { ok: true, list: bpMemo.list, cached: true };
  if (!(await rateHit(DB, 'bp:call', BP_HOURLY, 3600e3))) return { ok: false, kind: 'limit', detail: 'hourly limit reached' };
  const url = `${BP_URL}?module=PAYMENT_QR&merchantId=${encodeURIComponent(mid)}&sDate=${sDate}&eDate=${eDate}`;
  const ac = new AbortController(); let timer;
  const work = (async () => {
    const res = await bpFetch(url, { method: 'GET', signal: ac.signal, headers: { token, accept: 'application/json, text/plain, */*', 'user-agent': BP_UA } });
    let body = null; try { body = await res.json(); } catch (_) { body = null; }
    return { status: res.status, body };
  })();
  work.catch(() => {});
  try {
    const r = await Promise.race([work, new Promise((_, rej) => { timer = setTimeout(() => { try { ac.abort(); } catch (_) {} rej(new Error('timeout')); }, BP_TIMEOUT_MS); })]);
    const b = r.body && typeof r.body === 'object' ? r.body : null;
    const code = b ? String(b.responseCode ?? b.code ?? '') : '';
    if (r.status === 401 || r.status === 403 || code === '401' || code === '403' || (b && /unauthori[sz]ed/i.test(String(b.status ?? '')))) return { ok: false, kind: 'expired', detail: 'HTTP ' + r.status };
    if (r.status !== 200 || !b) return { ok: false, kind: 'error', detail: 'HTTP ' + r.status };
    const list = b.data && Array.isArray(b.data.transactions) ? b.data.transactions : null;
    if (b.status === false || !list) return { ok: false, kind: 'error', detail: 'unexpected answer' };
    bpMemo = { key, at: now, list };
    return { ok: true, list };
  } catch (e) {
    return { ok: false, kind: 'error', detail: e && e.message === 'timeout' ? 'timeout (6 s)' : 'network' };
  } finally { clearTimeout(timer); }
}
const bpSetStmt = (DB, k, v) => DB.prepare(`INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(k, String(v));
// Only one alert per 6 h, even with two checks failing at the same moment (the row that wins the write sends it).
async function bpClaimAlert(DB, now = Date.now()) {
  const stamp = String(now);
  await DB.prepare(`INSERT INTO settings (k,v) VALUES ('bharatpe_alert_at', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE CAST(COALESCE(settings.v,'0') AS INTEGER) <= ?`).bind(stamp, now - BP_ALERT_GAP_MS).run();
  return (await DB.prepare(`SELECT v FROM settings WHERE k='bharatpe_alert_at'`).first('v')) === stamp;
}
// Keeps the card's status line, writes "BharatPe token expired" once, and sends the owner one push (at most once per 6 h).
async function bpNoteResult(DB, ctx, s, r, { alert = true } = {}) {
  if (r.ok) {
    if (s.bharatpe_state !== 'ok') {
      const was = s.bharatpe_state;
      await DB.batch([bpSetStmt(DB, 'bharatpe_state', 'ok'), bpSetStmt(DB, 'bharatpe_state_at', nowIso()),
        ...(was === 'expired' ? [auditStmt(DB, ctx, BP_ACTOR, 'bharatpe.token_ok', null, { state: was }, { state: 'ok' })] : [])]);
      s.bharatpe_state = 'ok';
    }
    return;
  }
  if (r.kind === 'limit') return;
  if (r.kind === 'expired') {
    // the write that flips the state to "expired" is the one that records it (two checks failing together record it once)
    const c = await DB.prepare(`INSERT INTO settings (k,v) VALUES ('bharatpe_state','expired') ON CONFLICT(k) DO UPDATE SET v='expired' WHERE COALESCE(settings.v,'')<>'expired'`).run();
    s.bharatpe_state = 'expired';
    if (c.meta && c.meta.changes === 1) {
      await DB.batch([bpSetStmt(DB, 'bharatpe_state_at', nowIso()),
        auditStmt(DB, ctx, BP_ACTOR, 'bharatpe.token_expired', null, null, { message: 'BharatPe token expired', detail: r.detail, fallback: 'manual' })]);
      if (alert && (await bpClaimAlert(DB))) queuePush(DB, ctx, 'owner', { title: 'B Pay: BharatPe', body: 'BharatPe token expired, paste new token', tag: 'bp-token', url: '/admin#/settings' });
    }
    return;
  }
  if (s.bharatpe_state !== 'error') { await DB.batch([bpSetStmt(DB, 'bharatpe_state', 'error'), bpSetStmt(DB, 'bharatpe_state_at', nowIso())]); s.bharatpe_state = 'error'; }
  if (await rateHit(DB, 'bp:errlog', 1, 3600e3)) await audit(DB, ctx, BP_ACTOR, 'bharatpe.error', null, null, { detail: r.detail, fallback: 'manual' });
}
// The owner's add-money Approve (one transaction, claimed once). Used by the Approve button and by the BharatPe check.
async function approveTopup(DB, ctx, t, actor, claim, note) {
  const ts = nowIso();
  const claimed = `EXISTS (SELECT 1 FROM topups WHERE id=${Number(t.id)} AND claim='${claim}')`;
  await DB.batch([
    DB.prepare(`UPDATE topups SET status='approved', done_by=?, done_at=?, updated_at=?, claim=? WHERE id=? AND status='pending'`).bind(actor, ts, ts, claim, t.id),
    DB.prepare(`UPDATE customers SET balance = balance + ? WHERE id=? AND ${claimed}`).bind(t.amount, t.customer_id),
    DB.prepare(`INSERT INTO wallet_tx (customer_id,kind,amount,balance_after,ref,note,by,created_at) SELECT ?, 'topup', ?, (SELECT balance FROM customers WHERE id=?), ?, ?, ?, ? WHERE ${claimed}`).bind(t.customer_id, t.amount, t.customer_id, t.ref, 'Money added (UTR ' + t.utr + ')', actor, ts),
    DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE ${claimed}`).bind(ts, actor, 'topup.approve', t.ref, trimJson({ status: 'pending' }), trimJson(note ? { status: 'approved', amount: t.amount, note } : { status: 'approved', amount: t.amount }), ctx.ip, ctx.ua),
  ]);
  return (await DB.prepare(`SELECT claim FROM topups WHERE id=?`).bind(t.id).first('claim')) === claim;
}
async function bpApply(DB, ctx, it, t) {
  const ts = nowIso();
  const info = { utr: it.utr, amount: it.amount, paid_at: new Date(bpTxnMs(t.paymentTimestamp)).toISOString(), by: 'auto (BharatPe)' };
  const mark = DB.prepare(`UPDATE bp_checks SET result='verified', verified_at=? WHERE ref=? AND result<>'verified'`).bind(ts, it.ref);
  if (it.kind === 'request') {
    // Payment verified only. Done (the recharge itself, and the cashback that comes with it) stays a person's button.
    await DB.batch([mark, DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE changes() = 1`)
      .bind(ts, BP_ACTOR, 'request.payment_verified', it.ref, null, trimJson({ ...info, note: 'Payment verified ✓ auto (BharatPe)' }), 'server', 'bharatpe-check')]);
    return true;
  }
  await mark.run();
  const tp = await DB.prepare(`SELECT t.*, c.status cstatus FROM topups t LEFT JOIN customers c ON c.id=t.customer_id WHERE t.ref=?`).bind(it.ref).first();
  if (!tp || tp.status !== 'pending') return false;
  if (tp.cstatus !== 'active') { await audit(DB, ctx, BP_ACTOR, 'topup.payment_verified', it.ref, null, { ...info, note: 'customer is blocked: left for the owner' }); return true; }
  return approveTopup(DB, { ...ctx, ip: 'server', ua: 'bharatpe-check' }, tp, BP_ACTOR, randHex(8), 'auto-approved by BharatPe check');
}
// Check these items (request / add-money refs) against one BharatPe list. Never trusts the client: amount and UTR come from the DB row,
// and the UTR must already be reserved for exactly this item in the utrs table (a match can never bypass UTR uniqueness).
async function bpCheck(DB, ctx, s, items, { recheck = false, now = Date.now() } = {}) {
  if (!bpLive(s)) return { checked: 0, skipped: true };
  const gap = recheck ? BP_RECHECK_GAP_MS : BP_PER_REF_MS;
  const claimed = [];
  for (const it of items) {
    const row = it.kind === 'topup'
      ? await DB.prepare(`SELECT id, ref, customer_id, amount, utr, status FROM topups WHERE ref=?`).bind(it.ref).first()
      : it.kind === 'request' ? await DB.prepare(`SELECT id, ref, pay_amount amount, utr, status FROM requests WHERE ref=?`).bind(it.ref).first() : null;
    if (!row || row.status !== 'pending' || !row.utr || !(row.amount > 0)) continue;
    const own = await DB.prepare(`SELECT ref, kind FROM utrs WHERE utr=?`).bind(row.utr).first();
    if (!own || own.ref !== row.ref || own.kind !== it.kind) continue;
    await DB.prepare(`INSERT OR IGNORE INTO bp_checks (ref,kind,utr,amount,result,tries,created_at) VALUES (?,?,?,?,'pending',0,?)`).bind(row.ref, it.kind, row.utr, row.amount, nowIso()).run();
    const c = await DB.prepare(`UPDATE bp_checks SET tries=tries+1, last_at=? WHERE ref=? AND result<>'verified' AND tries<? AND (last_at IS NULL OR last_at<=?)`).bind(now, row.ref, BP_MAX_TRIES, now - gap).run();
    if (c.meta && c.meta.changes === 1) claimed.push({ ...row, kind: it.kind });
  }
  if (!claimed.length) return { checked: 0 };
  if ((await DB.prepare(`SELECT v FROM settings WHERE k='bharatpe_state'`).first('v')) === 'expired') { // expired meanwhile: no call
    for (const it of claimed) await DB.prepare(`UPDATE bp_checks SET tries=MAX(tries-1,0), result=CASE WHEN result='pending' THEN 'error' ELSE result END WHERE ref=?`).bind(it.ref).run();
    return { checked: 0, skipped: true };
  }
  const r = await bpFetchList(DB, s, { now, useCache: recheck }); // a fresh submit always asks BharatPe; only re-checks may share a list under 20 s old
  await bpNoteResult(DB, ctx, s, r);
  if (!r.ok) {
    for (const it of claimed) {
      if (r.kind === 'limit') await DB.prepare(`UPDATE bp_checks SET tries=MAX(tries-1,0) WHERE ref=?`).bind(it.ref).run(); // no call was made
      else await DB.prepare(`UPDATE bp_checks SET result='error' WHERE ref=? AND result='pending'`).bind(it.ref).run();
    }
    return { checked: 0, error: r.kind };
  }
  let verified = 0;
  for (const it of claimed) {
    const t = bpMatch(r.list, { utr: it.utr, amount: it.amount }, now);
    if (!t) { await DB.prepare(`UPDATE bp_checks SET result='not_found' WHERE ref=? AND result<>'verified'`).bind(it.ref).run(); continue; }
    if (await bpApply(DB, ctx, it, t)) verified++;
  }
  return { checked: claimed.length, verified };
}
// Fire-and-forget, like the push alerts: the customer's submit never waits for BharatPe or sees its errors.
function bpQueue(DB, ctx, s, items) {
  if (!bpLive(s)) return null; // OFF = no rows, no calls
  const p = bpCheck(DB, ctx, s, items).catch((e) => console.error('bharatpe check', e && e.message));
  if (ctx.exec && typeof ctx.exec.waitUntil === 'function') ctx.exec.waitUntil(p);
  if (ctx.bpJobs) ctx.bpJobs.push(p); // tests only
  return p;
}
// Lazy re-check when an admin opens Pending: unverified UTRs under 15 min old, at most once a minute, at most 2 re-checks each.
function bpSweep(DB, ctx, s, now = Date.now()) {
  if (!bpLive(s)) return null;
  const p = (async () => {
    const since = new Date(now - BP_RECHECK_WINDOW_MS).toISOString();
    const { results } = await DB.prepare(`SELECT ref, kind FROM bp_checks WHERE result IN ('pending','not_found','error') AND tries < ? AND created_at >= ? AND (last_at IS NULL OR last_at <= ?) ORDER BY created_at LIMIT 30`)
      .bind(BP_MAX_TRIES, since, now - BP_RECHECK_GAP_MS).all();
    if (!results.length) return { checked: 0 };
    if (!(await rateHit(DB, 'bp:sweep', 1, BP_RECHECK_GAP_MS))) return { checked: 0 };
    return bpCheck(DB, ctx, s, results, { recheck: true, now });
  })().catch((e) => console.error('bharatpe recheck', e && e.message));
  if (ctx.exec && typeof ctx.exec.waitUntil === 'function') ctx.exec.waitUntil(p);
  if (ctx.bpJobs) ctx.bpJobs.push(p);
  return p;
}
function bpView(s) {
  let last = null; try { const x = s.bharatpe_last_test ? JSON.parse(s.bharatpe_last_test) : null; if (x) last = { at: x.at, result: x.result, count: x.count }; } catch (_) {}
  return { merchant_id: s.bharatpe_merchant_id || '', token_saved: !!s.bharatpe_token, token_last4: s.bharatpe_token ? bpLast4(s.bharatpe_token) : '',
    enabled: on(s.bharatpe_enabled), state: s.bharatpe_state || '', state_at: s.bharatpe_state_at || '', last_test: last };
}
const pushUserKey = (admin) => admin.role === 'owner' ? 'owner' : 'staff:' + admin.staff_id;

// ---------------------------------------------------------------- staff permissions (server-side, default deny)
// owner = Bagbul (Google bagbulshops@gmail.com, the admin password, or the temporary maintenance key): everything.
// Every admin route a non-owner may use is listed here; anything not listed is refused for staff and managers.
const STAFF_ROUTES = [
  ['GET', /^\/me$/, 'staff'], ['POST', /^\/lang$/, 'staff'], ['POST', /^\/logout$/, 'staff'], ['GET', /^\/queue$/, 'staff'], ['GET', /^\/requests$/, 'staff'],
  ['GET', /^\/push\/key$/, 'staff'], ['POST', /^\/push\/subscribe$/, 'staff'], ['POST', /^\/push\/unsubscribe$/, 'staff'],
  ['POST', /^\/requests\/\d+\/(done|reject)$/, 'staff'], ['GET', /^\/requests\/\d+\/whatsapp$/, 'staff'], ['POST', /^\/requests\/\d+\/whatsapp$/, 'staff'],
  ['GET', /^\/customers$/, 'manager'], ['GET', /^\/customers\/\d+$/, 'manager'], ['POST', /^\/customers\/\d+\/block$/, 'manager'],
  ['GET', /^\/catalog$/, 'manager'], ['POST', /^\/plans$/, 'manager'], ['POST', /^\/plans\/\d+\/delete$/, 'manager'],
];
// Owner-only routes, listed so the matrix is explicit. They are NOT in STAFF_ROUTES, so staff and managers get 403 (default deny).
const OWNER_ONLY_ROUTES = [
  ['GET', /^\/backup\/snapshots$/], ['POST', /^\/backup\/snapshots$/], ['GET', /^\/backup\/snapshots\/download$/], ['POST', /^\/backup\/snapshots\/restore$/],
  ['GET', /^\/backup-key$/], ['POST', /^\/backup-key\/new$/], ['POST', /^\/backup-key\/off$/],
  ['POST', /^\/provider\/commission$/],
  ['GET', /^\/sessions$/], ['POST', /^\/sessions\/logout-all$/],
  ['POST', /^\/push\/test$/],
  ['GET', /^\/bharatpe$/], ['POST', /^\/bharatpe$/], ['POST', /^\/bharatpe\/toggle$/], ['POST', /^\/bharatpe\/test$/],
  ['GET', /^\/stats\/detail$/],
  ['GET', /^\/ai\/(settings|team)$/], ['POST', /^\/ai\/(settings|test|meta|run|media)$/], ['POST', /^\/ai\/social\/(fb|ig|ig-publish)$/],
  ['GET', /^\/ai\/chat$/], ['POST', /^\/ai\/(chat|chat\/clear|confirm|cancel|voice)$/], // v21 Talk to Arjun + AI voice
  ['GET', /^\/promo-report$/], ['GET', /^\/promo-report\/uses$/], // v22 Promo report (read-only)
  ['GET', /^\/delete-requests$/], ['POST', /^\/delete-requests\/\d+\/(complete|reject)$/], // v24 customer "Delete my account / data"
  ['GET', /^\/backup\/full$/], ['POST', /^\/restore$/], ['POST', /^\/reset$/], ['GET', /^\/security$/], ['POST', /^\/security$/], ['GET', /^\/settings$/], ['POST', /^\/settings$/],
  ['POST', /^\/customers\/\d+\/wallet$/], ['GET', /^\/staff$/], ['POST', /^\/staff$/], ['POST', /^\/staff\/\d+(\/delete)?$/], ['POST', /^\/operators$/], ['POST', /^\/services$/], // listed for the v24 rules document
];
const ROLE_RANK = { staff: 1, manager: 2, owner: 9 };
function allowedFor(admin, method, path) {
  if (admin.role === 'owner') return true;
  const need = STAFF_ROUTES.find(([m, re]) => m === method && re.test(path));
  return !!need && (ROLE_RANK[admin.role] || 0) >= ROLE_RANK[need[2]];
}
// What staff and managers may see of a request: no commission, profit or provider balance (those are the owner's business).
function forRole(admin, r) {
  if (!r || admin.role === 'owner') return r;
  const { exp_earned, earned, ...rest } = r; return rest;
}
const PERMISSION_TABLE = [
  ['Pending requests: see, Done, Reject (with reason), WhatsApp message', 'yes', 'yes', 'yes'],
  ['All requests (search)', 'yes', 'yes', 'yes'],
  ['Customers: view, block / unblock', 'yes', 'yes', 'no'],
  ['Plans', 'yes', 'yes', 'no'],
  ['Offers: promo codes, happy hours, offer cards', 'yes', 'no', 'no'],
  ['Customer notes and tags (Regular, VIP, Watch)', 'yes', 'no', 'no'],
  ['Wallet add / deduct, add-money approvals', 'yes', 'no', 'no'],
  ['Dashboard, Income, Provider balance, Close day', 'yes', 'no', 'no'],
  ['My Lapu commission (on Provider balance)', 'yes', 'no', 'no'],
  ['Support tickets', 'yes', 'no', 'no'],
  ['Services & rates (commission, cashback)', 'yes', 'no', 'no'],
  ['Settings, Login & security, Staff accounts', 'yes', 'no', 'no'],
  ['Backup, Restore, Reset, Excel export, Audit log', 'yes', 'no', 'no'],
  ['Weekly backups (list, download, restore, make now), Backup key for Tab', 'yes', 'no', 'no'],
  ['Customer "Delete my account / data" requests', 'yes', 'no', 'no'],
  ['AI Team (Gemini key, agents, posts and videos, Facebook / Instagram)', 'yes', 'no', 'no'],
];

// ---------------------------------------------------------------- fraud flags (computed on the server, shown to the shop only)
// "Needs attention" on the dashboard: pending requests with at least one warning.
async function attentionList(DB) {
  const { results } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status='pending' ORDER BY r.id ASC LIMIT 200`).all();
  const flags = await fraudFlags(DB, results.map((r) => r.id));
  return results.filter((r) => flags[r.id]).map((r) => ({ ...r, flags: flags[r.id] }));
}
async function fraudFlags(DB, ids) {
  if (!ids.length) return {};
  const since30 = new Date(Date.now() - 30 * 864e5).toISOString();
  const { results } = await DB.prepare(`SELECT r.id, r.customer_id,
      (SELECT COUNT(*) FROM requests x WHERE x.customer_id=r.customer_id AND x.status='rejected' AND x.updated_at >= ?) rej30,
      (SELECT COUNT(*) FROM requests x WHERE x.account=r.account AND x.amount=r.amount AND x.id<>r.id
         AND x.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', r.created_at, '-10 minutes') AND x.created_at <= strftime('%Y-%m-%dT%H:%M:%fZ', r.created_at, '+10 minutes')) dup10,
      (SELECT COUNT(*) FROM requests x WHERE x.customer_id=r.customer_id AND x.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', r.created_at, '-60 minutes') AND x.created_at <= r.created_at) hour_n,
      (SELECT COUNT(*) FROM audit a WHERE a.actor='customer #' || r.customer_id AND a.action IN ('utr.duplicate','request.utr_reused') AND a.at >= ?) utr_tries,
      (SELECT tags FROM customer_notes n WHERE n.customer_id=r.customer_id) tags
    FROM requests r WHERE r.id IN (${ids.map(() => '?').join(',')})`).bind(since30, since30, ...ids).all();
  const out = {};
  for (const x of results) {
    const f = [];
    if (x.rej30 >= 3) f.push({ code: 'rejected', text: `${x.rej30} rejected requests in the last 30 days` });
    if (x.dup10 > 0) f.push({ code: 'repeat', text: 'Same number and same amount requested again within 10 minutes' });
    if (x.hour_n > 5) f.push({ code: 'burst', text: `${x.hour_n} requests from this customer within one hour` });
    if (x.utr_tries > 0) f.push({ code: 'utr', text: `Tried a UTR that was already used (${x.utr_tries}× in 30 days) — that request was refused as always` });
    if (String(x.tags || '').split(',').includes('Watch')) f.push({ code: 'watch', text: 'Customer is on your Watch list' });
    if (f.length) out[x.id] = f;
  }
  return out;
}
const TAGS = ['Regular', 'VIP', 'Watch'];

// ---------------------------------------------------------------- v20 AI Team (owner only)
// Agents: CEO (daily briefing), Report (end-of-day numbers), Pending (requests waiting too long), Support (reply drafts for open
// tickets; NEVER sent by the server: the owner taps "Use this reply" and sends it himself), Marketing (captions + hashtags; the
// image and the video are drawn in the owner's browser). With a Gemini key, Gemini writes the words; without one (or when the free
// limit is reached) each agent still answers from built-in templates. Gemini only ever gets totals and ticket text: no names, mobile
// numbers, UTRs, passwords or tokens (long digit runs in ticket text are masked). The key is write-only (HIDDEN_SETTINGS).
const AI_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];
const AI_DEFAULT_MODEL = 'gemini-3.8-flash'; // Google AI docs (Oct 2026): Gemini 3.8 Flash, free tier "Free of charge"
const AI_FALLBACK_MODEL = 'gemini-flash-latest'; // used once if the chosen model is retired (404)
const AI_AGENTS = ['ceo', 'report', 'pending', 'support', 'marketing'];
const AI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GRAPH_URL = 'https://graph.facebook.com/v26.0/';
const AI_TIMEOUT_MS = 25000;
const AI_MEDIA_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp4': 'mp4', 'video/webm': 'webm' };
const AI_MEDIA_MAX = 40 * 1024 * 1024;
const AI_MEDIA_DAYS = 14;
let aiFetch = (u, init) => fetch(u, init);
let metaFetch = (u, init) => fetch(u, init);
const aiLast4 = (s) => String(s || '').slice(-4);
const aiCap = (s) => { const n = Math.floor(Number(s.ai_cap)); return n >= 1 && n <= 1000 ? n : 50; };
const aiPendingMin = (s) => { const n = Math.floor(Number(s.ai_pending_min)); return n >= 1 && n <= 1440 ? n : 10; };
const aiModel = (s) => AI_MODELS.includes(s.ai_model) ? s.ai_model : AI_DEFAULT_MODEL;
const aiLang = (l) => (['en', 'bn', 'hi'].includes(l) ? l : 'en');
const aiDefLang = (s) => (['en', 'bn', 'hi'].includes(s.ai_lang) ? s.ai_lang : 'bn'); // v21 "AI language" (the app UI is English; the AI talks Bangla by default)
const AI_LANG_NAME = { en: 'simple English', bn: 'Bengali (Bangla script)', hi: 'Hindi (Devanagari script)' };
const aiDayKey = () => 'ai:day:' + istDate();
async function aiUsedToday(DB) { return Number(await DB.prepare(`SELECT COUNT(*) n FROM rate WHERE k=?`).bind(aiDayKey()).first('n')); }
function aiSetStmt(DB, k, v) { return DB.prepare(`INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(k, v); }
function aiView(s, used) {
  let last = null; try { const x = s.ai_last_test ? JSON.parse(s.ai_last_test) : null; if (x) last = { at: x.at, result: x.result }; } catch (_) {}
  return { key_saved: !!s.ai_gemini_key, key_last4: s.ai_gemini_key ? aiLast4(s.ai_gemini_key) : '', model: aiModel(s), models: AI_MODELS, default_model: AI_DEFAULT_MODEL,
    cap: aiCap(s), used_today: used, pending_min: aiPendingMin(s), auto: on(s.ai_auto), last_test: last, team_on: aiTeamOn(s), ai_lang: aiDefLang(s), tts_models: AI_TTS_MODELS, tts_voices: AI_TTS_VOICES,
    meta: { enabled: on(s.meta_enabled), page_saved: !!s.meta_page_id, page_last4: s.meta_page_id ? aiLast4(s.meta_page_id) : '', token_saved: !!s.meta_fb_token,
      token_last4: s.meta_fb_token ? aiLast4(s.meta_fb_token) : '', ig_saved: !!s.meta_ig_id, ig_last4: s.meta_ig_id ? aiLast4(s.meta_ig_id) : '' } };
}
// One Gemini call (server-side, the stored key in a header, never in a URL or a log). Counts against the daily cap BEFORE calling.
// Answers { ok, text } or { ok:false, kind: nokey | cap | invalid | quota | billing | blocked | error }.
async function geminiCall(DB, s, prompt, { wantJson = false, count = true } = {}) {
  const key = s.ai_gemini_key; if (!key) return { ok: false, kind: 'nokey' };
  if (!aiTeamOn(s)) return { ok: false, kind: 'off' }; // v21 master switch: no Gemini call at all while the AI Team is OFF
  if (count && !(await rateHit(DB, aiDayKey(), aiCap(s), 2 * 86400e3))) return { ok: false, kind: 'cap' };
  let model = aiModel(s);
  for (let attempt = 0; attempt < 2; attempt++) {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), AI_TIMEOUT_MS);
    let res, body = null;
    try {
      res = await aiFetch(AI_URL + model + ':generateContent', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.7, ...(wantJson ? { responseMimeType: 'application/json' } : {}) } }) });
      try { body = await res.json(); } catch (_) { body = null; }
    } catch (e) { clearTimeout(timer); return { ok: false, kind: 'error', why: e && e.name === 'AbortError' ? 'timeout' : 'network' }; }
    clearTimeout(timer);
    if (res.ok) {
      const c = body && body.candidates && body.candidates[0];
      const text = c && c.content && Array.isArray(c.content.parts) ? c.content.parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim() : '';
      if (!text) return { ok: false, kind: (body && body.promptFeedback && body.promptFeedback.blockReason) || (c && c.finishReason === 'SAFETY') ? 'blocked' : 'error', why: 'empty answer' };
      return { ok: true, text, model };
    }
    const err = (body && body.error) || {}; const msg = String(err.message || '') + ' ' + JSON.stringify(err.details || []); const st = String(err.status || '');
    if (res.status === 429 || st === 'RESOURCE_EXHAUSTED') return { ok: false, kind: 'quota' };
    if (/API_KEY_INVALID|API key not valid|API key expired|API_KEY_/i.test(msg) || res.status === 401 || (res.status === 403 && /PERMISSION_DENIED/.test(st))) return { ok: false, kind: 'invalid' };
    if (res.status === 404 && attempt === 0 && model !== AI_FALLBACK_MODEL) { model = AI_FALLBACK_MODEL; continue; }
    if (/billing|location is not supported|FAILED_PRECONDITION/i.test(msg + st)) return { ok: false, kind: 'billing' };
    return { ok: false, kind: 'error', why: 'HTTP ' + res.status };
  }
  return { ok: false, kind: 'error', why: 'model not found' };
}
function aiParseJson(text) {
  const t = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch (_) {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (_) {} }
  return null;
}
const aiStr = (v, max = 600) => String(v == null ? '' : v).replace(/[*`]/g, '').replace(/^#{1,6}\s+/gm, '').replace(/[ \t]+\n/g, '\n').trim().slice(0, max);
const aiList = (v, n, max = 200) => (Array.isArray(v) ? v : []).map((x) => aiStr(x, max)).filter(Boolean).slice(0, n);
// mask anything that could be a UTR, mobile number, card or account number before ticket text leaves the server
// a mobile number keeps only its first 2 and last 2 digits (98xxxxxx53); any other run of 7+ digits (UTR, account, card) is removed
const aiMask = (t) => String(t || '').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)*/g, '[email]').replace(/(?:\+?\d[\s-]?){7,}/g, (run) => {
  let d = run.replace(/\D/g, ''); if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  const tail = /[\s-]$/.test(run) ? run.slice(-1) : '';
  return (d.length === 10 && /^[6-9]/.test(d) && !/^\d{12}$/.test(run.replace(/\D/g, '')) ? d.slice(0, 2) + 'xxxxxx' + d.slice(-2) : '[number]') + tail;
}).slice(0, 400);

// The shop's numbers (the same queries as /dashboard and the v17 tile details).
async function aiShopNumbers(DB, s) {
  const today = istDate(), from7 = istDate(new Date(Date.now() - 6 * 86400e3)); const pmin = aiPendingMin(s);
  const t = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) vol, COALESCE(SUM(earned),0) earned, COALESCE(SUM(cashback),0) cb FROM requests WHERE status='success' AND ${IST_DAY}=?`).bind(today).first();
  const w = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) vol, COALESCE(SUM(earned),0) earned, COALESCE(SUM(cashback),0) cb FROM requests WHERE status='success' AND ${IST_DAY}>=? AND ${IST_DAY}<=?`).bind(from7, today).first();
  const cutoff = new Date(Date.now() - pmin * 60e3).toISOString();
  const c = await DB.prepare(`SELECT (SELECT COUNT(*) FROM customers) customers, (SELECT COUNT(*) FROM requests WHERE status='pending') pending,
      (SELECT COUNT(*) FROM requests WHERE status='pending' AND created_at<?) pending_old, (SELECT MIN(created_at) FROM requests WHERE status='pending') oldest,
      (SELECT COUNT(*) FROM requests WHERE status='rejected' AND date(updated_at,'+330 minutes')=?) rejected_today,
      (SELECT COUNT(*) FROM customers WHERE date(created_at,'+330 minutes')=?) new_today, (SELECT COUNT(*) FROM customers WHERE date(created_at,'+330 minutes')>=?) new_7d,
      (SELECT COALESCE(SUM(balance),0) FROM customers) wallet_total, (SELECT COALESCE(SUM(on_hold),0) FROM customers) on_hold,
      (SELECT COUNT(*) FROM tickets WHERE status<>'closed') tickets_open, (SELECT COUNT(*) FROM topups WHERE status='pending') topups_pending`).bind(cutoff, today, today, from7).first();
  const pv = await providerInfo(DB, s);
  return { date: today, pending_minutes: pmin,
    today: { done: t.n, volume: t.vol, commission: t.earned, cashback: t.cb, profit: t.earned - t.cb },
    last7: { done: w.n, volume: w.vol, commission: w.earned, cashback: w.cb, profit: w.earned - w.cb },
    pending: c.pending, pending_old: c.pending_old, oldest_minutes: c.oldest ? Math.max(0, Math.floor((Date.now() - Date.parse(c.oldest)) / 60e3)) : 0,
    rejected_today: c.rejected_today, customers: c.customers, new_customers_today: c.new_today, new_customers_7d: c.new_7d,
    wallet_owed: c.wallet_total, on_hold: c.on_hold, tickets_open: c.tickets_open, topups_pending: c.topups_pending,
    provider: { started: pv.started, balance: pv.balance, low: pv.low, negative: pv.negative } };
}
// The numbers as Gemini sees them: rupees, no names, no mobile numbers, no UTRs.
function aiNumbersForPrompt(n) {
  const m = (o) => ({ done_requests: o.done, volume_rs: rupees(o.volume), commission_rs: rupees(o.commission), cashback_given_rs: rupees(o.cashback), profit_rs: rupees(o.profit) });
  return { today: m(n.today), last_7_days: m(n.last7), pending_now: n.pending, [`pending_over_${n.pending_minutes}_min`]: n.pending_old, oldest_pending_min: n.oldest_minutes,
    rejected_today: n.rejected_today, customers_total: n.customers, new_customers_today: n.new_customers_today, new_customers_7d: n.new_customers_7d,
    wallet_owed_to_customers_rs: rupees(n.wallet_owed), open_support_tickets: n.tickets_open, add_money_waiting: n.topups_pending,
    provider_balance_rs: n.provider.started ? rupees(n.provider.balance) : 'not tracked', provider_balance_low: !!n.provider.low || !!n.provider.negative };
}
// Built-in words (used without a key, or when Gemini is not available). Numbers stay as numbers in every language.
const AIT = {
  en: { brief: 'Today: {0} recharges done, volume {1}, commission {2}, cashback {3}, profit {4}. Last 7 days: {5} done, profit {6}.',
    pend: '{0} requests are waiting now.', pendOld: '{0} requests are waiting more than {1} min. Please finish them first.', rej: '{0} rejected today. Check the reasons.',
    lowBal: 'Provider (Lapu) balance is low: {0}. Top up soon.', negBal: 'Provider (Lapu) balance is negative: {0}. Top up now.', noBal: 'Enter your Lapu balance in Income → Provider balance to track it.',
    tickets: '{0} support tickets are open. Reply to them.', newCust: '{0} new customers today. Say thanks with a small cashback offer.', quiet: 'A quiet day. Share an offer post on Facebook / WhatsApp.',
    wallet: 'Customers have {0} in their wallets. Remind them they can use it.', keep: 'Keep the Done speed fast: customers come back when it is quick.',
    report: 'End of day {0}\nRecharges done: {1}\nVolume: {2}\nCommission: {3}\nCashback given: {4}\nProfit: {5}\nRejected: {6}\nPending now: {7}\nNew customers: {8}\nLast 7 days profit: {9}',
    remind: 'Reminder: {0} requests are waiting more than {1} min (oldest {2} min). Please finish them in the app now.', none: 'No request is waiting more than {0} min. All good.',
    reply: { failed: 'Sorry for the trouble. We are checking your request {0} and will fix it soon. If the recharge failed, your money will be returned.', payment: 'Thank you. We are checking your payment for request {0} and will update you soon.', other: 'Thank you for your message. We are looking into request {0} and will reply soon.' } },
  bn: { brief: 'আজ: {0}টি রিচার্জ হয়েছে, মোট {1}, কমিশন {2}, ক্যাশব্যাক {3}, লাভ {4}। গত 7 দিন: {5}টি, লাভ {6}।',
    pend: 'এখন {0}টি রিকোয়েস্ট বাকি।', pendOld: '{0}টি রিকোয়েস্ট {1} মিনিটের বেশি বাকি। আগে এগুলো শেষ করুন।', rej: 'আজ {0}টি বাতিল। কারণগুলো দেখুন।',
    lowBal: 'Lapu ব্যালেন্স কম: {0}। তাড়াতাড়ি টাকা ভরুন।', negBal: 'Lapu ব্যালেন্স মাইনাসে: {0}। এখনই টাকা ভরুন।', noBal: 'হিসাব রাখতে Income → Provider balance-এ Lapu ব্যালেন্স লিখুন।',
    tickets: '{0}টি সাপোর্ট টিকিট খোলা। উত্তর দিন।', newCust: 'আজ {0} জন নতুন কাস্টমার। ছোট ক্যাশব্যাক অফার দিয়ে ধন্যবাদ জানান।', quiet: 'আজ কাজ কম। Facebook / WhatsApp-এ একটা অফার পোস্ট দিন।',
    wallet: 'কাস্টমারদের ওয়ালেটে {0} আছে। মনে করিয়ে দিন যে তাঁরা এটা খরচ করতে পারেন।', keep: 'Done তাড়াতাড়ি করুন: দ্রুত হলে কাস্টমার আবার আসে।',
    report: 'দিনের শেষ {0}\nরিচার্জ হয়েছে: {1}\nমোট টাকা: {2}\nকমিশন: {3}\nক্যাশব্যাক: {4}\nলাভ: {5}\nবাতিল: {6}\nএখন বাকি: {7}\nনতুন কাস্টমার: {8}\nগত 7 দিনের লাভ: {9}',
    remind: 'মনে করানো: {0}টি রিকোয়েস্ট {1} মিনিটের বেশি বাকি (সবচেয়ে পুরনো {2} মিনিট)। এখনই অ্যাপে শেষ করুন।', none: '{0} মিনিটের বেশি কোনো রিকোয়েস্ট বাকি নেই। সব ঠিক আছে।',
    reply: { failed: 'অসুবিধার জন্য দুঃখিত। আপনার রিকোয়েস্ট {0} আমরা দেখছি, তাড়াতাড়ি ঠিক করে দেব। রিচার্জ না হলে টাকা ফেরত পাবেন।', payment: 'ধন্যবাদ। রিকোয়েস্ট {0}-এর পেমেন্ট আমরা দেখছি, তাড়াতাড়ি জানাব।', other: 'মেসেজের জন্য ধন্যবাদ। রিকোয়েস্ট {0} আমরা দেখছি, তাড়াতাড়ি উত্তর দেব।' } },
  hi: { brief: 'आज: {0} रिचार्ज हुए, कुल {1}, कमीशन {2}, कैशबैक {3}, फायदा {4}। पिछले 7 दिन: {5}, फायदा {6}।',
    pend: 'अभी {0} रिक्वेस्ट बाकी हैं।', pendOld: '{0} रिक्वेस्ट {1} मिनट से ज़्यादा से बाकी हैं। पहले इन्हें पूरा करें।', rej: 'आज {0} रिजेक्ट हुईं। कारण देखें।',
    lowBal: 'Lapu बैलेंस कम है: {0}। जल्दी पैसे डालें।', negBal: 'Lapu बैलेंस माइनस में है: {0}। अभी पैसे डालें।', noBal: 'हिसाब रखने के लिए Income → Provider balance में Lapu बैलेंस लिखें।',
    tickets: '{0} सपोर्ट टिकट खुले हैं। जवाब दें।', newCust: 'आज {0} नए कस्टमर। छोटे कैशबैक ऑफर से धन्यवाद कहें।', quiet: 'आज काम कम है। Facebook / WhatsApp पर एक ऑफर पोस्ट डालें।',
    wallet: 'कस्टमर के वॉलेट में {0} हैं। याद दिलाएँ कि वे इसे इस्तेमाल कर सकते हैं।', keep: 'Done जल्दी करें: जल्दी काम होने पर कस्टमर वापस आते हैं।',
    report: 'दिन का हिसाब {0}\nरिचार्ज हुए: {1}\nकुल पैसा: {2}\nकमीशन: {3}\nकैशबैक: {4}\nफायदा: {5}\nरिजेक्ट: {6}\nअभी बाकी: {7}\nनए कस्टमर: {8}\nपिछले 7 दिन का फायदा: {9}',
    remind: 'याद दिलाना: {0} रिक्वेस्ट {1} मिनट से ज़्यादा से बाकी हैं (सबसे पुरानी {2} मिनट)। अभी ऐप में पूरा करें।', none: '{0} मिनट से ज़्यादा कोई रिक्वेस्ट बाकी नहीं है। सब ठीक है।',
    reply: { failed: 'परेशानी के लिए माफ़ी। आपकी रिक्वेस्ट {0} हम देख रहे हैं, जल्दी ठीक करेंगे। रिचार्ज नहीं हुआ तो पैसे वापस मिलेंगे।', payment: 'धन्यवाद। रिक्वेस्ट {0} का पेमेंट हम देख रहे हैं, जल्दी बताएँगे।', other: 'मैसेज के लिए धन्यवाद। रिक्वेस्ट {0} हम देख रहे हैं, जल्दी जवाब देंगे।' } },
};
const aiFill = (tpl, ...v) => tpl.replace(/\{(\d+)\}/g, (m, i) => (v[+i] !== undefined ? v[+i] : m));
const rsTxt = (p) => (Number(p) < 0 ? '-' : '') + '₹' + (Math.abs(Number(p || 0)) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
function aiRuleWarnings(n, L) {
  const w = [];
  if (n.provider.negative) w.push(aiFill(L.negBal, rsTxt(n.provider.balance))); else if (n.provider.low) w.push(aiFill(L.lowBal, rsTxt(n.provider.balance)));
  if (n.pending_old > 0) w.push(aiFill(L.pendOld, n.pending_old, n.pending_minutes));
  if (n.rejected_today >= 3) w.push(aiFill(L.rej, n.rejected_today));
  return w;
}
function aiRuleActions(n, L) {
  const a = [];
  if (n.pending > 0) a.push(aiFill(L.pend, n.pending));
  if (n.tickets_open > 0) a.push(aiFill(L.tickets, n.tickets_open));
  if (!n.provider.started) a.push(L.noBal);
  if (n.new_customers_today > 0) a.push(aiFill(L.newCust, n.new_customers_today));
  if (n.today.done < 5) a.push(L.quiet);
  if (n.wallet_owed > 0) a.push(aiFill(L.wallet, rsTxt(n.wallet_owed)));
  a.push(L.keep);
  return a.slice(0, 3);
}
const aiBriefLine = (n, L) => aiFill(L.brief, n.today.done, rsTxt(n.today.volume), rsTxt(n.today.commission), rsTxt(n.today.cashback), rsTxt(n.today.profit), n.last7.done, rsTxt(n.last7.profit));
async function aiLatest(DB, agent) {
  const r = await DB.prepare(`SELECT id, agent, ok, ai, kind, output, model, auto, created_at FROM ai_runs WHERE agent=? ORDER BY id DESC LIMIT 1`).bind(agent).first();
  if (!r) return null; let out = null; try { out = JSON.parse(r.output); } catch (_) { out = null; }
  return { id: r.id, agent: r.agent, ai: !!r.ai, kind: r.kind || '', model: r.model || '', auto: !!r.auto, created_at: r.created_at, output: out };
}
// Runs one agent and stores its output (ai_runs) with an audit row. Never sends anything to anyone.
async function aiRunAgent(DB, ctx, s, actor, agent, opt = {}) {
  const lang = ['en', 'bn', 'hi'].includes(opt.lang) ? opt.lang : aiDefLang(s); const L = AIT[lang]; const n = await aiShopNumbers(DB, s);
  let out = {}; let g = { ok: false, kind: 'nokey' };
  if (agent === 'ceo') {
    const team = {}; for (const a of ['report', 'pending', 'support', 'marketing']) { const x = await aiLatest(DB, a); if (x && x.output) team[a] = aiStr(x.output.summary || x.output.reminder || x.output.caption || (x.output.drafts ? x.output.drafts.length + ' reply drafts' : ''), 160); }
    out = { summary: aiBriefLine(n, L), actions: aiRuleActions(n, L), warnings: aiRuleWarnings(n, L), numbers: n };
    g = await geminiCall(DB, s, `You are the CEO of "B Pay", a small mobile recharge and bill payment shop in West Bengal, India. Write today's short briefing for the owner in ${AI_LANG_NAME[lang]}.
Shop numbers (rupees): ${JSON.stringify(aiNumbersForPrompt(n))}
Team notes: ${JSON.stringify(team)}
Answer ONLY as JSON: {"summary":"2-3 short sentences on what happened","actions":["exactly 3 short, practical actions for today"],"warnings":["0-3 warnings, e.g. low provider balance or many pending; empty if none"]}. Use the numbers exactly. Max 110 words. No markdown.`, { wantJson: true });
    const j = g.ok ? aiParseJson(g.text) : null;
    if (j && aiStr(j.summary)) out = { ...out, summary: aiStr(j.summary, 700), actions: aiList(j.actions, 3), warnings: aiList(j.warnings, 3) };
    else if (g.ok) g = { ok: false, kind: 'error', why: 'bad answer' };
  } else if (agent === 'report') {
    const text = aiFill(L.report, n.date, n.today.done, rsTxt(n.today.volume), rsTxt(n.today.commission), rsTxt(n.today.cashback), rsTxt(n.today.profit), n.rejected_today, n.pending, n.new_customers_today, rsTxt(n.last7.profit));
    out = { summary: text, text, numbers: n };
    g = await geminiCall(DB, s, `Write the end-of-day report of "B Pay", a small mobile recharge shop in West Bengal, India, for its owner in ${AI_LANG_NAME[lang]}.
Numbers (rupees): ${JSON.stringify(aiNumbersForPrompt(n))}
Plain text, max 9 short lines: the key numbers (done, volume, commission, cashback, profit, rejected, pending, new customers), a comparison with the 7-day average, and one tip for tomorrow. Use the numbers exactly. No markdown.`);
    if (g.ok) out = { ...out, summary: aiStr(g.text, 1200), text: aiStr(g.text, 1200) };
  } else if (agent === 'pending') {
    const cutoff = new Date(Date.now() - n.pending_minutes * 60e3).toISOString();
    const { results } = await DB.prepare(`SELECT id, ref, operator_name, service_name, amount, created_at FROM requests WHERE status='pending' AND created_at<? ORDER BY id ASC LIMIT 50`).bind(cutoff).all();
    const items = results.map((r) => ({ id: r.id, ref: r.ref, operator: r.operator_name || r.service_name || '', amount: r.amount, minutes: Math.max(0, Math.floor((Date.now() - Date.parse(r.created_at)) / 60e3)) }));
    const oldest = items.length ? Math.max(...items.map((i) => i.minutes)) : 0;
    const reminder = items.length ? aiFill(L.remind, items.length, n.pending_minutes, oldest) : aiFill(L.none, n.pending_minutes);
    out = { summary: reminder, reminder, minutes: n.pending_minutes, items };
    if (items.length) {
      g = await geminiCall(DB, s, `Write a short, friendly reminder (max 2 sentences, ${AI_LANG_NAME[lang]}) for the owner and staff of a mobile recharge shop: ${items.length} customer requests are waiting more than ${n.pending_minutes} minutes, the oldest ${oldest} minutes (${items.slice(0, 8).map((i) => `${i.operator} ₹${rupees(i.amount)} ${i.minutes} min`).join('; ')}). Ask them to finish these now. Plain text, no markdown.`);
      if (g.ok) out = { ...out, reminder: aiStr(g.text, 500), summary: aiStr(g.text, 500) };
    }
  } else if (agent === 'support') {
    const { results: tks } = await DB.prepare(`SELECT t.id, t.ref, t.category, t.status, t.request_ref, c.name customer_name, c.lang customer_lang, r.operator_name, r.service_name, r.amount, r.status req_status, r.reason
      FROM tickets t LEFT JOIN customers c ON c.id=t.customer_id LEFT JOIN requests r ON r.id=t.request_id WHERE t.status='open' ORDER BY t.updated_at DESC LIMIT 5`).all();
    const msgs = {};
    for (const t of tks) { const { results } = await DB.prepare(`SELECT sender, body FROM ticket_msgs WHERE ticket_id=? ORDER BY id DESC LIMIT 4`).bind(t.id).all(); msgs[t.id] = results.reverse(); }
    const guess = (t) => { const txt = msgs[t.id].filter((m) => m.sender === 'customer').map((m) => m.body).join(' '); return /[\u0980-\u09FF]/.test(txt) ? 'bn' : /[\u0900-\u097F]/.test(txt) ? 'hi' : (['bn', 'hi'].includes(t.customer_lang) && !/[A-Za-z]{3}/.test(txt) ? t.customer_lang : 'en'); };
    const drafts = tks.map((t) => { const l = guess(t); const R = AIT[l].reply; const k = /fail|refund|not|wrong/i.test(t.category || '') ? 'failed' : /pay|utr|money/i.test(t.category || '') ? 'payment' : 'other';
      return { ticket_id: t.id, ref: t.ref, request_ref: t.request_ref, category: t.category, customer: aiStr(t.customer_name, 60), lang: l, last: aiStr((msgs[t.id].filter((m) => m.sender === 'customer').pop() || {}).body, 200), reply: aiFill(R[k], t.request_ref), ai: false }; });
    out = { summary: drafts.length ? drafts.length + ' reply drafts' : '', drafts, sent: false };
    if (drafts.length) {
      const items = tks.map((t) => ({ id: t.id, problem: t.category, request: { service: t.operator_name || t.service_name || '', amount_rs: rupees(t.amount), status: t.req_status || '', reject_reason: t.reason || '' },
        messages: msgs[t.id].map((m) => ({ from: m.sender === 'admin' ? 'shop' : 'customer', text: aiMask(m.body) })) }));
      g = await geminiCall(DB, s, `You help the owner of "B Pay", a mobile recharge shop in West Bengal, India, answer customer support tickets. For each ticket write ONE short, polite reply (max 3 sentences) in the SAME language and script the customer wrote in (Bengali, Hindi, English or Banglish). Do not promise anything you cannot know; never ask for passwords or OTPs; say the shop is checking if unsure. The owner reviews every reply before sending.
Tickets: ${JSON.stringify(items)}
Answer ONLY as JSON: {"replies":[{"id":<ticket id>,"reply":"..."}]}`, { wantJson: true });
      const j = g.ok ? aiParseJson(g.text) : null;
      if (j && Array.isArray(j.replies)) { for (const r of j.replies) { const d = drafts.find((x) => x.ticket_id === Number(r.id)); if (d && aiStr(r.reply)) { d.reply = aiStr(r.reply, 1000); d.ai = true; } } }
      else if (g.ok) g = { ok: false, kind: 'error', why: 'bad answer' };
    }
  } else if (agent === 'marketing') {
    const mlang = aiLang(opt.lang); const brief = aiStr(opt.brief, 300); const amount = Math.max(0, Math.min(100000, Math.round(Number(opt.amount) || 0))); const operator = aiStr(opt.operator, 40);
    let offers = [];
    if (!brief) {
      const { results: o1 } = await DB.prepare(`SELECT title, subtitle FROM offers WHERE active=1 ORDER BY sort, id DESC LIMIT 3`).all();
      const ao = await activeOffers(DB); offers = [...ao.map((o) => `${o.title} (+${o.extra_pct}% cashback)`), ...o1.map((o) => [o.title, o.subtitle].filter(Boolean).join(' - '))].slice(0, 4);
    }
    const shop = aiStr(s.shop_name || s.app_name || 'B Pay', 40); const phone = aiStr(s.support_whatsapp || s.support_phone, 15);
    const base = brief || offers[0] || '';
    out = { ...aiMarketingFallback(mlang, base, amount, operator, shop), lang: mlang, brief, amount, operator, offers, shop, phone };
    g = await geminiCall(DB, s, `Write a Facebook/Instagram post for "${shop}", a mobile recharge, DTH and bill payment shop and app in West Bengal, India. Language: ${AI_LANG_NAME[mlang]}.
Offer: ${base || 'fast, safe mobile recharge with cashback on every recharge'}${amount ? `; amount ₹${amount}` : ''}${operator ? `; operator ${operator}` : ''}.
Answer ONLY as JSON: {"caption":"2-4 short lines with 1-3 emojis and a call to action to recharge in the B Pay app","hashtags":["6-10 hashtags without spaces"],"headline":"max 5 words for an image","sub":"max 9 words for an image","cta":"max 3 words, e.g. Recharge now"}. No markdown.`, { wantJson: true });
    const j = g.ok ? aiParseJson(g.text) : null;
    if (j && aiStr(j.caption)) out = { ...out, caption: aiStr(j.caption, 1500), hashtags: aiList(j.hashtags, 12, 40).map((h) => '#' + h.replace(/^#+/, '').replace(/\s+/g, '')), headline: aiStr(j.headline, 60) || out.headline, sub: aiStr(j.sub, 90) || out.sub, cta: aiStr(j.cta, 30) || out.cta };
    else if (g.ok) g = { ok: false, kind: 'error', why: 'bad answer' };
    out.summary = out.caption.split('\n')[0];
  } else bad('Unknown agent');
  out.lang = out.lang || lang;
  const ai = g.ok ? 1 : 0; const kind = g.ok ? 'ai' : g.kind;
  await DB.batch([
    DB.prepare(`INSERT INTO ai_runs (agent, ok, ai, kind, output, model, auto, by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`).bind(agent, 1, ai, kind, JSON.stringify(out), g.ok ? g.model : null, opt.auto ? 1 : 0, String(actor).slice(0, 120), nowIso()),
    DB.prepare(`DELETE FROM ai_runs WHERE agent=? AND id NOT IN (SELECT id FROM ai_runs WHERE agent=? ORDER BY id DESC LIMIT 30)`).bind(agent, agent),
    auditStmt(DB, ctx, actor, 'ai.run', agent, null, { agent, gemini: g.ok ? 'used' : kind, auto: !!opt.auto, lang: out.lang }),
  ]);
  return { run: await aiLatest(DB, agent), gemini: g.ok ? 'ok' : kind };
}
function aiMarketingFallback(lang, base, amount, operator, shop) {
  const T = {
    en: { head: amount ? `${operator ? operator + ' ' : ''}₹${amount} Recharge` : 'Recharge in seconds', sub: base || 'Mobile, DTH & bills · cashback every time', cta: 'Recharge now',
      cap: `${base ? '🔥 ' + base + '\n' : '⚡ Fast & safe mobile recharge.\n'}${amount ? `💸 ${operator ? operator + ' ' : ''}₹${amount} recharge in seconds.\n` : '💸 Cashback on every recharge.\n'}📲 Open the ${shop} app and recharge now!` },
    bn: { head: amount ? `${operator ? operator + ' ' : ''}₹${amount} রিচার্জ` : 'মুহূর্তে রিচার্জ', sub: base || 'মোবাইল, DTH আর বিল · প্রতিবার ক্যাশব্যাক', cta: 'এখনই রিচার্জ',
      cap: `${base ? '🔥 ' + base + '\n' : '⚡ দ্রুত আর নিরাপদ মোবাইল রিচার্জ।\n'}${amount ? `💸 ${operator ? operator + ' ' : ''}₹${amount} রিচার্জ মুহূর্তে।\n` : '💸 প্রতি রিচার্জে ক্যাশব্যাক।\n'}📲 ${shop} অ্যাপ খুলে এখনই রিচার্জ করুন!` },
    hi: { head: amount ? `${operator ? operator + ' ' : ''}₹${amount} रिचार्ज` : 'सेकंडों में रिचार्ज', sub: base || 'मोबाइल, DTH और बिल · हर बार कैशबैक', cta: 'अभी रिचार्ज करें',
      cap: `${base ? '🔥 ' + base + '\n' : '⚡ तेज़ और सुरक्षित मोबाइल रिचार्ज।\n'}${amount ? `💸 ${operator ? operator + ' ' : ''}₹${amount} रिचार्ज सेकंडों में।\n` : '💸 हर रिचार्ज पर कैशबैक।\n'}📲 ${shop} ऐप खोलें और अभी रिचार्ज करें!` },
  }[lang];
  const tags = ['#BPay', '#Recharge', '#MobileRecharge', '#Cashback', '#WestBengal', '#Jio', '#Airtel', '#Vi', '#BSNL'];
  return { caption: T.cap, hashtags: tags, headline: T.head, sub: aiStr(T.sub, 90), cta: T.cta };
}
// Lazy daily runs (this hosting has no scheduled triggers): when the owner opens the admin after 8 AM IST the CEO runs once that day,
// after 9 PM IST the Report runs once. Only with the toggle ON and a key saved. In the background; never slows the page.
function aiLazyKick(env, ctx, s) {
  if (!on(s.ai_auto) || !s.ai_gemini_key || !aiTeamOn(s)) return;
  const h = new Date(Date.now() + 330 * 60e3).getUTCHours();
  const jobs = []; if (h >= 8) jobs.push('ceo'); if (h >= 21) jobs.push('report');
  if (!jobs.length) return;
  const p = (async () => {
    for (const a of jobs) {
      if (!(await rateHit(env.DB, `ai:auto:${a}:${istDate()}`, 1, 2 * 86400e3))) continue;
      try { await aiRunAgent(env.DB, { ip: 'server', ua: 'AI Team daily run' }, s, 'system (AI Team daily run)', a, { auto: true }); } catch (_) {}
    }
  })().catch(() => {});
  if (ctx.exec && typeof ctx.exec.waitUntil === 'function') ctx.exec.waitUntil(p);
}
async function graphPost(path, form) {
  let res, body = null;
  try { res = await metaFetch(GRAPH_URL + path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }); body = await res.json().catch(() => null); }
  catch (_) { return { ok: false, error: 'Could not reach Facebook. Try again.' }; }
  if (res.ok && body && !body.error) return { ok: true, body };
  const e = (body && body.error) || {};
  const words = e.code === 190 ? 'The Page access token is expired or wrong. Paste a new one in Settings.' : e.code === 10 || e.code === 200 ? 'The token does not have permission to post on this Page.' : e.code === 9007 ? 'not_ready' : 'Facebook said: ' + String(e.message || 'error ' + (res && res.status)).slice(0, 200);
  return { ok: false, error: words, code: e.code || 0 };
}
async function graphGet(path, params) {
  try { const res = await metaFetch(GRAPH_URL + path + '?' + new URLSearchParams(params).toString(), { method: 'GET' }); const body = await res.json().catch(() => null); return res.ok && body && !body.error ? { ok: true, body } : { ok: false, body }; }
  catch (_) { return { ok: false }; }
}

// ---------------------------------------------------------------- v21 Talk to Arjun (CEO chat) + AI voice for the marketing video
// The owner talks to Arjun (type or speak). Arjun answers from the shop's numbers (the same aggregates as the CEO agent), gives tasks
// to the team (Report, Pending, Support drafts, Marketing posts) and may PROPOSE a change to exactly three things: the mobile cashback %,
// an offer / promo / happy hour on or off, and the daily AI schedule. A proposal changes nothing: the owner taps Confirm, and
// /ai/confirm then runs the EXISTING owner-only endpoint (/operators, /happy, /promos, /offers, /ai/settings) with its own checks and
// its usual audit row (actor "… · via AI chat, confirmed by owner"). Arjun never touches requests, wallets, balances, UTRs, customers,
// staff, passwords, keys or BharatPe: those are refused before anything else runs, and nothing outside the three allowed changes can
// even be expressed as a proposal. The chat itself writes only ai_chat rows, the AI call counter and an audit row.
const AI_CHAT_KEEP = 50, AI_CHAT_HISTORY = 10, AI_CHAT_MAX = 400, AI_PROPOSAL_MIN = 30, AI_CASHBACK_MAX = 20;
// AI voice (Gemini text-to-speech). ai.google.dev pricing + speech-generation docs, read 25 Oct 2026: gemini-3.8-flash-tts and
// gemini-3.8-flash-lite-tts are "Free of charge" on the free tier (a small daily request limit per model) and both list Bangla and Hindi.
const AI_TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
const AI_TTS_VOICES = ['Puck', 'Kore', 'Achird', 'Zephyr'];
const aiTeamOn = (s) => String(s.ai_team_on ?? '1') !== '0'; // the AI Team master switch (default ON; a normal setting, so it is in backups)
const aiDigits = (t) => String(t || '').replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09E6)).replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));
// what may be stored or sent to Gemini of the owner's words: long numbers, mobiles, emails and anything that looks like a key are hidden
const aiScrub = (t) => aiMask(String(t || '').slice(0, AI_CHAT_MAX)).replace(/AIza[0-9A-Za-z_\-]{8,}/g, '[hidden]')
  .replace(/(?=[A-Za-z0-9_\-|.]*\d)(?=[A-Za-z0-9_\-|.]*[A-Za-z])[A-Za-z0-9_\-|.]{24,}/g, '[hidden]');
const AI_RX = {
  pw: /pass ?word|passwd|\botp\b|\bpin\b|পাসওয়ার্ড|পাসওয়ার্ড|ওটিপি|পিন নম্বর|पासवर्ड|ओटीपी/i,
  key: /api ?key|gemini ?key|\bkeys?\b|\btoken\b|\bsecret\b|এপিআই কী|এপিআই কি|টোকেন|जेमिनी की|एपीआई की|टोकन/i,
  bp: /bharat ?pe|ভারত ?পে|भारत ?पे/i,
  utr: /\butr\b|ইউটিআর|यूटीआर/i,
  staff: /\bstaffs?\b|স্টাফ|কর্মচারী|स्टाफ|कर्मचारी/i,
  wallet: /wallet|ওয়ালেট|ওয়ালেট|वॉलेट|वालेट/i,
  customer: /customer|কাস্টমার|গ্রাহক|ग्राहक|कस्टमर/i,
  req: /\brequests?\b|রিকোয়েস্ট|রিকোয়েস্ট|रिक्वेस्ट|रिकवेस्ट/i,
  doneRej: /\b(done|reject|approve|refund)\b|রিজেক্ট|ফেরত|বাতিল কর|रिजेक्ट|रिफंड|डन कर/i,
  balance: /balance|ব্যালেন্স|ব্যালান্স|बैलेंस/i,
  act: /\b(set|change|update|make|add|credit|debit|deduct|remove|delete|block|unblock|reset|send|transfer|give|cancel|top ?up|turn|switch|koro|koren|kor|kore|dao|daw|dio|den|deo|bodlao|bodlan|barao|baran|komao|katao|chalu|bondho|band|karo|kardo|badlo|hatao|banao|banaw)\b|করো|করুন|কর(?:\s|$)|করে দাও|দাও|দিন|বদলাও|বাড়াও|কমাও|কাটো|পাঠাও|মুছে|ব্লক|চালু|বন্ধ|করো|करो|करें|कर दो|\sदो(?:\s|$|[।?!.,])|बदलो|बढ़ाओ|घटाओ|भेजो|हटाओ|ब्लॉक|चालू|बंद/i,
  ask: /\?|\b(koto|kato|how much|how many|what|kemon|kya|kitna|kitne|kitni|batao|bolo|tell|show|dekhao)\b|কত|কেমন|কী|বলো|দেখাও|कितना|कितने|क्या|बताओ|दिखाओ/i,
  mkt: /\b(post|posts|poster|video|reel|caption|banner|advert|ad)\b|পোস্ট|পোস্টার|ভিডিও|ভিডিও|রিল|বিজ্ঞাপন|ক্যাপশন|पोस्ट|पोस्टर|वीडियो|रील|विज्ञापन/i,
  cash: /cash ?back|ক্যাশ ?ব্যাক|ক্যাশব্যাক|कैश ?बैक/i,
  pct: /(\d+(?:\.\d+)?)\s*(?:%|percent|pc\b|parsent|persent|শতাংশ|পার্সেন্ট|পারসেন্ট|प्रतिशत|परसेंट)/i,
  offer: /offer|promo|happy ?hour|festival|অফার|প্রোমো|ফেস্টিভ্যাল|ऑफर|प्रोमो/i,
  onW: /\b(on|start|chalu|chaalu|enable|activate|shuru|suru)\b|চালু|শুরু|चालू|शुरू/i,
  offW: /\b(off|stop|bondho|bandho|band|disable|deactivate|close|bond)\b|বন্ধ|बंद|रोको/i,
  sched: /schedule|daily|\broj\b|rojkar|protidin|every ?day|auto|রোজ|প্রতিদিন|রোজকার|रोज़|रोज|हर दिन/i,
  report: /report|hisab|hishab|hisheb|হিসাব|হিসেব|রিপোর্ট|रिपोर्ट|हिसाब/i,
  support: /ticket|support|\breply\b|replies|uttor|jobab|জবাব|টিকিট|সাপোর্ট|উত্তর|टिकट|सपोर्ट|जवाब/i,
  pend: /pending|\bbaki\b|বাকি|পেন্ডিং|पेंडिंग|बाकी/i,
  remind: /remind|reminder|list|dekhao|show|মনে করা|লিস্ট|দেখাও|याद|लिस्ट|दिखाओ/i,
  brief: /briefing|\bbrief\b|summary|ki holo|kী holo|সারাংশ|কী হলো|কি হলো|सारांश|क्या हुआ/i,
  provider: /lapu|provider|লাপু|প্রোভাইডার|लापू|प्रोवाइडर/i,
  comm: /commission|komisan|kamision|কমিশন|कमीशन/i,
  income: /income|\baay\b|\bay\b|kamai|profit|labh|\blav\b|sale|bikri|business|earning|ইনকাম|আয়|আয়|লাভ|বিক্রি|ব্যবসা|কামাই|कमाई|आय|फायदा|मुनाफा|बिक्री|इनकम/i,
  today: /today|aaj|\baj\b|আজ|आज/i,
  newc: /new customer|notun|নতুন|नए/i,
  ops: { JIO: /\bjio\b|জিও|জিয়ো|जियो/i, AIRTEL: /airtel|এয়ারটেল|এয়ারটেল|एयरटेल/i, VI: /\bvi\b|vodafone|idea|ভিআই|ভোডাফোন|वीआई|वोडाफोन/i, BSNL: /bsnl|বিএসএনএল|बीएसएनएल/i },
};
// Built-in words for the chat (en / bn / hi). Numbers stay numbers in every language.
const AIC = {
  en: { off: 'AI Team is off. Turn it on (Home → AI Team switch) to talk to me.',
    refuse: { requests: 'I can\'t mark requests Done or Reject, or refund. Please do it yourself in Pending.', wallet: 'I never touch customer wallets. Please do it yourself in Customers → open the customer → Wallet.',
      balance: 'I can\'t change any balance. Set the Lapu balance yourself in Income → Provider balance.', utr: 'I never see or change UTRs. Check them yourself in Pending or All requests.',
      customers: 'I can\'t change customers. Please do it yourself in Customers.', staff: 'I can\'t touch staff accounts. Please do it yourself in More → Login & security.',
      password: 'I never handle passwords or OTPs. Change them yourself in More → Login & security.', keys: 'I never see or change keys or tokens. Paste them yourself in AI → Settings.',
      bharatpe: 'I can\'t touch BharatPe. Set it yourself in More → Settings → BharatPe.' },
    income: 'Today: {0} done, volume {1}, commission {2}, cashback given {3}, profit {4}. Last 7 days profit: {5}.',
    pending: '{0} requests are pending now{1}.', pendOld: ', {0} of them waiting more than {1} min (oldest {2} min)', pendNone: 'No request is pending now. 👍',
    provider: 'Lapu (provider) balance: {0}{1}.', provLow: ' — low, top up soon', provNone: 'Lapu balance is not tracked yet. Enter it in Income → Provider balance.',
    comm: 'Commission today: {0}. Last 7 days: {1}.', cashback: 'Cashback given today: {0} (7 days: {1}). Mobile cashback setting: {2}.',
    customers: 'Customers: {0} in total, {1} new today, {2} new in 7 days.', tickets: '{0} support tickets are open.', wallet: 'Customers have {0} in their wallets (owed by the shop).',
    help: 'Ask me: "today\'s income?", "how many pending?", "Lapu balance?", "commission?". Or tell me: "make a post: upto 5% cashback", "today\'s report", "draft replies to tickets", "set cashback 5%", "offers off".',
    task: { report: 'Mitali made today\'s report:', pending: 'Sourav checked the pending requests:', support: 'Priya drafted {0} replies. Open Support to check and send them.', support0: 'Priya found no open tickets. 🎉',
      marketing: 'Rana made the post ✅ Caption ready. Open Marketing for the image and the video{0}.', ceo: 'My briefing:' },
    vidNote: ' (tap Make video, add a voice there)',
    prop: { cashback: 'Change mobile cashback to {0}%? Nothing changes until you tap Confirm.', offerOn: 'Turn ON these offers? Nothing changes until you tap Confirm.', offerOff: 'Turn OFF these offers? Nothing changes until you tap Confirm.',
      schedOn: 'Turn ON the daily CEO + Report run? Nothing changes until you tap Confirm.', schedOff: 'Turn OFF the daily CEO + Report run? Nothing changes until you tap Confirm.',
      same: 'That is already set. Nothing to change.', noOffers: 'There is no matching offer to change. See More → Offers.', which: 'Which offer? Say its name: {0}.', tooHigh: 'I can propose cashback from 0 to {0}%. For more, change it yourself in Services & rates.',
      noKeyNote: ' (it runs only with a Gemini key saved)' },
    done: 'Done ✅ {0}', failed: 'Could not change it: {0}', cancelled: 'OK, cancelled. Nothing changed.', expired: 'This proposal is old. Ask me again.' },
  bn: { off: 'AI Team বন্ধ আছে। আমার সাথে কথা বলতে চালু করুন (Home → AI Team সুইচ)।',
    refuse: { requests: 'আমি রিকোয়েস্ট Done বা Reject বা রিফান্ড করতে পারি না। Pending এ গিয়ে নিজে করুন।', wallet: 'আমি কাস্টমারের ওয়ালেট ছুঁই না। Customers → কাস্টমার খুলে → Wallet এ নিজে করুন।',
      balance: 'আমি কোনো ব্যালেন্স বদলাতে পারি না। Lapu ব্যালেন্স Income → Provider balance এ নিজে দিন।', utr: 'আমি UTR দেখি না বা বদলাই না। Pending বা All requests এ নিজে দেখুন।',
      customers: 'আমি কাস্টমার বদলাতে পারি না। Customers এ নিজে করুন।', staff: 'আমি স্টাফ অ্যাকাউন্ট ছুঁই না। More → Login & security এ নিজে করুন।',
      password: 'আমি পাসওয়ার্ড বা OTP ছুঁই না। More → Login & security এ নিজে বদলান।', keys: 'আমি কোনো key বা token দেখি না। AI → Settings এ নিজে বসান।',
      bharatpe: 'আমি BharatPe ছুঁতে পারি না। More → Settings → BharatPe এ নিজে করুন।' },
    income: 'আজ: {0}টি Done, মোট {1}, কমিশন {2}, ক্যাশব্যাক {3}, লাভ {4}। গত 7 দিনের লাভ: {5}।',
    pending: 'এখন {0}টি রিকোয়েস্ট বাকি{1}।', pendOld: ', তার মধ্যে {0}টি {1} মিনিটের বেশি (সবচেয়ে পুরনো {2} মিনিট)', pendNone: 'এখন কোনো রিকোয়েস্ট বাকি নেই। 👍',
    provider: 'Lapu ব্যালেন্স: {0}{1}।', provLow: ' — কম আছে, তাড়াতাড়ি টাকা ভরুন', provNone: 'Lapu ব্যালেন্স এখনো দেওয়া হয়নি। Income → Provider balance এ দিন।',
    comm: 'আজকের কমিশন: {0}। গত 7 দিন: {1}।', cashback: 'আজ ক্যাশব্যাক দেওয়া হয়েছে: {0} (7 দিন: {1})। মোবাইল ক্যাশব্যাক সেটিং: {2}।',
    customers: 'কাস্টমার: মোট {0} জন, আজ নতুন {1}, 7 দিনে নতুন {2}।', tickets: '{0}টি সাপোর্ট টিকিট খোলা।', wallet: 'কাস্টমারদের ওয়ালেটে {0} আছে (দোকানের দেনা)।',
    help: 'জিজ্ঞেস করুন: "আজ কত ইনকাম?", "কতগুলো পেন্ডিং?", "Lapu ব্যালেন্স কত?", "কমিশন কত?"। বা বলুন: "upto 5% cashback এর পোস্ট বানাও", "আজকের রিপোর্ট", "টিকিটের উত্তর লেখো", "ক্যাশব্যাক 5% করো", "অফার বন্ধ করো"।',
    task: { report: 'মিতালী আজকের রিপোর্ট বানিয়েছে:', pending: 'সৌরভ পেন্ডিং দেখেছে:', support: 'প্রিয়া {0}টি উত্তর লিখেছে। Support খুলে দেখে পাঠান।', support0: 'প্রিয়া কোনো খোলা টিকিট পায়নি। 🎉',
      marketing: 'রানা পোস্ট বানিয়েছে ✅ ক্যাপশন রেডি। ছবি আর ভিডিওর জন্য Marketing খুলুন{0}।', ceo: 'আমার ব্রিফিং:' },
    vidNote: ' (Make video চাপুন, ওখানে ভয়েস দিন)',
    prop: { cashback: 'মোবাইল ক্যাশব্যাক {0}% করব? Confirm না চাপা পর্যন্ত কিছুই বদলাবে না।', offerOn: 'এই অফারগুলো চালু করব? Confirm না চাপা পর্যন্ত কিছুই বদলাবে না।', offerOff: 'এই অফারগুলো বন্ধ করব? Confirm না চাপা পর্যন্ত কিছুই বদলাবে না।',
      schedOn: 'রোজ CEO + Report চালু করব? Confirm না চাপা পর্যন্ত কিছুই বদলাবে না।', schedOff: 'রোজ CEO + Report বন্ধ করব? Confirm না চাপা পর্যন্ত কিছুই বদলাবে না।',
      same: 'এটা আগে থেকেই সেট আছে। বদলানোর কিছু নেই।', noOffers: 'মেলে এমন কোনো অফার নেই। More → Offers দেখুন।', which: 'কোন অফার? নাম বলুন: {0}।', tooHigh: 'আমি 0 থেকে {0}% পর্যন্ত ক্যাশব্যাক প্রস্তাব করতে পারি। বেশি চাইলে Services & rates এ নিজে করুন।',
      noKeyNote: ' (Gemini key থাকলে তবেই চলবে)' },
    done: 'হয়ে গেছে ✅ {0}', failed: 'বদলানো গেল না: {0}', cancelled: 'ঠিক আছে, বাতিল। কিছুই বদলায়নি।', expired: 'এই প্রস্তাব পুরনো হয়ে গেছে। আবার বলুন।' },
  hi: { off: 'AI Team बंद है। मुझसे बात करने के लिए चालू करें (Home → AI Team स्विच)।',
    refuse: { requests: 'मैं रिक्वेस्ट Done या Reject या रिफंड नहीं कर सकता। Pending में खुद करें।', wallet: 'मैं कस्टमर के वॉलेट को नहीं छूता। Customers → कस्टमर खोलें → Wallet में खुद करें।',
      balance: 'मैं कोई बैलेंस नहीं बदल सकता। Lapu बैलेंस Income → Provider balance में खुद डालें।', utr: 'मैं UTR नहीं देखता, न बदलता। Pending या All requests में खुद देखें।',
      customers: 'मैं कस्टमर नहीं बदल सकता। Customers में खुद करें।', staff: 'मैं स्टाफ अकाउंट नहीं छूता। More → Login & security में खुद करें।',
      password: 'मैं पासवर्ड या OTP नहीं छूता। More → Login & security में खुद बदलें।', keys: 'मैं कोई key या token नहीं देखता। AI → Settings में खुद डालें।',
      bharatpe: 'मैं BharatPe नहीं छू सकता। More → Settings → BharatPe में खुद करें।' },
    income: 'आज: {0} Done, कुल {1}, कमीशन {2}, कैशबैक {3}, फायदा {4}। पिछले 7 दिन का फायदा: {5}।',
    pending: 'अभी {0} रिक्वेस्ट बाकी हैं{1}।', pendOld: ', उनमें {0} रिक्वेस्ट {1} मिनट से ज़्यादा (सबसे पुरानी {2} मिनट)', pendNone: 'अभी कोई रिक्वेस्ट बाकी नहीं। 👍',
    provider: 'Lapu बैलेंस: {0}{1}।', provLow: ' — कम है, जल्दी पैसे डालें', provNone: 'Lapu बैलेंस अभी दर्ज नहीं है। Income → Provider balance में डालें।',
    comm: 'आज का कमीशन: {0}। पिछले 7 दिन: {1}।', cashback: 'आज दिया गया कैशबैक: {0} (7 दिन: {1})। मोबाइल कैशबैक सेटिंग: {2}।',
    customers: 'कस्टमर: कुल {0}, आज नए {1}, 7 दिन में नए {2}।', tickets: '{0} सपोर्ट टिकट खुले हैं।', wallet: 'कस्टमर के वॉलेट में {0} हैं (दुकान पर बकाया)।',
    help: 'पूछें: "आज कितनी कमाई?", "कितने पेंडिंग?", "Lapu बैलेंस?", "कमीशन?"। या कहें: "upto 5% cashback की पोस्ट बनाओ", "आज की रिपोर्ट", "टिकट के जवाब लिखो", "कैशबैक 5% करो", "ऑफर बंद करो"।',
    task: { report: 'मिताली ने आज की रिपोर्ट बनाई:', pending: 'सौरभ ने पेंडिंग देखी:', support: 'प्रिया ने {0} जवाब लिखे। Support खोलकर देखें और भेजें।', support0: 'प्रिया को कोई खुला टिकट नहीं मिला। 🎉',
      marketing: 'राणा ने पोस्ट बना दी ✅ कैप्शन तैयार। फोटो और वीडियो के लिए Marketing खोलें{0}।', ceo: 'मेरी ब्रीफिंग:' },
    vidNote: ' (Make video दबाएँ, वहाँ आवाज़ जोड़ें)',
    prop: { cashback: 'मोबाइल कैशबैक {0}% कर दूँ? Confirm दबाने तक कुछ नहीं बदलेगा।', offerOn: 'ये ऑफर चालू कर दूँ? Confirm दबाने तक कुछ नहीं बदलेगा।', offerOff: 'ये ऑफर बंद कर दूँ? Confirm दबाने तक कुछ नहीं बदलेगा।',
      schedOn: 'रोज़ CEO + Report चालू कर दूँ? Confirm दबाने तक कुछ नहीं बदलेगा।', schedOff: 'रोज़ CEO + Report बंद कर दूँ? Confirm दबाने तक कुछ नहीं बदलेगा।',
      same: 'यह पहले से सेट है। बदलने को कुछ नहीं।', noOffers: 'ऐसा कोई ऑफर नहीं मिला। More → Offers देखें।', which: 'कौन सा ऑफर? नाम बताएँ: {0}।', tooHigh: 'मैं 0 से {0}% तक कैशबैक सुझा सकता हूँ। ज़्यादा के लिए Services & rates में खुद करें।',
      noKeyNote: ' (Gemini key होने पर ही चलेगा)' },
    done: 'हो गया ✅ {0}', failed: 'नहीं बदल पाया: {0}', cancelled: 'ठीक है, रद्द। कुछ नहीं बदला।', expired: 'यह सुझाव पुराना हो गया। फिर से कहें।' },
};
const rateTxt = (o) => o.cust_type === 'flat' ? '₹' + Number(o.cust_comm || 0) + ' flat' : Number(o.cust_comm || 0) + '%';
// The cashback the shop gives now on mobile recharge (per operator) and the biggest live extra % (happy hour / festival).
async function aiCashbackInfo(DB) {
  const { results: ops } = await DB.prepare(`SELECT code, name, enabled, cust_comm, cust_type FROM operators WHERE category='mobile' ORDER BY sort, name`).all();
  const live = ops.filter((o) => o.enabled);
  const pcts = live.filter((o) => o.cust_type !== 'flat').map((o) => Number(o.cust_comm) || 0);
  let offerMax = 0; for (const o of await activeOffers(DB)) if (!o.service_key || o.service_key === 'mobile') offerMax = Math.max(offerMax, Number(o.extra_pct) || 0);
  return { operators: live.map((o) => ({ code: o.code, name: o.name, rate: rateTxt(o), pct: o.cust_type === 'flat' ? null : Number(o.cust_comm) || 0 })),
    max_pct: pcts.length ? Math.max(...pcts) : 0, offer_max_pct: offerMax, max_total_pct: (pcts.length ? Math.max(...pcts) : 0) + offerMax };
}
// Which forbidden area a message is about (refused before anything else), or ''.
function aiForbidden(t) {
  if (AI_RX.pw.test(t)) return 'password'; if (AI_RX.key.test(t)) return 'keys'; if (AI_RX.bp.test(t)) return 'bharatpe'; if (AI_RX.utr.test(t)) return 'utr'; if (AI_RX.staff.test(t)) return 'staff';
  const act = AI_RX.act.test(t);
  if (AI_RX.wallet.test(t) && act) return 'wallet';
  if (AI_RX.doneRej.test(t) && (act || AI_RX.req.test(t))) return 'requests';
  if (AI_RX.req.test(t) && act && !AI_RX.mkt.test(t) && !AI_RX.remind.test(t)) return 'requests';
  return '';
}
function aiBriefFrom(raw) {
  const t = String(raw || ''); const c = t.indexOf(':'); if (c >= 0 && t.slice(c + 1).trim().length >= 3) return aiStr(t.slice(c + 1), 200);
  return aiStr(t.replace(/\b(please|plz|pls|make|create|write|do|me|a|an|the|for|of|new|post|posts|poster|video|reel|caption|banner|ad|advert|banao|banaw|bana|baniye|kore|koro|dao|daw|de|er|ar|ekta|akta|ekti|niye|nie|tomi|tumi|ami|amar|jonno|ke|ka|ki|ek|karo|kar|do|ye|on|about)\b/gi, ' ')
    .replace(/পোস্ট|পোস্টার|ভিডিও|রিল|বিজ্ঞাপন|ক্যাপশন|বানাও|বানিয়ে|বানাও|দাও|করো|একটা|এর|নিয়ে|জন্য|पोस्ट|पोस्टर|वीडियो|रील|बनाओ|बना|दो|का|की|एक|के लिए/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, ''), 200);
}
// The rule reader: what the owner wants, without Gemini. { type: refuse|task|cashback|offer|schedule|question|unknown, ... }
function aiChatIntent(text) {
  const t = aiDigits(text).toLowerCase();
  const f = aiForbidden(t); if (f) return { type: 'refuse', area: f };
  if (AI_RX.mkt.test(t)) return { type: 'task', agent: 'marketing', brief: aiBriefFrom(aiDigits(text)), video: /video|reel|ভিডিও|ভিডিও|রিল|वीडियो|रील/i.test(t) };
  const pm = AI_RX.pct.exec(t); const onw = AI_RX.onW.test(t), offw = AI_RX.offW.test(t);
  if (AI_RX.cash.test(t) && pm && !AI_RX.ask.test(t.replace(/\bkoro\b|করো/g, ''))) {
    const ops = Object.keys(AI_RX.ops).filter((k) => AI_RX.ops[k].test(t)); const neg = /[-−–]\s*$/.test(t.slice(0, pm.index)); // v23: "-5%" is not 5%
    return { type: 'cashback', pct: neg ? -Number(pm[1]) : Number(pm[1]), operators: ops };
  }
  if (AI_RX.cash.test(t) && offw && !pm && !AI_RX.offer.test(t)) return { type: 'cashback', pct: 0, operators: Object.keys(AI_RX.ops).filter((k) => AI_RX.ops[k].test(t)) };
  if (AI_RX.sched.test(t) && (onw || offw) && !AI_RX.offer.test(t)) return { type: 'schedule', on: onw && !offw };
  if (AI_RX.offer.test(t) && (onw || offw)) return { type: 'offer', on: onw && !offw, text: t };
  if (AI_RX.balance.test(t) && AI_RX.act.test(t) && !AI_RX.ask.test(t)) return { type: 'refuse', area: 'balance' };
  if (AI_RX.customer.test(t) && AI_RX.act.test(t) && !AI_RX.ask.test(t)) return { type: 'refuse', area: 'customers' };
  if (AI_RX.report.test(t)) return { type: 'task', agent: 'report' };
  if (AI_RX.support.test(t) && (AI_RX.act.test(t) || /draft|lekho|likho|লেখো|লিখে|लिखो/i.test(t))) return { type: 'task', agent: 'support' };
  if (AI_RX.pend.test(t) && AI_RX.remind.test(t)) return { type: 'task', agent: 'pending' };
  if (AI_RX.brief.test(t)) return { type: 'task', agent: 'ceo' };
  const q = AI_RX.pend.test(t) ? 'pending' : AI_RX.provider.test(t) || AI_RX.balance.test(t) ? 'provider' : AI_RX.comm.test(t) ? 'comm' : AI_RX.cash.test(t) ? 'cashback'
    : AI_RX.wallet.test(t) ? 'wallet' : AI_RX.customer.test(t) || AI_RX.newc.test(t) ? 'customers' : AI_RX.support.test(t) ? 'tickets' : AI_RX.income.test(t) || AI_RX.today.test(t) ? 'income' : '';
  return q ? { type: 'question', q } : { type: 'unknown' };
}
function aiAnswer(q, n, cb, L) {
  if (q === 'income') return aiFill(L.income, n.today.done, rsTxt(n.today.volume), rsTxt(n.today.commission), rsTxt(n.today.cashback), rsTxt(n.today.profit), rsTxt(n.last7.profit));
  if (q === 'pending') return n.pending ? aiFill(L.pending, n.pending, n.pending_old ? aiFill(L.pendOld, n.pending_old, n.pending_minutes, n.oldest_minutes) : '') : L.pendNone;
  if (q === 'provider') return n.provider.started ? aiFill(L.provider, rsTxt(n.provider.balance), n.provider.low || n.provider.negative ? L.provLow : '') : L.provNone;
  if (q === 'comm') return aiFill(L.comm, rsTxt(n.today.commission), rsTxt(n.last7.commission));
  if (q === 'cashback') return aiFill(L.cashback, rsTxt(n.today.cashback), rsTxt(n.last7.cashback), cb.operators.map((o) => o.name.split(' ')[0] + ' ' + o.rate).join(', ') || '0%');
  if (q === 'customers') return aiFill(L.customers, n.customers, n.new_customers_today, n.new_customers_7d);
  if (q === 'tickets') return aiFill(L.tickets, n.tickets_open);
  if (q === 'wallet') return aiFill(L.wallet, rsTxt(n.wallet_owed));
  return L.help;
}
const aiNames = (xs) => xs.map((x) => x.label).join(', ');
// Builds a proposal (the exact change + the existing endpoint calls that make it) or an answer why not. Never writes anything.
// v23 (security audit): the body of an offer/promo ON-OFF step, made from the row AS IT IS. Used when the card is made and AGAIN at
// Confirm, so a card confirmed later never writes back an older value/limit/date that the owner changed in between (only "active" changes).
const aiHappyBody = (r, want) => ({ id: r.id, kind: r.kind, title: r.title, service_key: r.service_key || '', extra_pct: r.extra_pct,
  days: String(r.days || '').split(',').filter((x) => x !== '').map(Number), start_time: r.start_time || '', end_time: r.end_time || '', start_date: r.start_date || '', end_date: r.end_date || '', active: want });
const aiPromoBody = (r, want) => ({ id: r.id, code: r.code, kind: r.kind, value: r.value, max_cashback: r.max_cashback ? r.max_cashback / 100 : '',
  min_amount: r.min_amount ? r.min_amount / 100 : '', valid_from: r.valid_from || '', valid_to: r.valid_to || '', usage_limit: r.usage_limit || 0, one_per_customer: !!r.one_per_customer,
  services: String(r.services || '').split(',').filter(Boolean), active: want });
const aiOfferBody = (r, want) => ({ id: r.id, title: r.title, subtitle: r.subtitle || '', color: r.color, service_key: r.service_key || '', active: want, sort: r.sort || 0 });
const AI_REFRESH = { '/happy': ['happy_hours', aiHappyBody], '/promos': ['promo_codes', aiPromoBody], '/offers': ['offers', aiOfferBody] };
async function aiBuildProposal(DB, s, it, L) {
  const P = L.prop;
  if (it.type === 'cashback') {
    const pct = Math.round(Number(it.pct) * 100) / 100;
    if (!Number.isFinite(pct) || pct < 0 || pct > AI_CASHBACK_MAX) return { text: aiFill(P.tooHigh, AI_CASHBACK_MAX) };
    const { results: ops } = await DB.prepare(`SELECT code, name, cust_comm, cust_type FROM operators WHERE category='mobile' AND enabled=1 ORDER BY sort, name`).all();
    const pick = ops.filter((o) => !it.operators || !it.operators.length || it.operators.includes(o.code));
    const change = pick.filter((o) => !(o.cust_type !== 'flat' && Number(o.cust_comm) === pct));
    if (!change.length) return { text: pick.length ? P.same : P.noOffers };
    return { text: aiFill(P.cashback, pct), proposal: { kind: 'cashback', title: '💸 Cashback', lines: change.map((o) => ({ label: o.name, from: rateTxt(o), to: pct + '%' })),
      steps: change.map((o) => ({ path: '/operators', body: { code: o.code, cust_comm: pct, cust_type: 'pct' } })) } };
  }
  if (it.type === 'schedule') {
    const want = !!it.on; if (on(s.ai_auto) === want) return { text: P.same };
    return { text: (want ? P.schedOn : P.schedOff) + (want && !s.ai_gemini_key ? P.noKeyNote : ''), proposal: { kind: 'schedule', title: '⏰ Daily CEO + Report', lines: [{ label: 'Daily CEO + Report', from: want ? 'OFF' : 'ON', to: want ? 'ON' : 'OFF' }],
      steps: [{ path: '/ai/settings', body: { auto: want } }] } };
  }
  if (it.type === 'offer') {
    const want = !!it.on; const t = String(it.text || it.name || '').toLowerCase();
    const { results: hh } = await DB.prepare(`SELECT * FROM happy_hours ORDER BY id`).all();
    const { results: pc } = await DB.prepare(`SELECT * FROM promo_codes ORDER BY id`).all();
    const { results: bo } = await DB.prepare(`SELECT * FROM offers ORDER BY sort, id`).all();
    const all = [
      ...hh.map((r) => ({ label: r.title + ' (+' + r.extra_pct + '%)', name: r.title, active: !!r.active, step: { path: '/happy', body: aiHappyBody(r, want) } })),
      ...pc.map((r) => ({ label: 'Promo ' + r.code, name: r.code, active: !!r.active, step: { path: '/promos', body: aiPromoBody(r, want) } })),
      ...bo.map((r) => ({ label: 'Banner: ' + r.title, name: r.title, active: !!r.active, step: { path: '/offers', body: aiOfferBody(r, want) } })),
    ];
    const named = all.filter((x) => x.name && x.name.length >= 3 && t.includes(String(x.name).toLowerCase()));
    let pick = (named.length ? named : all).filter((x) => x.active !== want);
    if (!named.length && want && pick.length > 1) return { text: aiFill(P.which, pick.map((x) => x.name).join(', ')) };
    if (!pick.length) return { text: all.length && (named.length ? named : all).length ? P.same : P.noOffers };
    pick = pick.slice(0, 12);
    return { text: want ? P.offerOn : P.offerOff, proposal: { kind: 'offer', title: want ? '🎁 Offers ON' : '🎁 Offers OFF', lines: pick.map((x) => ({ label: x.label, from: want ? 'OFF' : 'ON', to: want ? 'ON' : 'OFF' })), steps: pick.map((x) => x.step) } };
  }
  return null;
}
// Arjun's view of a chat row (proposal steps stay on the server)
function aiChatView(r) {
  let data = {}; try { data = r.data ? JSON.parse(r.data) : {}; } catch (_) { data = {}; }
  if (data.proposal) data = { ...data, proposal: { kind: data.proposal.kind, title: data.proposal.title, lines: data.proposal.lines } };
  let status = r.status || '';
  if (status === 'pending' && Date.parse(r.created_at) < Date.now() - AI_PROPOSAL_MIN * 60e3) status = 'expired';
  return { id: r.id, role: r.role, text: r.text, lang: r.lang, kind: r.kind, data, status, created_at: r.created_at };
}
async function aiChatList(DB) { const { results } = await DB.prepare(`SELECT * FROM ai_chat ORDER BY id DESC LIMIT ?`).bind(AI_CHAT_KEEP).all(); return results.reverse().map(aiChatView); }
function aiChatInsert(DB, role, text, lang, kind, data, status) {
  return DB.prepare(`INSERT INTO ai_chat (role, text, lang, kind, data, status, created_at) VALUES (?,?,?,?,?,?,?)`).bind(role, String(text).slice(0, 2000), lang, kind, data ? JSON.stringify(data) : null, status || '', nowIso());
}
const aiChatTrim = (DB) => DB.prepare(`DELETE FROM ai_chat WHERE id NOT IN (SELECT id FROM ai_chat ORDER BY id DESC LIMIT ${AI_CHAT_KEEP})`);
// One chat turn. Writes only ai_chat rows (+ the AI call counter, an audit row, and an agent's own ai_runs row when a task runs).
async function aiChat(DB, ctx, s, actor, rawText, langIn) {
  const lang = ['en', 'bn', 'hi'].includes(langIn) ? langIn : aiDefLang(s); const L = AIC[lang]; const text = String(rawText || '').trim().slice(0, AI_CHAT_MAX);
  if (!text) bad('Type or say something');
  let it = aiChatIntent(text);
  // a message about a password or a key is never stored as typed
  const stored = it.type === 'refuse' && ['password', 'keys'].includes(it.area) ? '🔒 (hidden)' : aiScrub(text);
  const ownerRow = aiChatInsert(DB, 'owner', stored, lang, 'msg', null, '');
  let reply = '', kind = 'answer', data = {}, status = '', g = { ok: false, kind: 'nokey' };
  const n = await aiShopNumbers(DB, s); const cb = await aiCashbackInfo(DB);
  // Free-form questions go to Gemini (if a key is saved); it may suggest one of the allowed actions, which is then checked here.
  if ((it.type === 'question' || it.type === 'unknown') && s.ai_gemini_key) {
    const { results: hist } = await DB.prepare(`SELECT role, text FROM ai_chat ORDER BY id DESC LIMIT ?`).bind(AI_CHAT_HISTORY * 2).all();
    const history = hist.reverse().map((h) => ({ from: h.role === 'owner' ? 'owner' : 'arjun', text: aiScrub(h.text).slice(0, 300) }));
    const offers = (await activeOffers(DB)).map((o) => `${o.title} (+${o.extra_pct}%)`).slice(0, 6);
    g = await geminiCall(DB, s, `You are Arjun, the AI CEO of "B Pay", a small mobile recharge and bill payment shop in West Bengal, India, talking with the owner. Reply in ${AI_LANG_NAME[lang]}, short (max 4 sentences), friendly, using the numbers exactly.
Shop numbers now (rupees): ${JSON.stringify(aiNumbersForPrompt(n))}
Mobile cashback setting per operator: ${JSON.stringify(cb.operators.map((o) => ({ operator: o.code, cashback: o.rate })))}; live extra offers: ${JSON.stringify(offers)}
Your team: Mitali (end-of-day report), Sourav (pending requests), Priya (support reply drafts), Rana (Facebook/Instagram post, image, video).
You may answer, give a task to the team, or suggest ONLY these changes (the owner must tap Confirm): mobile cashback % (0-${AI_CASHBACK_MAX}), an offer/promo on or off, the daily AI schedule on or off.
You must NEVER do or promise: marking requests Done/Reject, refunds, wallets, balances, UTRs, customers, staff, passwords, keys, BharatPe. If asked, say politely the owner must do it himself in the app.
Recent chat: ${JSON.stringify(history.slice(0, -1))}
Owner says: ${JSON.stringify(aiScrub(text))}
Answer ONLY as JSON: {"reply":"...","action":null} or with "action" one of {"type":"task","agent":"report|pending|support|marketing|ceo","brief":"..."}, {"type":"cashback","pct":5,"operator":"all|JIO|AIRTEL|VI|BSNL"}, {"type":"offer","name":"...","on":true}, {"type":"schedule","on":true}. No markdown.`, { wantJson: true });
    const j = g.ok ? aiParseJson(g.text) : null;
    if (j && aiStr(j.reply)) {
      reply = aiStr(j.reply, 900); const a = j.action && typeof j.action === 'object' ? j.action : null;
      if (a && a.type === 'task' && ['report', 'pending', 'support', 'marketing', 'ceo'].includes(a.agent)) it = { type: 'task', agent: a.agent, brief: aiStr(a.brief, 200), viaAi: true };
      else if (a && a.type === 'cashback') it = { type: 'cashback', pct: Number(a.pct), operators: Object.keys(AI_RX.ops).includes(String(a.operator).toUpperCase()) ? [String(a.operator).toUpperCase()] : [], viaAi: true };
      else if (a && a.type === 'offer') it = { type: 'offer', on: a.on === true, text: String(a.name || '').toLowerCase(), viaAi: true };
      else if (a && a.type === 'schedule') it = { type: 'schedule', on: a.on === true, viaAi: true };
    } else if (g.ok) g = { ok: false, kind: 'error', why: 'bad answer' };
  }
  if (it.type === 'refuse') { reply = L.refuse[it.area] || L.refuse.requests; kind = 'refuse'; data = { area: it.area }; }
  else if (it.type === 'task') {
    const r = await aiRunAgent(DB, ctx, s, actor + ' · via AI chat', it.agent, { lang, brief: it.brief || '' });
    const o = (r.run && r.run.output) || {}; kind = 'task'; data = { agent: it.agent, gemini: r.gemini, video: !!it.video };
    const T = L.task;
    const body = it.agent === 'report' ? T.report + '\n' + (o.text || '') : it.agent === 'pending' ? T.pending + '\n' + (o.reminder || '') : it.agent === 'support' ? (o.drafts && o.drafts.length ? aiFill(T.support, o.drafts.length) : T.support0)
      : it.agent === 'marketing' ? aiFill(T.marketing, it.video ? L.vidNote : '') + '\n\n' + (o.caption || '') : T.ceo + '\n' + (o.summary || '') + (o.actions && o.actions.length ? '\n• ' + o.actions.join('\n• ') : '');
    reply = body; if (it.agent === 'marketing') data.brief = o.brief || it.brief || '';
    data.go = { report: '#/ai', pending: '#/pending', support: '#/aisupport', marketing: '#/aimkt', ceo: '#/ai' }[it.agent];
  } else if (['cashback', 'offer', 'schedule'].includes(it.type)) {
    const p = await aiBuildProposal(DB, s, it, L);
    const said = it.viaAi && reply ? reply + '\n\n' : ''; // Gemini's own words (if it suggested this), then the exact change
    if (p && p.proposal) { reply = said + p.text; kind = 'proposal'; data = { proposal: p.proposal }; status = 'pending'; }
    else { reply = said + ((p && p.text) || L.help); kind = 'answer'; }
  } else if (!reply) { reply = aiAnswer(it.q || '', n, cb, L); kind = it.type === 'question' ? 'answer' : 'help'; data = { q: it.q || '' }; }
  data.ai = g.ok;
  if (!g.ok && g.kind !== 'nokey' && (it.type === 'question' || it.type === 'unknown')) data.note = g.kind;
  await DB.batch([ownerRow, aiChatInsert(DB, 'arjun', reply, lang, kind, data, status), aiChatTrim(DB),
    auditStmt(DB, ctx, actor, 'ai.chat', null, null, { kind, gemini: g.ok ? 'used' : g.kind, ...(kind === 'proposal' ? { proposal: data.proposal.kind } : {}), ...(kind === 'refuse' ? { refused: data.area } : {}) })]);
  return aiChatList(DB);
}
// Confirm: the owner's own action. Runs each step through the EXISTING owner-only endpoint (same checks, same audit rows).
async function aiConfirm(req, env, url, ctx, admin, s, actor, id) {
  const DB = env.DB;
  const row = await DB.prepare(`SELECT * FROM ai_chat WHERE id=? AND role='arjun' AND kind='proposal'`).bind(id).first(); if (!row) bad('Proposal not found', 404);
  const v = aiChatView(row); const L = AIC[aiLang(row.lang)];
  if (v.status === 'expired') { await DB.prepare(`UPDATE ai_chat SET status='expired' WHERE id=?`).bind(id).run(); bad(L.expired, 409); }
  if (row.status !== 'pending') bad('This proposal is already ' + (row.status || 'closed'), 409);
  const claim = await DB.prepare(`UPDATE ai_chat SET status='working' WHERE id=? AND status='pending'`).bind(id).run();
  if (claim.meta && claim.meta.changes === 0) bad('This proposal is already being confirmed', 409);
  const P = JSON.parse(row.data || '{}').proposal || {}; const steps = Array.isArray(P.steps) ? P.steps : [];
  const ALLOWED = { '/operators': ['code', 'cust_comm', 'cust_type'], '/happy': null, '/promos': null, '/offers': null, '/ai/settings': ['auto'] };
  const via = { ...admin, via_ai: true }; let okN = 0; let err = '';
  for (const st of steps) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED, st.path)) { err = 'not allowed'; break; }
    const keys = ALLOWED[st.path]; if (keys && Object.keys(st.body || {}).some((k) => !keys.includes(k))) { err = 'not allowed'; break; }
    let stepBody = st.body || {};
    // v23: offers/promos — only an EXISTING row, re-read now; the card may change nothing but its ON/OFF switch
    if (AI_REFRESH[st.path]) {
      const [tbl, mkBody] = AI_REFRESH[st.path]; const rid = V.int(Number(stepBody.id), 1, 1e9);
      const cur = rid ? await DB.prepare(`SELECT * FROM ${tbl} WHERE id=?`).bind(rid).first() : null;
      if (!cur) { err = 'This offer was changed or deleted. Ask Arjun again.'; break; }
      stepBody = mkBody(cur, stepBody.active === true);
    }
    // v23: cashback — an existing mobile operator, a plain % within Arjun's limit (checked again here, not only when the card was made)
    if (st.path === '/operators') {
      const pct = Number(stepBody.cust_comm); const op = await DB.prepare(`SELECT code FROM operators WHERE code=? AND category='mobile'`).bind(String(stepBody.code || '')).first();
      if (!op || stepBody.cust_type !== 'pct' || !Number.isFinite(pct) || pct < 0 || pct > AI_CASHBACK_MAX) { err = 'not allowed'; break; }
    }
    if (st.path === '/ai/settings' && typeof stepBody.auto !== 'boolean') { err = 'not allowed'; break; }
    const body = JSON.stringify(stepBody);
    const sub = new Request(url.origin + '/admin/api' + st.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    let res; try { res = await adminApi(sub, env, new URL(sub.url), ctx, via, s); } catch (e) { res = e instanceof HttpError ? fail(e.message, e.status) : fail('Server error', 500); }
    if (res.status !== 200) { let m = ''; try { m = (await res.json()).error || ''; } catch (_) {} err = m || 'HTTP ' + res.status; break; }
    okN++;
  }
  const done = !err; const summary = (P.lines || []).map((l) => `${l.label}: ${l.to}`).join(', ');
  await DB.batch([DB.prepare(`UPDATE ai_chat SET status=? WHERE id=?`).bind(done ? 'confirmed' : (okN ? 'partly' : 'failed'), id),
    aiChatInsert(DB, 'arjun', done ? aiFill(L.done, summary) : aiFill(L.failed, err), row.lang, 'result', { of: id, ok: done, applied: okN }, ''), aiChatTrim(DB),
    auditStmt(DB, ctx, actor, 'ai.confirm', `ai_chat #${id}`, null, { kind: P.kind, steps: steps.length, applied: okN, ok: done })]);
  return { ok: done, applied: okN, error: err };
}
// AI voice: Gemini text-to-speech, server-side with the saved key. Answers WAV bytes (24 kHz mono) or { kind }.
function aiWav(pcm, rate) {
  const h = new ArrayBuffer(44); const d = new DataView(h); const w = (o, s) => { for (let i = 0; i < 4; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + pcm.length, true); w(8, 'WAVE'); w(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h), 0); out.set(pcm, 44); return out;
}
async function aiTts(DB, s, text, voice) {
  const key = s.ai_gemini_key; if (!key) return { ok: false, kind: 'nokey' };
  if (!aiTeamOn(s)) return { ok: false, kind: 'off' };
  if (!(await rateHit(DB, aiDayKey(), aiCap(s), 2 * 86400e3))) return { ok: false, kind: 'cap' };
  let last = { ok: false, kind: 'error' };
  for (const model of AI_TTS_MODELS) {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), AI_TIMEOUT_MS); let res, body = null;
    try {
      res = await aiFetch(AI_URL + model + ':generateContent', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }) });
      try { body = await res.json(); } catch (_) { body = null; }
    } catch (e) { clearTimeout(timer); last = { ok: false, kind: 'error' }; continue; }
    clearTimeout(timer);
    if (res.ok) {
      const parts = (body && body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts) || [];
      const p = parts.find((x) => x.inlineData && x.inlineData.data); if (!p) { last = { ok: false, kind: 'error' }; continue; }
      const mime = String(p.inlineData.mimeType || '').toLowerCase(); const bytes = Uint8Array.from(atob(p.inlineData.data), (c) => c.charCodeAt(0));
      if (mime.includes('wav') || (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)) return { ok: true, wav: bytes, model };
      const rate = Number((/rate=(\d+)/.exec(mime) || [])[1]) || 24000; return { ok: true, wav: aiWav(bytes, rate), model };
    }
    const err = (body && body.error) || {}; const msg = String(err.message || '') + ' ' + String(err.status || '');
    if (res.status === 429 || /RESOURCE_EXHAUSTED/.test(msg)) { last = { ok: false, kind: 'quota' }; continue; } // the other TTS model has its own free limit
    if (/API_KEY_INVALID|API key not valid|API key expired/i.test(msg) || res.status === 401) return { ok: false, kind: 'invalid' };
    if (res.status === 404) { last = { ok: false, kind: 'billing' }; continue; }
    if (/billing|paid|FAILED_PRECONDITION|location is not supported/i.test(msg) || res.status === 403) { last = { ok: false, kind: 'billing' }; continue; }
    last = { ok: false, kind: 'error' };
  }
  return last;
}
const AI_VOICE_WORDS = { nokey: 'Save the Gemini key in AI → Settings first, or use Record my voice.', off: 'AI Team is off. Turn it on, or use Record my voice.', cap: 'Daily AI limit reached. Use Record my voice.',
  quota: 'Free AI voice limit reached for today. Try later, or use Record my voice.', invalid: 'Gemini key is invalid. Use Record my voice.', billing: 'AI voice needs a paid plan, use Record my voice.', error: 'AI voice did not answer. Try again, or use Record my voice.' };
const AI_FAIL_WORDS = { nokey: 'No Gemini key saved. Built-in text used.', cap: 'Daily AI limit reached (set in Settings). Built-in text used.', invalid: 'Gemini key is invalid. Built-in text used.',
  off: 'AI Team is off. Built-in text used.', quota: 'Free limit reached, try later. Built-in text used.', billing: 'Gemini is not available on the free plan for this request. Built-in text used.', blocked: 'Gemini refused this text. Built-in text used.', error: 'Gemini did not answer. Built-in text used.' };

async function aiApi(req, env, url, ctx, admin, settings, actor) {
  const DB = env.DB; const path = url.pathname.slice('/admin/api'.length); const m = req.method; const s = settings;
  if (admin.role !== 'owner') return fail('Not allowed for your role', 403);
  if (path === '/ai/settings' && m === 'GET') return json({ ok: true, ai: aiView(s, await aiUsedToday(DB)) });
  if (path === '/ai/settings' && m === 'POST') {
    if (!(await rateHit(DB, 'ai:save', 30, 3600e3))) bad('Too many changes. Please wait a while.', 429);
    const b = await readBody(req); const kv = {}; const after = {};
    if (b.remove_key === true) { if (s.ai_gemini_key) { kv.ai_gemini_key = ''; kv.ai_last_test = ''; after.key = 'removed'; } }
    else if (b.key !== undefined && String(b.key ?? '').trim() !== '') {
      const v = String(b.key).trim();
      if (v.length < 20 || v.length > 200 || !/^[A-Za-z0-9_.\-]+$/.test(v)) bad('This does not look like a Gemini API key. Copy it again from aistudio.google.com.');
      if (v !== s.ai_gemini_key) { kv.ai_gemini_key = v; kv.ai_last_test = ''; after.key = 'replaced'; }
    }
    if (b.model !== undefined) { if (!AI_MODELS.includes(b.model)) bad('Choose a model from the list'); if (b.model !== aiModel(s)) { kv.ai_model = b.model; after.model = b.model; } }
    if (b.cap !== undefined) { const n = Math.floor(Number(b.cap)); if (!(n >= 1 && n <= 1000)) bad('Daily limit must be 1 to 1000'); if (n !== aiCap(s)) { kv.ai_cap = String(n); after.cap = n; } }
    if (b.pending_min !== undefined) { const n = Math.floor(Number(b.pending_min)); if (!(n >= 1 && n <= 1440)) bad('Minutes must be 1 to 1440'); if (n !== aiPendingMin(s)) { kv.ai_pending_min = String(n); after.pending_min = n; } }
    if (b.auto !== undefined) { const en = b.auto === true || b.auto === '1'; if (en !== on(s.ai_auto)) { kv.ai_auto = en ? '1' : '0'; after.auto = en; } }
    if (b.ai_lang !== undefined) { if (!['bn', 'en', 'hi'].includes(b.ai_lang)) bad('Choose Bangla, English or Hindi'); if (b.ai_lang !== aiDefLang(s)) { kv.ai_lang = b.ai_lang; after.ai_lang = b.ai_lang; } }
    if (b.team_on !== undefined) { const en = b.team_on === true || b.team_on === '1'; if (en !== aiTeamOn(s)) { kv.ai_team_on = en ? '1' : '0'; after.team_on = en; } } // v21 master switch
    if (Object.keys(kv).length) await DB.batch([...Object.entries(kv).map(([k, v]) => aiSetStmt(DB, k, v)), auditStmt(DB, ctx, actor, 'ai.settings', null, null, after)]);
    return json({ ok: true, changed: Object.keys(after), ai: aiView({ ...s, ...kv }, await aiUsedToday(DB)) });
  }
  if (path === '/ai/test' && m === 'POST') {
    if (!s.ai_gemini_key) bad('Save the Gemini API key first');
    if (!(await rateHit(DB, 'ai:test', 10, 3600e3))) bad('Too many tests. Please wait a while.', 429);
    const g = await geminiCall(DB, s, 'Reply with the single word OK.');
    const result = g.ok ? 'ok' : g.kind;
    const last = { at: nowIso(), result };
    await DB.batch([aiSetStmt(DB, 'ai_last_test', JSON.stringify(last)), auditStmt(DB, ctx, actor, 'ai.test', null, null, { result })]);
    return json({ ok: true, result, model: g.ok ? g.model : aiModel(s), ai: aiView({ ...s, ai_last_test: JSON.stringify(last) }, await aiUsedToday(DB)) });
  }
  if (path === '/ai/meta' && m === 'POST') {
    if (!(await rateHit(DB, 'ai:meta', 30, 3600e3))) bad('Too many changes. Please wait a while.', 429);
    const b = await readBody(req); const kv = {}; const after = {};
    if (b.remove === true) { for (const k of ['meta_page_id', 'meta_fb_token', 'meta_ig_id']) if (s[k]) kv[k] = ''; kv.meta_enabled = '0'; after.removed = true; }
    else {
      for (const [f, k, re, msg] of [['page_id', 'meta_page_id', /^\d{5,25}$/, 'Facebook Page ID is a number'], ['ig_id', 'meta_ig_id', /^\d{5,25}$/, 'Instagram business ID is a number']]) {
        if (b[f] !== undefined && String(b[f] ?? '').trim() !== '') { const v = String(b[f]).trim(); if (!re.test(v)) bad(msg); if (v !== s[k]) { kv[k] = v; after[f] = 'replaced'; } }
      }
      if (b.token !== undefined && String(b.token ?? '').trim() !== '') {
        const v = String(b.token).trim(); if (v.length < 20 || v.length > 1000 || !/^[A-Za-z0-9_.\-|]+$/.test(v)) bad('This does not look like a Page access token');
        if (v !== s.meta_fb_token) { kv.meta_fb_token = v; after.token = 'replaced'; }
      }
      if (b.enabled !== undefined) {
        const en = b.enabled === true || b.enabled === '1'; const nx = { ...s, ...kv };
        if (en && (!nx.meta_page_id || !nx.meta_fb_token)) bad('Save the Facebook Page ID and the Page access token first');
        if (en !== on(s.meta_enabled)) { kv.meta_enabled = en ? '1' : '0'; after.enabled = en; }
      }
    }
    if (Object.keys(kv).length) await DB.batch([...Object.entries(kv).map(([k, v]) => aiSetStmt(DB, k, v)), auditStmt(DB, ctx, actor, 'ai.meta.save', null, null, after)]);
    return json({ ok: true, changed: Object.keys(after), ai: aiView({ ...s, ...kv }, await aiUsedToday(DB)) });
  }
  if (path === '/ai/team' && m === 'GET') {
    const agents = {}; for (const a of AI_AGENTS) agents[a] = await aiLatest(DB, a);
    const ao = await activeOffers(DB); const { results: o1 } = await DB.prepare(`SELECT title, subtitle FROM offers WHERE active=1 ORDER BY sort, id DESC LIMIT 6`).all();
    const offers = [...ao.map((o) => `${o.title} (+${o.extra_pct}% cashback)`), ...o1.map((o) => [o.title, o.subtitle].filter(Boolean).join(' - '))].slice(0, 8);
    return json({ ok: true, ai: aiView(s, await aiUsedToday(DB)), agents, offers, shop: { name: s.shop_name || s.app_name || 'B Pay', phone: s.support_whatsapp || s.support_phone || '' }, media_store: !!env.BACKUPS, cashback: await aiCashbackInfo(DB) });
  }
  if (path === '/ai/run' && m === 'POST') {
    const b = await readBody(req); const agent = String(b.agent || '');
    if (!AI_AGENTS.includes(agent)) bad('Unknown agent');
    if (!aiTeamOn(s)) bad('AI Team is off. Turn it on first.', 409); // v21 master switch: no agent runs while OFF
    if (!(await rateHit(DB, 'ai:run', 120, 3600e3))) bad('Too many runs. Please wait a while.', 429);
    const r = await aiRunAgent(DB, ctx, s, actor, agent, { lang: b.lang, brief: b.brief, amount: b.amount, operator: b.operator });
    return json({ ok: true, run: r.run, gemini: r.gemini, note: r.gemini === 'ok' ? '' : AI_FAIL_WORDS[r.gemini] || '', ai: aiView(s, await aiUsedToday(DB)) });
  }
  // ----- v21 Talk to Arjun
  if (path === '/ai/chat' && m === 'GET') return json({ ok: true, chat: await aiChatList(DB), team_on: aiTeamOn(s), key_saved: !!s.ai_gemini_key });
  if (path === '/ai/chat' && m === 'POST') {
    const b = await readBody(req);
    if (!aiTeamOn(s)) return json({ ok: true, off: true, chat: await aiChatList(DB), team_on: false });
    if (!(await rateHit(DB, 'ai:chat', 120, 3600e3))) bad('Too many messages. Please wait a while.', 429);
    const chat = await aiChat(DB, ctx, s, actor, b.text, b.lang);
    return json({ ok: true, chat, team_on: true, ai: aiView(s, await aiUsedToday(DB)) });
  }
  if (path === '/ai/chat/clear' && m === 'POST') {
    await DB.batch([DB.prepare(`DELETE FROM ai_chat`), auditStmt(DB, ctx, actor, 'ai.chat.clear', null, null, null)]);
    return json({ ok: true, chat: [] });
  }
  if ((path === '/ai/confirm' || path === '/ai/cancel') && m === 'POST') {
    const b = await readBody(req); const id = V.int(Number(b.id || 0), 1, 1e12); if (!id) bad('Proposal not found', 404);
    if (path === '/ai/cancel') {
      const row = await DB.prepare(`SELECT * FROM ai_chat WHERE id=? AND role='arjun' AND kind='proposal'`).bind(id).first(); if (!row) bad('Proposal not found', 404);
      if (row.status === 'pending') await DB.batch([DB.prepare(`UPDATE ai_chat SET status='cancelled' WHERE id=? AND status='pending'`).bind(id),
        aiChatInsert(DB, 'arjun', AIC[aiLang(row.lang)].cancelled, row.lang, 'result', { of: id, ok: false, cancelled: true }, ''), aiChatTrim(DB), auditStmt(DB, ctx, actor, 'ai.cancel', `ai_chat #${id}`, null, null)]);
      return json({ ok: true, chat: await aiChatList(DB) });
    }
    if (!(await rateHit(DB, 'ai:confirm', 60, 3600e3))) bad('Too many changes. Please wait a while.', 429);
    const r = await aiConfirm(req, env, url, ctx, admin, s, actor, id);
    return json({ ok: true, done: r.ok, applied: r.applied, error: r.error, chat: await aiChatList(DB) });
  }
  if (path === '/ai/voice' && m === 'POST') {
    const b = await readBody(req); const text = aiScrub(String(b.text || '').trim()).slice(0, 220); if (text.length < 2) bad('Write what the voice should say');
    const voice = AI_TTS_VOICES.includes(b.voice) ? b.voice : AI_TTS_VOICES[0];
    if (!(await rateHit(DB, 'ai:voice', 30, 3600e3))) bad('Too many tries. Please wait a while.', 429);
    const r = await aiTts(DB, s, text, voice);
    await audit(DB, ctx, actor, 'ai.voice', null, null, { result: r.ok ? 'ok' : r.kind, model: r.ok ? r.model : null, chars: text.length });
    if (!r.ok) return json({ ok: false, kind: r.kind, error: AI_VOICE_WORDS[r.kind] || AI_VOICE_WORDS.error }, 200);
    return new Response(r.wav, { status: 200, headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store', 'x-ai-model': r.model } });
  }
  if (path === '/ai/media' && m === 'POST') {
    if (!env.BACKUPS) bad('File storage is not connected', 503);
    const mime = String(req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(); const ext = AI_MEDIA_TYPES[mime];
    if (!ext) bad('Only JPEG, PNG, MP4 or WebM', 415);
    if (Number(req.headers.get('content-length') || 0) > AI_MEDIA_MAX) bad('File too large', 413);
    if (!(await rateHit(DB, 'ai:media', 60, 3600e3))) bad('Too many uploads. Please wait a while.', 429);
    const buf = await req.arrayBuffer(); if (!buf.byteLength || buf.byteLength > AI_MEDIA_MAX) bad('File too large or empty', 413);
    const k = randHex(16) + '.' + ext;
    await env.BACKUPS.put('aimedia/' + k, buf, { httpMetadata: { contentType: mime } });
    await DB.batch([DB.prepare(`INSERT INTO ai_media (k, mime, size, created_at) VALUES (?,?,?,?)`).bind(k, mime, buf.byteLength, nowIso()), auditStmt(DB, ctx, actor, 'ai.media.upload', null, null, { mime, size: buf.byteLength })]);
    // old generated files go after AI_MEDIA_DAYS
    const { results: old } = await DB.prepare(`SELECT k FROM ai_media WHERE created_at<? LIMIT 20`).bind(new Date(Date.now() - AI_MEDIA_DAYS * 86400e3).toISOString()).all();
    for (const o of old) { try { await env.BACKUPS.delete('aimedia/' + o.k); await DB.prepare(`DELETE FROM ai_media WHERE k=?`).bind(o.k).run(); } catch (_) {} }
    return json({ ok: true, key: k, url: ctx.origin + '/m/' + k });
  }
  const sm = /^\/ai\/social\/(fb|ig|ig-publish)$/.exec(path);
  if (sm && m === 'POST') {
    if (!on(s.meta_enabled) || !s.meta_fb_token) bad('Facebook / Instagram posting is OFF. Turn it on in Settings → AI brain.');
    if (!(await rateHit(DB, 'ai:post', 30, 3600e3))) bad('Too many posts. Please wait a while.', 429);
    const b = await readBody(req); const token = s.meta_fb_token;
    if (sm[1] === 'ig-publish') {
      if (!s.meta_ig_id) bad('Save the Instagram business ID first');
      const cid = String(b.container || ''); if (!/^\d{5,30}$/.test(cid)) bad('Bad container');
      const st = await graphGet(cid, { fields: 'status_code', access_token: token });
      const code = st.ok ? st.body.status_code : 'ERROR';
      if (code === 'IN_PROGRESS') return json({ ok: true, pending: true, container: cid });
      if (code !== 'FINISHED') { await audit(DB, ctx, actor, 'ai.post.ig', null, null, { result: 'failed', status: String(code).slice(0, 40) }); bad('Instagram could not process this video (' + String(code).slice(0, 40) + ')', 502); }
      const p = await graphPost(s.meta_ig_id + '/media_publish', { creation_id: cid, access_token: token });
      if (!p.ok) { if (p.error === 'not_ready') return json({ ok: true, pending: true, container: cid }); await audit(DB, ctx, actor, 'ai.post.ig', null, null, { result: 'failed', code: p.code }); bad(p.error, 502); }
      await audit(DB, ctx, actor, 'ai.post.ig', null, null, { result: 'posted', id: String(p.body.id || '') });
      return json({ ok: true, posted: true, id: p.body.id || '' });
    }
    const k = String(b.media_key || ''); if (!/^[0-9a-f]{32}\.(jpg|png|mp4|webm)$/.test(k)) bad('Upload the image or video first');
    const media = await DB.prepare(`SELECT k, mime FROM ai_media WHERE k=?`).bind(k).first(); if (!media) bad('File not found. Make it again.', 404);
    const caption = aiStr(b.caption, 2200); const mediaUrl = ctx.origin + '/m/' + k; const isVideo = media.mime.startsWith('video/');
    if (sm[1] === 'fb') {
      if (!s.meta_page_id) bad('Save the Facebook Page ID first');
      const p = isVideo ? await graphPost(s.meta_page_id + '/videos', { file_url: mediaUrl, description: caption, access_token: token })
        : await graphPost(s.meta_page_id + '/photos', { url: mediaUrl, caption, access_token: token });
      if (!p.ok) { await audit(DB, ctx, actor, 'ai.post.fb', null, null, { result: 'failed', code: p.code }); bad(p.error === 'not_ready' ? 'Facebook is still processing. Try again in a minute.' : p.error, 502); }
      await audit(DB, ctx, actor, 'ai.post.fb', null, null, { result: 'posted', kind: isVideo ? 'video' : 'photo', id: String(p.body.post_id || p.body.id || '') });
      return json({ ok: true, posted: true, id: p.body.post_id || p.body.id || '' });
    }
    // Instagram (content publishing API): needs a JPEG for a photo, an MP4 for a Reel, at a public URL (/m/<random key>)
    if (!s.meta_ig_id) bad('Save the Instagram business ID first');
    if (!isVideo && media.mime !== 'image/jpeg') bad('Instagram needs a JPEG image');
    if (isVideo && media.mime !== 'video/mp4') bad('Instagram needs an MP4 video. This phone made WebM: share it manually.');
    const c = await graphPost(s.meta_ig_id + '/media', isVideo ? { media_type: 'REELS', video_url: mediaUrl, caption, access_token: token } : { image_url: mediaUrl, caption, access_token: token });
    if (!c.ok) { await audit(DB, ctx, actor, 'ai.post.ig', null, null, { result: 'failed', code: c.code }); bad(c.error, 502); }
    const cid = String(c.body.id || '');
    if (isVideo) return json({ ok: true, pending: true, container: cid });
    const p = await graphPost(s.meta_ig_id + '/media_publish', { creation_id: cid, access_token: token });
    if (!p.ok) { if (p.error === 'not_ready') return json({ ok: true, pending: true, container: cid }); await audit(DB, ctx, actor, 'ai.post.ig', null, null, { result: 'failed', code: p.code }); bad(p.error, 502); }
    await audit(DB, ctx, actor, 'ai.post.ig', null, null, { result: 'posted', id: String(p.body.id || '') });
    return json({ ok: true, posted: true, id: p.body.id || '' });
  }
  return fail('Not found', 404);
}
// Public generated media for Facebook / Instagram to fetch: /m/<32 random hex>.<ext>. Unguessable key, nothing else is served.
async function aiPublicMedia(req, env, path) {
  const mm = /^\/m\/([0-9a-f]{32}\.(?:jpg|png|mp4|webm))$/.exec(path);
  if (!mm || !env.BACKUPS) return withHeaders(notFound(), CSP_API);
  const obj = await env.BACKUPS.get('aimedia/' + mm[1]);
  if (!obj) return withHeaders(notFound(), CSP_API);
  const ext = mm[1].split('.').pop(); const type = { jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', webm: 'video/webm' }[ext];
  const res = new Response(req.method === 'HEAD' ? null : obj.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=86400', 'x-robots-tag': 'noindex', 'content-length': String(obj.size) } });
  return withHeaders(res, CSP_API);
}

// ---------------------------------------------------------------- admin API (/admin/api/*) — only with a valid admin session
const istDate = (d = new Date()) => new Date(d.getTime() + 330 * 60e3).toISOString().slice(0, 10);
const IST_DAY = `date(done_at, '+330 minutes')`;
const REQ_ADMIN = `r.id,r.ref,r.customer_id,c.name customer_name,c.mobile customer_mobile,r.service_key,r.service_name,r.category,r.operator_code,r.operator_name,r.circle,r.account,r.plan_desc,
  r.amount,r.wallet_used,r.pay_amount,r.utr,r.exp_earned,r.exp_cashback,r.earned,r.cashback,r.status,r.reason,r.op_ref,r.admin_note,r.done_by,r.done_at,r.created_at,r.updated_at,
  r.base_cashback,r.offer_cashback,r.offer_title,r.promo_code,r.promo_cashback`;
const REJECT_REASONS = ['Payment not received / UTR not found', 'Wrong number or operator', 'Amount paid does not match', 'Operator server down, please try later', 'Duplicate request'];

function backupReminder(s) {
  const last = s.last_full_backup_at ? Date.parse(s.last_full_backup_at) : 0;
  const days = last ? Math.floor((Date.now() - last) / 86400e3) : null;
  return { last_full_backup_at: s.last_full_backup_at || '', days_since: days, due: !last || Date.now() - last > 7 * 86400e3 };
}

// ---------------------------------------------------------------- v4 helpers: provider balance, WhatsApp templates, close-day report
// Provider balance = Bagbul's own recharge (Lapu / wholesale) balance. It is his ledger only: it may go negative (shown as a
// warning) and it never blocks a Done. Tracking starts with his first "set balance" or "top up" entry.
async function providerInfo(DB, s) {
  const last = await DB.prepare(`SELECT balance_after FROM provider_ledger ORDER BY id DESC LIMIT 1`).first();
  const started = !!last; const balance = last ? Number(last.balance_after) : 0;
  const limit = toPaise(s.provider_low_limit) || 0;
  return { started, balance, low_limit: limit, low: started && limit > 0 && balance < limit, negative: started && balance < 0,
    auto_deduct: on(s.provider_auto_deduct), minus_commission: on(s.provider_minus_commission) };
}
const PLACEHOLDERS = ['name', 'service', 'amount', 'number', 'utr', 'reason', 'ref', 'shop', 'cashback'];
function fillTemplate(tpl, r, s) {
  const vals = {
    name: r.customer_name || 'Customer', service: [r.operator_name, r.service_name].filter(Boolean).join(' '), amount: fmtR(r.amount), number: r.account || '',
    utr: r.utr || '-', reason: r.reason || '', ref: r.ref || '', shop: s.shop_name || s.app_name || '', cashback: fmtR(r.cashback || r.exp_cashback || 0),
  };
  return String(tpl || '').replace(/\{(\w+)\}/g, (all, k) => (PLACEHOLDERS.includes(k) ? vals[k] : all));
}
// wa.me link: 91 + the customer's 10-digit mobile when known, and the URL-encoded text.
function waLink(mobile, text) { const to = V.mobile(mobile); return { to: to ? '91' + to : '', url: `https://wa.me/${to ? '91' + to : ''}?text=${encodeURIComponent(text)}` }; }
const TPL_FOR = { done: 'tpl_done', rejected: 'tpl_rejected', custom: 'tpl_custom' };

async function closeDayReport(DB, date, s) {
  const d = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) vol, COALESCE(SUM(earned),0) earned, COALESCE(SUM(cashback),0) cb, COALESCE(SUM(wallet_used),0) wal, COALESCE(SUM(pay_amount),0) upi FROM requests WHERE status='success' AND ${IST_DAY}=?`).bind(date).first();
  const rj = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) vol FROM requests WHERE status='rejected' AND date(updated_at,'+330 minutes')=?`).bind(date).first();
  const pend = await DB.prepare(`SELECT COUNT(*) n FROM requests WHERE status='pending' AND date(created_at,'+330 minutes')=?`).bind(date).first('n');
  const c = await DB.prepare(`SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) inc, COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) exp FROM cashbook WHERE entry_date=?`).bind(date).first();
  // The very first "set" entry is the opening balance (tracking starts there), not a change; it is reported on its own line.
  const p = await DB.prepare(`SELECT COALESCE(SUM(CASE WHEN kind='topup' THEN amount END),0) topups, COALESCE(SUM(CASE WHEN kind='done' THEN amount END),0) done,
    COALESCE(SUM(CASE WHEN kind='set' AND id<>(SELECT MIN(id) FROM provider_ledger) THEN amount END),0) corrections,
    COALESCE(SUM(CASE WHEN kind='set' AND id=(SELECT MIN(id) FROM provider_ledger) THEN balance_after END),0) opening, COUNT(*) n FROM provider_ledger WHERE entry_date=?`).bind(date).first();
  const { results: done } = await DB.prepare(`SELECT r.ref, r.done_at, r.operator_name, r.service_name, r.account, r.amount, r.earned, r.cashback, r.utr, c.name customer_name FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status='success' AND ${IST_DAY.replace('done_at', 'r.done_at')}=? ORDER BY r.done_at`).bind(date).all();
  const { results: rejected } = await DB.prepare(`SELECT r.ref, r.updated_at, r.operator_name, r.service_name, r.account, r.amount, r.reason, r.utr, c.name customer_name FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status='rejected' AND date(r.updated_at,'+330 minutes')=? ORDER BY r.updated_at`).bind(date).all();
  const { results: entries } = await DB.prepare(`SELECT kind, amount, note FROM cashbook WHERE entry_date=? ORDER BY id`).bind(date).all();
  const { results: ops } = await DB.prepare(`SELECT operator_name name, COUNT(*) n, SUM(amount) vol, SUM(earned) earned, SUM(cashback) cb FROM requests WHERE status='success' AND ${IST_DAY}=? GROUP BY operator_code ORDER BY vol DESC`).bind(date).all();
  const pv = await providerInfo(DB, s);
  return {
    date, shop: s.shop_name || '', generated_at: nowIso(),
    done: { count: d.n, volume: d.vol, earned: d.earned, cashback: d.cb, wallet_used: d.wal, upi: d.upi },
    rejected: { count: rj.n, volume: rj.vol }, pending_from_this_day: Number(pend),
    other_income: c.inc, expenses: c.exp, net: d.earned - d.cb + c.inc - c.exp,
    provider: { tracked: pv.started, change: Number(p.topups) + Number(p.done) + Number(p.corrections), topups: Number(p.topups), done_deductions: Number(p.done), corrections: Number(p.corrections), opening_entered: Number(p.opening) || null, entries: Number(p.n), balance_now: pv.balance, low: pv.low, negative: pv.negative },
    operators: ops, done_list: done, rejected_list: rejected, entries,
  };
}

async function adminApi(req, env, url, ctx, admin, settings) {
  const DB = env.DB; const path = url.pathname.slice('/admin/api'.length) || '/'; const m = req.method;
  const actor = adminActor(admin);
  const seg = path.split('/').filter(Boolean);
  if (!allowedFor(admin, m, path)) {
    await audit(DB, ctx, actor, 'staff.denied', path, null, { method: m, role: admin.role });
    return fail('Not allowed for your role', 403);
  }
  const isOwner = admin.role === 'owner';

  if (path === '/logout' && m === 'POST') {
    await DB.batch([DB.prepare(`DELETE FROM sess WHERE id_hash=?`).bind(admin.sess.id_hash), DB.prepare(`DELETE FROM push_subs WHERE sess_hash=?`).bind(admin.sess.id_hash), auditStmt(DB, ctx, actor, 'logout.admin', null)]);
    return json({ ok: true }, 200, { 'set-cookie': clearCookie(COOKIE_ADMIN) });
  }
  // Owner only (OWNER_ONLY_ROUTES; staff/manager are refused above): active owner sessions, and "Log out all devices".
  if (path === '/sessions' && m === 'GET') {
    const now = Date.now();
    const { results } = await DB.prepare(`SELECT id_hash, method, email, created_at, expires_at, idle_until, ua, remembered, last_seen FROM sess WHERE kind='admin' AND method IN ('password','google','maint') AND expires_at>? AND idle_until>? ORDER BY COALESCE(last_seen, created_at) DESC LIMIT 50`).bind(now, now).all();
    const staffN = Number(await DB.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='admin' AND method='staff' AND expires_at>?`).bind(now).first('n'));
    return json({ ok: true, staff_sessions: staffN, sessions: results.map((s) => ({ current: s.id_hash === admin.sess.id_hash, method: s.method, ua: String(s.ua || '').slice(0, 200),
      created_at: new Date(Number(s.created_at)).toISOString(), last_seen: new Date(Number(s.last_seen || s.created_at)).toISOString(), expires_at: new Date(Math.min(Number(s.expires_at), Number(s.idle_until))).toISOString(), remembered: !!s.remembered })) });
  }
  if (path === '/sessions/logout-all' && m === 'POST') {
    const n = Number(await DB.prepare(`SELECT COUNT(*) n FROM sess WHERE kind='admin' AND id_hash<>?`).bind(admin.sess.id_hash).first('n'));
    await DB.batch([
      DB.prepare(`DELETE FROM sess WHERE kind='admin' AND id_hash<>?`).bind(admin.sess.id_hash), // every other owner and staff session, on every device
      DB.prepare(`DELETE FROM push_subs WHERE sess_hash<>?`).bind(admin.sess.id_hash), // and their phone alerts
      auditStmt(DB, ctx, actor, 'admin.sessions.logout_all', null, null, { signed_out: n, kept: 'this session' }),
    ]);
    return json({ ok: true, signed_out: n });
  }
  if (path === '/password' && m === 'POST') {
    const b = await readBody(req);
    if (admin.method !== 'password') bad('Password change needs a password login session', 403);
    const row = await DB.prepare(`SELECT * FROM admins WHERE id=?`).bind(admin.id).first();
    if (!row) bad('No admin password account', 404);
    const keys = ['a:acct:' + row.id, 'a:ip:' + ctx.ip];
    const lockedMin = await guardCheck(DB, keys);
    if (lockedMin) bad(`Too many wrong tries. Please wait ${lockedMin} min.`, 429);
    if (!(await checkPassword(String(b.current || '').slice(0, 300), row))) {
      const lm = await guardFail(DB, [['a:acct:' + row.id, 5], ['a:ip:' + ctx.ip, 5]]);
      await audit(DB, ctx, actor, 'admin.password.change.fail', `admin #${row.id}`, null, lm ? { locked_minutes: lm } : null);
      bad('Current password is wrong', 401);
    }
    const next = String(b.next || '');
    if (next.length < ADMIN_MIN_PW || next.length > 200) bad(`New password must be at least ${ADMIN_MIN_PW} characters`);
    if (next === String(b.current || '')) bad('New password must be different from the old one');
    if (/^(.)\1+$/.test(next) || /^(0123456789|1234567890|password|admin)/i.test(next)) bad('Please choose a less guessable password');
    const h = await hashPassword(next);
    await DB.batch([
      DB.prepare(`UPDATE admins SET pass_hash=?, salt=?, pw_iter=?, pw_changed_at=? WHERE id=?`).bind(h.hash, h.salt, h.iter, nowIso(), row.id),
      DB.prepare(`DELETE FROM sess WHERE kind='admin' AND id_hash<>?`).bind(admin.sess.id_hash),
      DB.prepare(`DELETE FROM push_subs WHERE sess_hash NOT IN (SELECT id_hash FROM sess WHERE kind='admin')`), // v24: phones of the ended sessions stop getting alerts
      DB.prepare(`UPDATE sess SET must_change=0 WHERE id_hash=?`).bind(admin.sess.id_hash),
      auditStmt(DB, ctx, actor, 'admin.password.change', `admin #${row.id}`, null, { other_sessions_signed_out: true }),
    ]);
    await guardSuccess(DB, keys);
    return json({ ok: true });
  }
  if (admin.must_change) return fail('Please set a new admin password first', 403, { must_change: true });

  // ----- v15 language of this admin user (owner: settings 'admin_lang'; staff/manager: staff.lang). Text only.
  if (path === '/lang' && m === 'POST') {
    const b = await readBody(req); const lang = LANGS.includes(b.lang) ? b.lang : null;
    if (!lang) bad('Choose English, Bengali or Hindi');
    if (isOwner) await DB.prepare(`INSERT INTO settings (k,v) VALUES ('admin_lang',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(lang).run();
    else await DB.prepare(`UPDATE staff SET lang=? WHERE id=?`).bind(lang, admin.staff_id).run();
    return json({ ok: true, lang });
  }
  if (path === '/me' && m === 'GET' && !isOwner) {
    // staff / manager: only what their screens need
    const pending = Number(await DB.prepare(`SELECT COUNT(*) n FROM requests WHERE status='pending'`).first('n'));
    const slang = await DB.prepare(`SELECT lang FROM staff WHERE id=?`).bind(admin.staff_id).first('lang');
    return json({ ok: true, role: admin.role, lang: LANGS.includes(slang) ? slang : '', admin: { username: admin.email, method: 'staff', email: admin.email, role: admin.role }, pending, pending_topups: 0, tickets_unread: 0,
      reject_reasons: REJECT_REASONS, circles: CIRCLES, app_name: settings.app_name, shop_open: !on(settings.shop_closed), tags: TAGS });
  }
  if (path === '/me' && m === 'GET') {
    aiLazyKick(env, ctx, settings); // v20: AI Team daily CEO / Report when the toggle is ON (background)
    const pending = Number(await DB.prepare(`SELECT COUNT(*) n FROM requests WHERE status='pending'`).first('n'));
    const pendingTop = Number(await DB.prepare(`SELECT COUNT(*) n FROM topups WHERE status='pending'`).first('n'));
    const row = admin.id ? await DB.prepare(`SELECT pw_changed_at FROM admins WHERE id=?`).bind(admin.id).first() : null;
    const ticketsUnread = Number(await DB.prepare(`SELECT COUNT(*) n FROM tickets WHERE admin_unread=1 AND status<>'closed'`).first('n'));
    const pv = await providerInfo(DB, settings);
    return json({ ok: true, role: 'owner', lang: LANGS.includes(settings.admin_lang) ? settings.admin_lang : '', tags: TAGS, admin: { username: admin.username, method: admin.method, email: admin.email || '', role: 'owner', pw_changed_at: row ? row.pw_changed_at : null },
      pending, pending_topups: pendingTop, tickets_unread: ticketsUnread, provider: { started: pv.started, balance: pv.balance, low: pv.low, negative: pv.negative }, backup: backupReminder(settings), reject_reasons: REJECT_REASONS, circles: CIRCLES,
      firebase_configured: !!firebaseConfig(settings), admin_password_login_disabled: on(settings.admin_password_login_disabled), shop_open: !on(settings.shop_closed), app_name: settings.app_name });
  }

  // ----- pending queue (polled by the admin page)
  if (path === '/queue' && m === 'GET') {
    const { results: reqs } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status='pending' ORDER BY r.id ASC LIMIT 200`).all();
    const { results: tops } = await DB.prepare(`SELECT t.id,t.ref,t.customer_id,c.name customer_name,c.mobile customer_mobile,t.amount,t.utr,t.status,t.created_at FROM topups t LEFT JOIN customers c ON c.id=t.customer_id WHERE t.status='pending' ORDER BY t.id ASC LIMIT 100`).all();
    const maxId = Number(await DB.prepare(`SELECT COALESCE(MAX(id),0) m FROM requests`).first('m'));
    const ticketsUnread = Number(await DB.prepare(`SELECT COUNT(*) n FROM tickets WHERE admin_unread=1 AND status<>'closed'`).first('n'));
    const flags = await fraudFlags(DB, reqs.map((r) => r.id));
    // v13: BharatPe badge per item ('verified' | 'not_found' | null) + the lazy re-check (background, at most once a minute)
    const { results: bpRows } = await DB.prepare(`SELECT ref, result FROM bp_checks WHERE ref IN (SELECT ref FROM requests WHERE status='pending') OR ref IN (SELECT ref FROM topups WHERE status='pending')`).all();
    const bpm = {}; for (const x of bpRows) if (x.result === 'verified' || x.result === 'not_found') bpm[x.ref] = x.result;
    bpSweep(DB, ctx, settings);
    const list = reqs.map((r) => ({ ...forRole(admin, r), flags: flags[r.id] || [], bp: bpm[r.ref] || null }));
    if (!isOwner) return json({ ok: true, requests: list, topups: [], max_id: maxId, tickets_unread: 0, server_time: nowIso() });
    return json({ ok: true, requests: list, topups: tops.map((t) => ({ ...t, bp: bpm[t.ref] || null })), max_id: maxId, tickets_unread: ticketsUnread, server_time: nowIso() });
  }
  const rq = /^\/requests\/(\d+)\/(done|reject)$/.exec(path);
  if (rq && m === 'POST') {
    const b = await readBody(req);
    const r = await DB.prepare(`SELECT * FROM requests WHERE id=?`).bind(Number(rq[1])).first();
    if (!r) bad('Request not found', 404);
    if (r.status !== 'pending') bad('This request is already ' + r.status, 409);
    const claim = randHex(8); const ts = nowIso();
    const claimed = `EXISTS (SELECT 1 FROM requests WHERE id=${r.id} AND claim='${claim}')`;
    if (rq[2] === 'done') {
      // Staff and managers cannot change the commission or cashback: Done always uses the amounts worked out at submit.
      const earned = !isOwner || b.earned === undefined || b.earned === '' || b.earned === null ? r.exp_earned : signedPaise(b.earned);
      // A request with a promo code gets ONLY the promo cashback: the default is the promo amount, and the owner may lower it but never add more.
      const promoOnly = !!r.promo_code, cbDefault = promoOnly ? promoOnlyCeiling(r) : r.exp_cashback;
      const cashback = !isOwner || b.cashback === undefined || b.cashback === '' || b.cashback === null ? cbDefault : toPaise(b.cashback);
      if (earned === null || Math.abs(earned) > r.amount) bad('Commission earned must be a number between −' + fmtR(r.amount) + ' and ' + fmtR(r.amount));
      if (cashback === null || cashback < 0 || cashback > r.amount) bad('Cashback must be between ₹0 and ' + fmtR(r.amount));
      if (promoOnly && cashback > cbDefault) bad(`Promo code ${r.promo_code} used: only the promo cashback (${fmtR(cbDefault)}) can be given, no other cashback`);
      const opRef = V.text(b.op_ref, 60) || null, note = V.text(b.note, 200) || null;
      // Provider balance (his own ledger): a Done reduces it by the amount minus his commission (or the full amount when that
      // setting is off). Only when tracking has started and auto-deduct is on. It may go negative; it never blocks a Done.
      const pv = await providerInfo(DB, settings);
      const provDeduct = pv.started && pv.auto_deduct ? r.amount - (pv.minus_commission ? earned : 0) : 0;
      const provStmts = provDeduct ? [
        DB.prepare(`INSERT INTO provider_ledger (kind,amount,balance_after,ref,note,entry_date,created_at,created_by)
          SELECT 'done', ?, (SELECT balance_after FROM provider_ledger ORDER BY id DESC LIMIT 1) - ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM provider_ledger) AND ${claimed}`)
          .bind(-provDeduct, provDeduct, r.ref, `${r.operator_name || r.service_name} ${r.account} ${fmtR(r.amount)}${pv.minus_commission ? ' − commission ' + fmtR(earned) : ''}`, istDate(), ts, actor),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,(SELECT json_object('balance', balance_after) FROM provider_ledger WHERE id < (SELECT MAX(id) FROM provider_ledger) ORDER BY id DESC LIMIT 1),(SELECT json_object('balance', balance_after, 'change', amount) FROM provider_ledger ORDER BY id DESC LIMIT 1),?,? WHERE ${claimed} AND EXISTS (SELECT 1 FROM provider_ledger WHERE ref=? AND kind='done')`)
          .bind(ts, actor, 'provider.done', r.ref, ctx.ip, ctx.ua, r.ref),
      ] : [];
      await DB.batch([
        DB.prepare(`UPDATE requests SET status='success', earned=?, cashback=?, op_ref=?, admin_note=?, done_by=?, done_at=?, updated_at=?, claim=? WHERE id=? AND status='pending'`).bind(earned, cashback, opRef, note, actor, ts, ts, claim, r.id),
        DB.prepare(`UPDATE customers SET balance = balance - ? + ?, on_hold = on_hold - ? WHERE id=? AND ${claimed}`).bind(r.wallet_used, cashback, r.wallet_used, r.customer_id),
        DB.prepare(`INSERT INTO wallet_tx (customer_id,kind,amount,balance_after,ref,note,by,created_at) SELECT ?, 'wallet_used', ?, (SELECT balance FROM customers WHERE id=?) - ?, ?, ?, ?, ? WHERE ? > 0 AND ${claimed}`)
          .bind(r.customer_id, -r.wallet_used, r.customer_id, cashback, r.ref, 'Wallet used for ' + (r.operator_name || r.service_name) + ' ' + r.account, actor, ts, r.wallet_used),
        DB.prepare(`INSERT INTO wallet_tx (customer_id,kind,amount,balance_after,ref,note,by,created_at) SELECT ?, 'cashback', ?, (SELECT balance FROM customers WHERE id=?), ?, ?, ?, ? WHERE ? > 0 AND ${claimed}`)
          .bind(r.customer_id, cashback, r.customer_id, r.ref, 'Cashback for ' + (r.operator_name || r.service_name) + ' ' + fmtR(r.amount), actor, ts, cashback),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE ${claimed}`)
          .bind(ts, actor, 'request.done', r.ref, trimJson({ status: 'pending', exp_earned: r.exp_earned, exp_cashback: r.exp_cashback }), trimJson({ status: 'success', earned, cashback, wallet_used: r.wallet_used, op_ref: opRef }), ctx.ip, ctx.ua),
        ...provStmts,
        // a promo use reserved at submit becomes "used" in the same step that pays the cashback (once: the claim guard)
        DB.prepare(`UPDATE promo_uses SET status='used', updated_at=? WHERE request_ref=? AND status='reserved' AND ${claimed}`).bind(ts, r.ref),
      ]);
    } else {
      const reason = V.text(b.reason, 200);
      if (!reason) bad('Please choose or type a reason');
      await DB.batch([
        DB.prepare(`UPDATE requests SET status='rejected', reason=?, done_by=?, updated_at=?, claim=? WHERE id=? AND status='pending'`).bind(reason, actor, ts, claim, r.id),
        DB.prepare(`UPDATE customers SET on_hold = on_hold - ? WHERE id=? AND ? > 0 AND ${claimed}`).bind(r.wallet_used, r.customer_id, r.wallet_used),
        DB.prepare(`UPDATE promo_uses SET status='released', updated_at=? WHERE request_ref=? AND status='reserved' AND ${claimed}`).bind(ts, r.ref),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE ${claimed}`)
          .bind(ts, actor, 'request.reject', r.ref, trimJson({ status: 'pending' }), trimJson({ status: 'rejected', reason, hold_released: r.wallet_used }), ctx.ip, ctx.ua),
      ]);
    }
    const after = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.id=?`).bind(r.id).first();
    const mine = await DB.prepare(`SELECT claim FROM requests WHERE id=?`).bind(r.id).first('claim');
    if (mine !== claim) bad('This request was already handled', 409);
    // Ready-made WhatsApp message for the "Send on WhatsApp" button (the admin can edit it before sending).
    const which = rq[2] === 'done' ? 'done' : 'rejected';
    const text = fillTemplate(settings[TPL_FOR[which]], after, settings);
    if (!isOwner) return json({ ok: true, request: forRole(admin, after), whatsapp: { template: which, text, ...waLink(after.customer_mobile, text) } });
    return json({ ok: true, request: after, whatsapp: { template: which, text, ...waLink(after.customer_mobile, text) }, provider: await providerInfo(DB, settings) });
  }
  const tq = /^\/topups\/(\d+)\/(approve|reject)$/.exec(path);
  if (tq && m === 'POST') {
    const b = await readBody(req);
    const t = await DB.prepare(`SELECT * FROM topups WHERE id=?`).bind(Number(tq[1])).first();
    if (!t) bad('Top-up not found', 404);
    if (t.status !== 'pending') bad('This top-up is already ' + t.status, 409);
    const claim = randHex(8); const ts = nowIso();
    const claimed = `EXISTS (SELECT 1 FROM topups WHERE id=${t.id} AND claim='${claim}')`;
    if (tq[2] === 'approve') {
      await approveTopup(DB, ctx, t, actor, claim);
    } else {
      const reason = V.text(b.reason, 200) || 'Payment not received';
      await DB.batch([
        DB.prepare(`UPDATE topups SET status='rejected', reason=?, done_by=?, updated_at=?, claim=? WHERE id=? AND status='pending'`).bind(reason, actor, ts, claim, t.id),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE ${claimed}`).bind(ts, actor, 'topup.reject', t.ref, trimJson({ status: 'pending' }), trimJson({ status: 'rejected', reason }), ctx.ip, ctx.ua),
      ]);
    }
    if ((await DB.prepare(`SELECT claim FROM topups WHERE id=?`).bind(t.id).first('claim')) !== claim) bad('This top-up was already handled', 409);
    return json({ ok: true });
  }
  if (path === '/requests' && m === 'GET') {
    const st = url.searchParams.get('status'); const q = String(url.searchParams.get('q') || '').trim().slice(0, 40);
    const where = []; const args = [];
    if (['pending', 'success', 'rejected'].includes(st)) { where.push('r.status=?'); args.push(st); }
    if (q) { where.push('(r.ref LIKE ? OR r.account LIKE ? OR r.utr LIKE ? OR c.name LIKE ? OR c.mobile LIKE ?)'); for (let i = 0; i < 5; i++) args.push('%' + q + '%'); }
    const cid = V.int(url.searchParams.get('customer') || 0, 1, 1e12); if (cid) { where.push('r.customer_id=?'); args.push(cid); }
    const before = V.int(url.searchParams.get('before') || 0, 1, 1e12); if (before) { where.push('r.id<?'); args.push(before); }
    const { results } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id DESC LIMIT 50`).bind(...args).all();
    return json({ ok: true, requests: results.map((r) => forRole(admin, r)) });
  }

  // ----- WhatsApp message for a request (template filled on the server; the admin may edit the text; every send is logged)
  const wq = /^\/requests\/(\d+)\/whatsapp$/.exec(path);
  if (wq) {
    const r = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.id=?`).bind(Number(wq[1])).first();
    if (!r) bad('Request not found', 404);
    if (m === 'GET') {
      const which = url.searchParams.get('template') || (r.status === 'rejected' ? 'rejected' : r.status === 'success' ? 'done' : 'custom');
      if (!TPL_FOR[which]) bad('Choose Done, Rejected or Custom');
      const text = fillTemplate(settings[TPL_FOR[which]], r, settings);
      return json({ ok: true, template: which, text, ...waLink(r.customer_mobile, text), customer_mobile: r.customer_mobile || '' });
    }
    if (m === 'POST') {
      const b = await readBody(req);
      const which = String(b.template || '');
      if (!TPL_FOR[which]) bad('Choose Done, Rejected or Custom');
      const text = V.text(b.text, TEMPLATE_MAX + 200);
      if (!text) bad('The message is empty');
      if (text.length > TEMPLATE_MAX) bad(`Message is too long (max ${TEMPLATE_MAX} characters)`);
      const link = waLink(r.customer_mobile, text);
      await audit(DB, ctx, actor, 'whatsapp.send', r.ref, null, { template: which, to: link.to || '(choose in WhatsApp)', text });
      return json({ ok: true, ...link });
    }
  }

  // ----- support tickets (admin)
  if (path === '/tickets' && m === 'GET') {
    const st = url.searchParams.get('status') || 'open';
    const where = st === 'closed' ? `t.status='closed'` : st === 'all' ? '1=1' : `t.status<>'closed'`;
    const { results } = await DB.prepare(`SELECT t.id, t.ref, t.request_ref, t.category, t.status, t.admin_unread, t.created_at, t.updated_at, t.closed_at, t.customer_id,
      c.name customer_name, c.mobile customer_mobile, r.operator_name, r.service_name, r.account, r.amount, r.status request_status,
      (SELECT body FROM ticket_msgs WHERE ticket_id=t.id ORDER BY id DESC LIMIT 1) last_msg, (SELECT sender FROM ticket_msgs WHERE ticket_id=t.id ORDER BY id DESC LIMIT 1) last_sender
      FROM tickets t LEFT JOIN customers c ON c.id=t.customer_id LEFT JOIN requests r ON r.id=t.request_id WHERE ${where} ORDER BY t.admin_unread DESC, t.updated_at DESC LIMIT 100`).all();
    const unread = Number(await DB.prepare(`SELECT COUNT(*) n FROM tickets WHERE admin_unread=1 AND status<>'closed'`).first('n'));
    return json({ ok: true, tickets: results.map((t) => ({ ...t, category_label: TICKET_CATS[t.category] || t.category })), unread });
  }
  const tk = /^\/tickets\/(\d+)(?:\/(reply|close))?$/.exec(path);
  if (tk) {
    const t = await DB.prepare(`SELECT * FROM tickets WHERE id=?`).bind(Number(tk[1])).first();
    if (!t) bad('Ticket not found', 404);
    if (!tk[2] && m === 'GET') {
      const { results: msgs } = await DB.prepare(`SELECT sender, body, by, created_at FROM ticket_msgs WHERE ticket_id=? ORDER BY id`).bind(t.id).all();
      const r = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.id=?`).bind(t.request_id).first();
      const cu = await DB.prepare(`SELECT id, name, mobile, email, status FROM customers WHERE id=?`).bind(t.customer_id).first();
      if (t.admin_unread) await DB.prepare(`UPDATE tickets SET admin_unread=0 WHERE id=?`).bind(t.id).run();
      return json({ ok: true, ticket: { ...t, category_label: TICKET_CATS[t.category] || t.category }, messages: msgs, request: r, customer: cu });
    }
    if (tk[2] === 'reply' && m === 'POST') {
      const b = await readBody(req);
      const message = V.text(b.message, TICKET_REPLY_MAX + 200);
      if (!message) bad('Please write a reply');
      if (message.length > TICKET_REPLY_MAX) bad(`Reply is too long (max ${TICKET_REPLY_MAX} characters)`);
      if (t.status === 'closed') bad('This ticket is closed', 409);
      const close = b.close === true; const ts = nowIso(); const status = close ? 'closed' : 'replied';
      await DB.batch([
        DB.prepare(`UPDATE tickets SET status=?, admin_unread=0, customer_unread=1, updated_at=?, closed_by=?, closed_at=? WHERE id=? AND status<>'closed'`).bind(status, ts, close ? actor : null, close ? ts : null, t.id),
        DB.prepare(`INSERT INTO ticket_msgs (ticket_id,sender,body,by,created_at) SELECT ?,'admin',?,?,? WHERE changes() = 1`).bind(t.id, message, actor, ts),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE changes() = 1`).bind(ts, actor, close ? 'ticket.reply_close' : 'ticket.reply', t.ref, trimJson({ status: t.status }), trimJson({ status, message }), ctx.ip, ctx.ua),
      ]);
      return json({ ok: true, status });
    }
    if (tk[2] === 'close' && m === 'POST') {
      if (t.status === 'closed') bad('This ticket is already closed', 409);
      const ts = nowIso();
      await DB.batch([
        DB.prepare(`UPDATE tickets SET status='closed', admin_unread=0, customer_unread=1, closed_by=?, closed_at=?, updated_at=? WHERE id=? AND status<>'closed'`).bind(actor, ts, ts, t.id),
        DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,?,?,? WHERE changes() = 1`).bind(ts, actor, 'ticket.close', t.ref, trimJson({ status: t.status }), trimJson({ status: 'closed' }), ctx.ip, ctx.ua),
      ]);
      return json({ ok: true });
    }
  }

  // ----- provider (Lapu / wholesale) balance — his own ledger
  if (path === '/provider' && m === 'GET') {
    const { results: history } = await DB.prepare(`SELECT * FROM provider_ledger ORDER BY id DESC LIMIT 200`).all();
    return json({ ok: true, ...(await providerInfo(DB, settings)), low_limit_rupees: settings.provider_low_limit || '', history,
      lapu_operators: await lapuOperators(DB), flat_max: lapuFlatMax(settings) });
  }
  if ((path === '/provider/set' || path === '/provider/topup') && m === 'POST') {
    const b = await readBody(req); const isSet = path === '/provider/set';
    const amount = toPaise(isSet ? b.balance : b.amount);
    const note = V.text(b.note, 120) || null;
    const date = isSet ? istDate() : (b.date ? V.date(b.date) : istDate());
    if (amount === null || amount > 1e9) bad(isSet ? 'Enter your current balance, like 2500 or 2500.50' : 'Enter a valid amount');
    if (!isSet && amount <= 0) bad('Enter a valid amount');
    if (!date || date < '2020-01-01' || date > istDate(new Date(Date.now() + 86400e3))) bad('Choose a valid date');
    const pv = await providerInfo(DB, settings); const ts = nowIso();
    const balanceAfter = isSet ? amount : pv.balance + amount; const change = balanceAfter - pv.balance;
    await DB.batch([
      // amount and balance_after are computed from the latest row inside the same transaction
      isSet
        ? DB.prepare(`INSERT INTO provider_ledger (kind,amount,balance_after,ref,note,entry_date,created_at,created_by)
            SELECT 'set', ? - COALESCE((SELECT balance_after FROM provider_ledger ORDER BY id DESC LIMIT 1), 0), ?, NULL, ?, ?, ?, ?`).bind(amount, amount, note, date, ts, actor)
        : DB.prepare(`INSERT INTO provider_ledger (kind,amount,balance_after,ref,note,entry_date,created_at,created_by)
            SELECT 'topup', ?, COALESCE((SELECT balance_after FROM provider_ledger ORDER BY id DESC LIMIT 1), 0) + ?, NULL, ?, ?, ?, ?`).bind(amount, amount, note, date, ts, actor),
      auditStmt(DB, ctx, actor, isSet ? 'provider.set' : 'provider.topup', 'provider balance', { balance: pv.started ? pv.balance : null }, { balance: balanceAfter, change, note, date }),
    ]);
    return json({ ok: true, ...(await providerInfo(DB, settings)) });
  }
  if (path === '/provider/settings' && m === 'POST') {
    const b = await readBody(req); const changes = {};
    if (b.provider_auto_deduct !== undefined) changes.provider_auto_deduct = b.provider_auto_deduct === true || b.provider_auto_deduct === '1' ? '1' : '0';
    if (b.provider_minus_commission !== undefined) changes.provider_minus_commission = b.provider_minus_commission === true || b.provider_minus_commission === '1' ? '1' : '0';
    if (b.provider_low_limit !== undefined) {
      const s = String(b.provider_low_limit).trim();
      if (s && toPaise(s) === null) bad('Low-balance limit must be a number like 500');
      changes.provider_low_limit = s ? String(toPaise(s) / 100) : '';
    }
    const keys = Object.keys(changes).filter((k) => (settings[k] ?? '') !== changes[k]);
    if (keys.length) {
      const before = {}; for (const k of keys) before[k] = settings[k];
      await DB.batch([...keys.map((k) => DB.prepare(`INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(k, changes[k])),
        auditStmt(DB, ctx, actor, 'provider.settings', keys.join(','), before, Object.fromEntries(keys.map((k) => [k, changes[k]])))]);
    }
    return json({ ok: true, changed: keys });
  }

  // ----- "My Lapu commission" on the Provider balance screen (owner only; not in STAFF_ROUTES). It edits the SAME
  // operators.commission / comm_type that Services & rates edits — no second number. Customer cashback is never touched here.
  if (path === '/provider/commission' && m === 'POST') {
    const b = await readBody(req);
    const rows = Array.isArray(b.rates) ? b.rates : null;
    if (!rows || !rows.length || rows.length > 50) bad('Nothing to save');
    const allowed = new Map((await lapuOperators(DB)).map((o) => [o.code, o]));
    const flatMax = lapuFlatMax(settings); const seen = new Set(); const changes = [];
    for (const x of rows) {
      const code = V.code(x && x.code);
      const op = code && allowed.get(code);
      if (!op || seen.has(code)) bad('Unknown recharge operator: ' + String((x && x.code) || '').slice(0, 20));
      seen.add(code);
      const type = x.comm_type === 'flat' ? 'flat' : x.comm_type === 'pct' ? 'pct' : null;
      if (!type) bad(op.name + ': choose % or ₹ flat');
      const raw = String(x.commission ?? '').trim();
      const val = /^\d{1,6}(\.\d{1,3})?$/.test(raw) ? V.rate(raw) : null;
      if (val === null) bad(op.name + ': commission must be a number like 2.5');
      if (type === 'pct' && val > 100) bad(op.name + ': a % commission must be between 0 and 100');
      if (type === 'flat' && val > flatMax) bad(op.name + ': a ₹ flat commission must be between ₹0 and ₹' + flatMax);
      if (Number(op.commission) !== val || op.comm_type !== type) changes.push({ op, val, type });
    }
    if (changes.length) {
      await DB.batch(changes.flatMap(({ op, val, type }) => [
        DB.prepare(`UPDATE operators SET commission=?, comm_type=? WHERE code=?`).bind(val, type, op.code),
        auditStmt(DB, ctx, actor, 'operator.commission', `operator ${op.code}`, { commission: op.commission, comm_type: op.comm_type, from: 'provider balance' }, { commission: val, comm_type: type, from: 'provider balance' }),
      ]));
    }
    return json({ ok: true, changed: changes.map((c) => c.op.code), lapu_operators: await lapuOperators(DB) });
  }

  // ----- daily closing report
  if (path === '/closeday' && m === 'GET') {
    const date = V.date(url.searchParams.get('date')) || istDate();
    return json({ ok: true, report: await closeDayReport(DB, date, settings) });
  }
  if (path === '/closeday/print' && m === 'POST') {
    const b = await readBody(req); const date = V.date(b.date);
    if (!date) bad('Choose a date');
    await audit(DB, ctx, actor, 'closeday.print', date);
    return json({ ok: true });
  }

  // ----- promo codes and happy hours / festival offers (admin)
  if (path === '/promos' && m === 'GET') {
    const { results } = await DB.prepare(`SELECT p.*, (SELECT COUNT(*) FROM promo_uses u WHERE u.promo_id=p.id AND u.status='used') used, (SELECT COUNT(*) FROM promo_uses u WHERE u.promo_id=p.id AND u.status='reserved') reserved,
      (SELECT COALESCE(SUM(amount),0) FROM promo_uses u WHERE u.promo_id=p.id AND u.status='used') given FROM promo_codes p ORDER BY p.active DESC, p.id DESC`).all();
    const { results: hh } = await DB.prepare(`SELECT * FROM happy_hours ORDER BY active DESC, id DESC`).all();
    const now = istNow();
    return json({ ok: true, promos: results, happy: hh.map((o) => ({ ...o, live: offerLive(o, now) })), now: now.dt, cashback_cap: settings.cashback_cap || '' });
  }
  const pu = /^\/promos\/(\d+)\/uses$/.exec(path);
  if (pu && m === 'GET') {
    const { results } = await DB.prepare(`SELECT u.*, c.name customer_name, c.mobile customer_mobile FROM promo_uses u LEFT JOIN customers c ON c.id=u.customer_id WHERE u.promo_id=? ORDER BY u.id DESC LIMIT 200`).bind(Number(pu[1])).all();
    return json({ ok: true, uses: results });
  }
  if (path === '/promos' && m === 'POST') {
    const b = await readBody(req);
    const code = String(b.code || '').trim().toUpperCase(); if (!/^[A-Z0-9]{3,20}$/.test(code)) bad('Code must be 3 to 20 letters or numbers (for example DIWALI50)');
    const kind = b.kind === 'flat' ? 'flat' : 'pct';
    const value = Number(b.value); if (!Number.isFinite(value) || value <= 0 || (kind === 'pct' && value > 100) || (kind === 'flat' && value > 10000)) bad(kind === 'pct' ? 'Extra cashback % must be more than 0 and at most 100' : 'Extra cashback must be more than ₹0 and at most ₹10000');
    const maxCb = b.max_cashback === '' || b.max_cashback == null ? 0 : toPaise(b.max_cashback); if (maxCb === null) bad('Max cashback per use must be a number like 50, or empty');
    const minAmt = b.min_amount === '' || b.min_amount == null ? 0 : toPaise(b.min_amount); if (minAmt === null) bad('Minimum amount must be a number like 100, or empty');
    const dt = (v) => { const s = String(v || '').trim(); if (!s) return null; return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && !isNaN(Date.parse(s + ':00Z')) ? s : undefined; };
    const vf = dt(b.valid_from), vt = dt(b.valid_to); if (vf === undefined || vt === undefined) bad('Valid from / to must be a date and time');
    if (vf && vt && vf > vt) bad('"Valid from" is after "Valid to"');
    const limit = b.usage_limit === '' || b.usage_limit == null ? 0 : V.int(Number(b.usage_limit), 0, 1000000); if (limit === null) bad('Total usage limit must be a whole number (0 = no limit)');
    const svcs = (Array.isArray(b.services) ? b.services : []).map((x) => V.key(x)).filter(Boolean);
    if (svcs.length) { const { results: ok } = await DB.prepare(`SELECT key FROM services WHERE key IN (${svcs.map(() => '?').join(',')})`).bind(...svcs).all(); if (ok.length !== new Set(svcs).size) bad('Unknown service in the list'); }
    const row = { code, kind, value, max_cashback: maxCb, min_amount: minAmt, valid_from: vf, valid_to: vt, usage_limit: limit, one_per_customer: b.one_per_customer === false ? 0 : 1, services: [...new Set(svcs)].join(','), active: b.active === false ? 0 : 1 };
    const ts = nowIso(); const id = V.int(Number(b.id || 0), 1, 1e9);
    try {
      if (id) {
        const old = await DB.prepare(`SELECT * FROM promo_codes WHERE id=?`).bind(id).first(); if (!old) bad('Promo code not found', 404);
        await DB.batch([DB.prepare(`UPDATE promo_codes SET code=?,kind=?,value=?,max_cashback=?,min_amount=?,valid_from=?,valid_to=?,usage_limit=?,one_per_customer=?,services=?,active=?,updated_at=? WHERE id=?`)
          .bind(row.code, row.kind, row.value, row.max_cashback, row.min_amount, row.valid_from, row.valid_to, row.usage_limit, row.one_per_customer, row.services, row.active, ts, id), auditStmt(DB, ctx, actor, 'promo.update', code, old, row)]);
      } else {
        await DB.batch([DB.prepare(`INSERT INTO promo_codes (code,kind,value,max_cashback,min_amount,valid_from,valid_to,usage_limit,one_per_customer,services,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(row.code, row.kind, row.value, row.max_cashback, row.min_amount, row.valid_from, row.valid_to, row.usage_limit, row.one_per_customer, row.services, row.active, ts, ts), auditStmt(DB, ctx, actor, 'promo.create', code, null, row)]);
      }
    } catch (e) { if (/UNIQUE/i.test(String(e.message))) bad('That code already exists', 409); throw e; }
    return json({ ok: true });
  }
  const pdel = /^\/promos\/(\d+)\/delete$/.exec(path);
  if (pdel && m === 'POST') {
    const p = await DB.prepare(`SELECT * FROM promo_codes WHERE id=?`).bind(Number(pdel[1])).first(); if (!p) bad('Promo code not found', 404);
    if (await DB.prepare(`SELECT 1 x FROM promo_uses WHERE promo_id=?`).bind(p.id).first()) bad('This code has been used, so it is kept for your records. Switch it off instead.', 409);
    await DB.batch([DB.prepare(`DELETE FROM promo_codes WHERE id=?`).bind(p.id), auditStmt(DB, ctx, actor, 'promo.delete', p.code, p, null)]);
    return json({ ok: true });
  }
  if (path === '/happy' && m === 'POST') {
    const b = await readBody(req);
    const kind = b.kind === 'festival' ? 'festival' : 'happy';
    const title = V.text(b.title, 60); if (!title || /[<>]/.test(title)) bad('Please give the offer a short title (for example Saturday Happy Hour)');
    const svcKey = b.service_key ? V.key(b.service_key) : ''; if (b.service_key && !(svcKey && await DB.prepare(`SELECT 1 x FROM services WHERE key=?`).bind(svcKey).first())) bad('Unknown service');
    const pct = Number(b.extra_pct); if (!Number.isFinite(pct) || pct <= 0 || pct > 100) bad('Extra cashback % must be more than 0 and at most 100');
    const hm = (v) => { const s = String(v || '').trim(); return !s ? '' : /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null; };
    const st = hm(b.start_time), et = hm(b.end_time); if (st === null || et === null) bad('Times must look like 18:00');
    const sd = b.start_date ? V.date(b.start_date) : '', ed = b.end_date ? V.date(b.end_date) : ''; if (sd === null || ed === null) bad('Choose valid dates');
    if (sd && ed && sd > ed) bad('Start date is after end date');
    const days = (Array.isArray(b.days) ? b.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (kind === 'festival' && (!sd || !ed)) bad('A festival offer needs a start and end date');
    if (kind === 'happy' && (!st || !et || st === et)) bad('Choose the start and end time of the happy hour');
    const row = { title, kind, service_key: svcKey || '', extra_pct: Math.round(pct * 100) / 100, days: kind === 'happy' ? [...new Set(days)].sort().join(',') : '', start_time: kind === 'happy' ? st : '', end_time: kind === 'happy' ? et : '', start_date: sd || '', end_date: ed || '', active: b.active === false ? 0 : 1 };
    const ts = nowIso(); const id = V.int(Number(b.id || 0), 1, 1e9);
    if (id) {
      const old = await DB.prepare(`SELECT * FROM happy_hours WHERE id=?`).bind(id).first(); if (!old) bad('Offer not found', 404);
      await DB.batch([DB.prepare(`UPDATE happy_hours SET title=?,kind=?,service_key=?,extra_pct=?,days=?,start_time=?,end_time=?,start_date=?,end_date=?,active=?,updated_at=? WHERE id=?`)
        .bind(row.title, row.kind, row.service_key, row.extra_pct, row.days, row.start_time, row.end_time, row.start_date, row.end_date, row.active, ts, id), auditStmt(DB, ctx, actor, 'offer_time.update', title, old, row)]);
    } else {
      await DB.batch([DB.prepare(`INSERT INTO happy_hours (title,kind,service_key,extra_pct,days,start_time,end_time,start_date,end_date,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(row.title, row.kind, row.service_key, row.extra_pct, row.days, row.start_time, row.end_time, row.start_date, row.end_date, row.active, ts, ts), auditStmt(DB, ctx, actor, 'offer_time.create', title, null, row)]);
    }
    return json({ ok: true });
  }
  const hdel = /^\/happy\/(\d+)\/delete$/.exec(path);
  if (hdel && m === 'POST') {
    const o = await DB.prepare(`SELECT * FROM happy_hours WHERE id=?`).bind(Number(hdel[1])).first(); if (!o) bad('Offer not found', 404);
    await DB.batch([DB.prepare(`DELETE FROM happy_hours WHERE id=?`).bind(o.id), auditStmt(DB, ctx, actor, 'offer_time.delete', o.title, o, null)]);
    return json({ ok: true });
  }

  // ----- staff accounts (owner only: none of these routes is in STAFF_ROUTES)
  // ----- phone alerts (Web Push). Every role may subscribe its own phone; the test alert is the owner's.
  if (path === '/push/key' && m === 'GET') {
    const vk = await vapidKeys(DB);
    const mine = Number(await DB.prepare(`SELECT COUNT(*) n FROM push_subs WHERE sess_hash=?`).bind(admin.sess.id_hash).first('n'));
    return json({ ok: true, public_key: vk.pub, subscribed_here: mine > 0 });
  }
  if (path === '/push/subscribe' && m === 'POST') {
    const b = await readBody(req);
    const endpoint = String(b.endpoint || ''); const keys = b.keys || {};
    const p256dh = String(keys.p256dh || ''), auth = String(keys.auth || '');
    if (!validPushEndpoint(endpoint)) bad('This phone\'s push address is not supported');
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,44}$/.test(auth)) bad('Push keys look wrong');
    let pk; try { pk = unb64u(p256dh); } catch (_) { pk = null; } if (!pk || pk.length !== 65 || pk[0] !== 4) bad('Push keys look wrong');
    if (!(await rateHit(DB, 'push:a:' + pushUserKey(admin), 30, 3600e3))) bad('Too many tries. Please wait a while.', 429);
    const before = await DB.prepare(`SELECT user_key, sess_hash FROM push_subs WHERE endpoint=?`).bind(endpoint).first();
    const same = before && before.sess_hash === admin.sess.id_hash;
    const userKey = pushUserKey(admin); const ts = nowIso();
    const stmts = [DB.prepare(`INSERT INTO push_subs (endpoint,p256dh,auth,user_key,role,email,sess_hash,ua,created_at,last_ok_at,keep_until) VALUES (?,?,?,?,?,?,?,?,?,NULL,?)
      ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, user_key=excluded.user_key, role=excluded.role, email=excluded.email, sess_hash=excluded.sess_hash, ua=excluded.ua, keep_until=excluded.keep_until`)
      .bind(endpoint, p256dh, auth, userKey, admin.role, admin.email || admin.username || null, admin.sess.id_hash, String(ctx.ua || '').slice(0, 200), ts, Number(admin.sess.created_at) + PUSH_KEEP_MS)];
    // One phone = one alert subscription: an older subscription made by this same login session on this phone is replaced.
    stmts.push(DB.prepare(`DELETE FROM push_subs WHERE sess_hash=? AND endpoint<>?`).bind(admin.sess.id_hash, endpoint));
    if (!same) stmts.push(auditStmt(DB, ctx, actor, 'push.subscribe', new URL(endpoint).hostname, before ? { user: before.user_key } : null, { user: userKey, role: admin.role }));
    await DB.batch(stmts);
    return json({ ok: true });
  }
  if (path === '/push/unsubscribe' && m === 'POST') {
    const b = await readBody(req); const endpoint = String(b.endpoint || '');
    // Only this login's own subscriptions can be removed here (the given phone address, and anything else this session made).
    const n = Number(await DB.prepare(`SELECT COUNT(*) n FROM push_subs WHERE sess_hash=? OR (endpoint=? AND user_key=?)`).bind(admin.sess.id_hash, endpoint, pushUserKey(admin)).first('n'));
    await DB.batch([DB.prepare(`DELETE FROM push_subs WHERE sess_hash=? OR (endpoint=? AND user_key=?)`).bind(admin.sess.id_hash, endpoint, pushUserKey(admin)),
      auditStmt(DB, ctx, actor, 'push.unsubscribe', null, null, { removed: n })]);
    return json({ ok: true, removed: n });
  }
  // ----- v13 BharatPe auto-check settings (owner only: not in STAFF_ROUTES, so staff and managers get 403). The token is write-only.
  if (path === '/bharatpe' && m === 'GET') return json({ ok: true, bharatpe: bpView(settings) });
  if (path === '/bharatpe' && m === 'POST') {
    if (!(await rateHit(DB, 'bp:save', 30, 3600e3))) bad('Too many changes. Please wait a while.', 429);
    const b = await readBody(req); const kv = {}; const after = {};
    if (b.merchant_id !== undefined) {
      const v = String(b.merchant_id ?? '').trim();
      if (v && !/^[A-Za-z0-9_-]{1,40}$/.test(v)) bad('Merchant ID looks wrong (only letters and numbers)');
      if (v !== (settings.bharatpe_merchant_id || '')) { kv.bharatpe_merchant_id = v; after.merchant_id = v || '(removed)'; }
    }
    if (b.token !== undefined && String(b.token ?? '').trim() !== '') {
      const v = String(b.token).trim().replace(/^token\s*:\s*/i, '');
      if (v.length < 16 || v.length > 4096 || !/^[\x21-\x7e]+$/.test(v)) bad('Token looks wrong. Copy only the value of the "token" header.');
      if (v !== (settings.bharatpe_token || '')) { kv.bharatpe_token = v; after.token = 'replaced'; }
    }
    if (!Object.keys(kv).length) return json({ ok: true, changed: [], bharatpe: bpView(settings) });
    // a new token / merchant ID starts fresh: no "expired" state, and the next expiry may alert again
    kv.bharatpe_state = ''; kv.bharatpe_state_at = ''; kv.bharatpe_alert_at = '0';
    await DB.batch([...Object.entries(kv).map(([k, v]) => bpSetStmt(DB, k, v)), auditStmt(DB, ctx, actor, 'bharatpe.save', null, null, after)]);
    bpMemo = { key: '', at: 0, list: null };
    return json({ ok: true, changed: Object.keys(after), bharatpe: bpView({ ...settings, ...kv }) });
  }
  if (path === '/bharatpe/toggle' && m === 'POST') {
    const b = await readBody(req); const en = b.enabled === true || b.enabled === '1';
    if (en && (!settings.bharatpe_merchant_id || !settings.bharatpe_token)) bad('Save the Merchant ID and token first');
    const was = on(settings.bharatpe_enabled);
    if (was !== en) await DB.batch([bpSetStmt(DB, 'bharatpe_enabled', en ? '1' : '0'), auditStmt(DB, ctx, actor, 'bharatpe.toggle', null, { enabled: was }, { enabled: en })]);
    return json({ ok: true, bharatpe: bpView({ ...settings, bharatpe_enabled: en ? '1' : '0' }) });
  }
  if (path === '/bharatpe/test' && m === 'POST') {
    if (!settings.bharatpe_merchant_id || !settings.bharatpe_token) bad('Save the Merchant ID and token first');
    if (!(await rateHit(DB, 'bp:test', 10, 3600e3))) bad('Too many tests. Please wait a while.', 429);
    const r = await bpFetchList(DB, settings, { useCache: false });
    const result = r.ok ? 'ok' : r.kind === 'expired' ? 'expired' : 'error';
    const count = r.ok ? r.list.length : 0;
    await bpNoteResult(DB, ctx, settings, r, { alert: false });
    const last = { at: nowIso(), result, count };
    await DB.batch([bpSetStmt(DB, 'bharatpe_last_test', JSON.stringify(last)), auditStmt(DB, ctx, actor, 'bharatpe.test', null, null, r.ok ? { result, count } : { result, detail: r.detail })]);
    return json({ ok: true, result, count, bharatpe: bpView({ ...settings, bharatpe_last_test: JSON.stringify(last) }) });
  }
  if (path === '/push/test' && m === 'POST') {
    if (!(await rateHit(DB, 'push:test', 20, 3600e3))) bad('Too many test alerts. Please wait a while.', 429);
    const subs = await pushTargets(DB, 'owner');
    const r = await sendPushTo(DB, subs, { title: 'B Pay: Test alert', body: 'Alerts are working on this phone ✓', tag: 'test-' + Date.now(), url: '/admin' }, ctx.origin);
    await audit(DB, ctx, actor, 'push.test', null, null, { devices: subs.length, ...r });
    return json({ ok: true, devices: subs.length, ...r });
  }
  if (path === '/staff' && m === 'GET') {
    const { results } = await DB.prepare(`SELECT s.*, (SELECT COUNT(*) FROM sess x WHERE x.kind='admin' AND x.method='staff' AND x.email=s.email AND x.expires_at>?) sessions FROM staff s ORDER BY s.active DESC, s.email`).bind(Date.now()).all();
    return json({ ok: true, staff: results, permissions: PERMISSION_TABLE, google_ready: !!firebaseConfig(settings) });
  }
  if (path === '/staff' && m === 'POST') {
    const b = await readBody(req);
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^\s@<>"']{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || email.length > 120) bad('Please enter the staff member\'s Google email (for example name@gmail.com)');
    if (email === ADMIN_EMAIL) bad('That is the owner account');
    const role = b.role === 'manager' ? 'manager' : b.role === 'staff' ? 'staff' : null; if (!role) bad('Choose Staff or Manager');
    const name = V.text(b.name, 60) || ''; if (/[<>]/.test(name)) bad('Name looks wrong');
    const ts = nowIso();
    try {
      await DB.batch([DB.prepare(`INSERT INTO staff (email,name,role,active,created_at,updated_at,created_by) VALUES (?,?,?,1,?,?,?)`).bind(email, name, role, ts, ts, actor),
        auditStmt(DB, ctx, actor, 'staff.add', email, null, { role, name })]);
    } catch (e) { if (/UNIQUE/i.test(String(e.message))) bad('This email is already in the staff list', 409); throw e; }
    return json({ ok: true });
  }
  const sm = /^\/staff\/(\d+)(?:\/(delete))?$/.exec(path);
  if (sm && m === 'POST') {
    const st = await DB.prepare(`SELECT * FROM staff WHERE id=?`).bind(Number(sm[1])).first(); if (!st) bad('Staff member not found', 404);
    const kill = DB.prepare(`DELETE FROM sess WHERE kind='admin' AND method='staff' AND email=?`).bind(st.email); // signed out at once
    const killPush = DB.prepare(`DELETE FROM push_subs WHERE user_key=?`).bind('staff:' + st.id); // and no more phone alerts
    if (sm[2] === 'delete') {
      await DB.batch([DB.prepare(`DELETE FROM staff WHERE id=?`).bind(st.id), kill, killPush, auditStmt(DB, ctx, actor, 'staff.remove', st.email, { role: st.role, active: st.active }, null)]);
      return json({ ok: true });
    }
    const b = await readBody(req);
    const role = b.role === undefined ? st.role : b.role === 'manager' ? 'manager' : b.role === 'staff' ? 'staff' : null; if (!role) bad('Choose Staff or Manager');
    const active = b.active === undefined ? st.active : b.active ? 1 : 0;
    const stmts = [DB.prepare(`UPDATE staff SET role=?, active=?, updated_at=? WHERE id=?`).bind(role, active, nowIso(), st.id),
      auditStmt(DB, ctx, actor, active ? (st.active ? 'staff.change' : 'staff.enable') : 'staff.disable', st.email, { role: st.role, active: st.active }, { role, active })];
    if (!active || role !== st.role) stmts.push(kill, killPush); // disabled or role changed: their sessions (and phone alerts) end now
    await DB.batch(stmts);
    return json({ ok: true });
  }

  // ----- dashboard + income
  // ----- v20 AI Team (owner only: not in STAFF_ROUTES, so staff and managers get 403; no session at all gets 404 like every /admin/api route)
  if (path.startsWith('/ai/')) return aiApi(req, env, url, ctx, admin, settings, actor);
  if (path === '/dashboard' && m === 'GET') {
    const today = istDate();
    const t = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) vol, COALESCE(SUM(earned),0) earned, COALESCE(SUM(cashback),0) cb FROM requests WHERE status='success' AND ${IST_DAY}=?`).bind(today).first();
    const cbk = await DB.prepare(`SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) inc, COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) exp FROM cashbook WHERE entry_date=?`).bind(today).first();
    const counts = await DB.prepare(`SELECT (SELECT COUNT(*) FROM customers) customers, (SELECT COUNT(*) FROM customers WHERE status='blocked') blocked, (SELECT COUNT(*) FROM requests WHERE status='pending') pending,
      (SELECT COUNT(*) FROM requests) total_requests, (SELECT COALESCE(SUM(balance),0) FROM customers) wallet_total, (SELECT COALESCE(SUM(on_hold),0) FROM customers) on_hold,
      (SELECT COUNT(*) FROM requests WHERE status='rejected' AND date(updated_at,'+330 minutes')=?) rejected_today`).bind(today).first();
    const start = istDate(new Date(Date.now() - 13 * 86400e3));
    const { results: days } = await DB.prepare(`SELECT ${IST_DAY} d, COUNT(*) n, SUM(amount) vol, SUM(earned) earned, SUM(cashback) cb FROM requests WHERE status='success' AND ${IST_DAY}>=? GROUP BY d ORDER BY d`).bind(start).all();
    const { results: recent } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id ORDER BY r.id DESC LIMIT 6`).all();
    return json({ ok: true, today: { date: today, count: t.n, volume: t.vol, earned: t.earned, cashback: t.cb, other_income: cbk.inc, expenses: cbk.exp, net: t.earned - t.cb + cbk.inc - cbk.exp },
      counts, days, recent, backup: backupReminder(settings), attention: await attentionList(DB) });
  }
  // ----- v17 dashboard tiles: the detail behind each number (owner only, read-only; not in STAFF_ROUTES, so staff and managers
  // get 403, and no session at all gets 404 like every /admin/api route). Totals use the SAME queries as /dashboard, so the
  // detail total always equals the tile. k = volume | commission | cashback (Done requests, IST day; days = 1, 7 or 30),
  // rejected (rejected today), wallet (customers' wallet credit), hold (money on hold).
  if (path === '/stats/detail' && m === 'GET') {
    const k = String(url.searchParams.get('k') || '');
    if (!['volume', 'commission', 'cashback', 'rejected', 'wallet', 'hold'].includes(k)) bad('Unknown tile', 400);
    const days = [1, 7, 30].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 1;
    const today = istDate(), from = istDate(new Date(Date.now() - (days - 1) * 86400e3));
    if (k === 'wallet' || k === 'hold') {
      const col = k === 'wallet' ? 'balance' : 'on_hold';
      const tot = await DB.prepare(`SELECT COALESCE(SUM(${col}),0) total, COUNT(CASE WHEN ${col}<>0 THEN 1 END) n FROM customers`).first();
      const { results } = await DB.prepare(`SELECT id,name,mobile,status,balance,on_hold FROM customers WHERE ${col}<>0 ORDER BY ${col} DESC, id DESC LIMIT 200`).all();
      return json({ ok: true, k, date: today, total: tot.total, count: tot.n, customers: results });
    }
    if (k === 'rejected') {
      const where = `r.status='rejected' AND date(r.updated_at,'+330 minutes')=?`;
      const tot = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(r.amount),0) total FROM requests r WHERE ${where}`).bind(today).first();
      const { results } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE ${where} ORDER BY r.updated_at DESC, r.id DESC LIMIT 200`).bind(today).all();
      return json({ ok: true, k, date: today, total: tot.total, count: tot.n, requests: results.map((r) => forRole(admin, r)) });
    }
    const IST_R = `date(r.done_at, '+330 minutes')`;
    const extra = k === 'cashback' ? ' AND r.cashback<>0' : '';
    const where = `r.status='success' AND ${IST_R}>=? AND ${IST_R}<=?${extra}`;
    const tot = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(r.amount),0) volume, COALESCE(SUM(r.earned),0) earned, COALESCE(SUM(r.cashback),0) cashback FROM requests r WHERE ${where}`).bind(from, today).first();
    const { results } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE ${where} ORDER BY r.done_at DESC, r.id DESC LIMIT 200`).bind(from, today).all();
    const total = k === 'volume' ? tot.volume : k === 'commission' ? tot.earned : tot.cashback;
    return json({ ok: true, k, days, from, date: today, total, count: tot.n, volume: tot.volume, earned: tot.earned, cashback: tot.cashback, requests: results.map((r) => forRole(admin, r)) });
  }
  // v22 Promo report (owner only; read-only)
  if (path === '/promo-report' && m === 'GET') {
    const [from, to] = promoPeriod(url);
    return json({ ok: true, ...(await promoReport(DB, from, to)) });
  }
  if (path === '/promo-report/uses' && m === 'GET') {
    const code = V.text(url.searchParams.get('code'), 40); if (!code) bad('Choose a promo code');
    const [from, to] = promoPeriod(url);
    return json({ ok: true, code, from, to, uses: await promoUses(DB, code, from, to) });
  }
  if (path === '/income' && m === 'GET') {
    const from = V.date(url.searchParams.get('from')) || istDate(), to = V.date(url.searchParams.get('to')) || istDate();
    if (from > to) bad('From date is after To date');
    return json({ ok: true, ...(await incomeReport(DB, from, to)) });
  }
  if (path === '/cashbook' && m === 'POST') {
    const b = await readBody(req);
    const kind = b.kind === 'income' ? 'income' : b.kind === 'expense' ? 'expense' : null;
    const amount = toPaise(b.amount); const date = V.date(b.date) || istDate(); const note = V.text(b.note, 120);
    if (!kind) bad('Choose + Income or − Expense');
    if (!amount || amount <= 0) bad('Enter a valid amount');
    if (!note) bad('Please write a short note');
    const r = await DB.prepare(`INSERT INTO cashbook (kind,amount,note,entry_date,created_at,created_by) VALUES (?,?,?,?,?,?)`).bind(kind, amount, note, date, nowIso(), actor).run();
    await audit(DB, ctx, actor, 'cashbook.add', `cashbook #${r.meta.last_row_id}`, null, { kind, amount, note, date });
    return json({ ok: true });
  }
  const cbd = /^\/cashbook\/(\d+)\/delete$/.exec(path);
  if (cbd && m === 'POST') {
    const row = await DB.prepare(`SELECT * FROM cashbook WHERE id=?`).bind(Number(cbd[1])).first();
    if (!row) bad('Entry not found', 404);
    await DB.batch([DB.prepare(`DELETE FROM cashbook WHERE id=?`).bind(row.id), auditStmt(DB, ctx, actor, 'cashbook.delete', `cashbook #${row.id}`, row, null)]);
    return json({ ok: true });
  }

  // ----- customers
  if (path === '/customers' && m === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 40);
    const tag = TAGS.includes(url.searchParams.get('tag')) ? url.searchParams.get('tag') : '';
    const where = [], args = [];
    if (q) { where.push('(c.name LIKE ? OR c.mobile LIKE ? OR c.email LIKE ?)'); args.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    if (tag) { where.push(`(',' || n.tags || ',') LIKE ?`); args.push('%,' + tag + ',%'); }
    const { results } = await DB.prepare(`SELECT c.id,c.name,c.mobile,c.email,c.dob,c.balance,c.on_hold,c.status,c.created_at,c.last_login_at,(c.firebase_uid IS NOT NULL) firebase,c.mobile_verified,c.deleted_at,
      (SELECT COUNT(*) FROM requests WHERE customer_id=c.id) requests, (SELECT COALESCE(SUM(amount),0) FROM requests WHERE customer_id=c.id AND status='success') volume, COALESCE(n.tags,'') tags
      FROM customers c LEFT JOIN customer_notes n ON n.customer_id=c.id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.id DESC LIMIT 100`).bind(...args).all();
    return json({ ok: true, customers: results.map((c) => ({ ...c, tags: c.tags ? c.tags.split(',') : [] })), tags: TAGS });
  }
  const cn = /^\/customers\/(\d+)\/notes$/.exec(path);
  if (cn && m === 'POST') {
    // owner only (not in STAFF_ROUTES): a private note and tags; customers never see these
    const c = await DB.prepare(`SELECT id, name FROM customers WHERE id=?`).bind(Number(cn[1])).first(); if (!c) bad('Customer not found', 404);
    const b = await readBody(req);
    const note = String(b.note ?? '').replace(/\r/g, '').trim(); if (note.length > 1000) bad('Note is too long (max 1000 characters)');
    const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).map(String))]; if (tags.some((t) => !TAGS.includes(t))) bad('Tags can be Regular, VIP or Watch');
    const before = await DB.prepare(`SELECT note, tags FROM customer_notes WHERE customer_id=?`).bind(c.id).first();
    const ts = nowIso();
    await DB.batch([DB.prepare(`INSERT INTO customer_notes (customer_id,note,tags,updated_at,updated_by) VALUES (?,?,?,?,?) ON CONFLICT(customer_id) DO UPDATE SET note=excluded.note, tags=excluded.tags, updated_at=excluded.updated_at, updated_by=excluded.updated_by`)
      .bind(c.id, note, tags.join(','), ts, actor), auditStmt(DB, ctx, actor, 'customer.notes', `customer #${c.id}`, before || null, { note, tags: tags.join(',') })]);
    return json({ ok: true, notes: { note, tags } });
  }
  const cq = /^\/customers\/(\d+)(?:\/(block|wallet|delete))?$/.exec(path);
  if (cq) {
    const c = await DB.prepare(`SELECT id,name,mobile,email,dob,balance,on_hold,status,created_at,last_login_at,(firebase_uid IS NOT NULL) firebase,mobile_verified,deleted_at FROM customers WHERE id=?`).bind(Number(cq[1])).first();
    if (!c) bad('Customer not found', 404);
    if (!cq[2] && m === 'GET') {
      const { results: tx } = await DB.prepare(`SELECT kind,amount,balance_after,ref,note,by,created_at FROM wallet_tx WHERE customer_id=? ORDER BY id DESC LIMIT 50`).bind(c.id).all();
      const { results: reqs } = await DB.prepare(`SELECT ${REQ_ADMIN} FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.customer_id=? ORDER BY r.id DESC LIMIT 30`).bind(c.id).all();
      const notes = await DB.prepare(`SELECT note, tags, updated_at, updated_by FROM customer_notes WHERE customer_id=?`).bind(c.id).first();
      const cn = notes ? { ...notes, tags: notes.tags ? notes.tags.split(',') : [] } : { note: '', tags: [] };
      if (!isOwner) delete cn.note; // the private note is the owner's; managers see the tags only
      return json({ ok: true, customer: c, wallet_tx: tx, requests: reqs.map((r) => forRole(admin, r)), notes: cn });
    }
    if (cq[2] === 'delete' && m === 'POST') {
      // Only an unused account can be deleted (a test or duplicate sign-up): no requests, top-ups or wallet history, and ₹0.
      const used = Number(await DB.prepare(`SELECT (SELECT COUNT(*) FROM requests WHERE customer_id=?) + (SELECT COUNT(*) FROM topups WHERE customer_id=?) + (SELECT COUNT(*) FROM wallet_tx WHERE customer_id=?) n`).bind(c.id, c.id, c.id).first('n'));
      if (used || c.balance || c.on_hold) bad('This customer has requests or wallet history, so it cannot be deleted. You can block it instead.', 409);
      await DB.batch([
        DB.prepare(`DELETE FROM sess WHERE kind='customer' AND subject_id=?`).bind(c.id),
        DB.prepare(`DELETE FROM saved_numbers WHERE customer_id=?`).bind(c.id),
        DB.prepare(`DELETE FROM customer_notes WHERE customer_id=?`).bind(c.id),
        DB.prepare(`DELETE FROM customers WHERE id=? AND balance=0 AND on_hold=0`).bind(c.id),
        auditStmt(DB, ctx, actor, 'customer.delete', `customer #${c.id}`, { name: c.name, mobile: c.mobile, email: c.email, dob: c.dob, google: !!c.firebase }, null),
      ]);
      return json({ ok: true });
    }
    if (cq[2] === 'block' && m === 'POST') {
      const b = await readBody(req);
      const status = b.blocked === true ? 'blocked' : 'active';
      if (c.deleted_at && status === 'active') bad('This account was deleted at the customer\'s request and cannot be turned back on.', 409);
      const stmts = [DB.prepare(`UPDATE customers SET status=? WHERE id=?`).bind(status, c.id), auditStmt(DB, ctx, actor, status === 'blocked' ? 'customer.block' : 'customer.unblock', `customer #${c.id}`, { status: c.status }, { status, reason: V.text(b.reason, 120) })];
      if (status === 'blocked') stmts.push(DB.prepare(`DELETE FROM sess WHERE kind='customer' AND subject_id=?`).bind(c.id));
      await DB.batch(stmts);
      return json({ ok: true });
    }
    if (cq[2] === 'wallet' && m === 'POST') {
      const b = await readBody(req);
      const kind = b.kind === 'add' ? 'admin_add' : b.kind === 'deduct' ? 'admin_deduct' : null;
      const amount = toPaise(b.amount); const reason = V.text(b.reason, 120);
      if (!kind) bad('Choose add or deduct');
      if (!amount || amount <= 0 || amount > 10000000) bad('Enter a valid amount');
      if (!reason) bad('Please write a reason');
      const signed = kind === 'admin_add' ? amount : -amount; const ts = nowIso();
      try {
        await DB.batch([
          // For a deduct the WHERE refuses to touch money that is on hold; the CHECK constraints refuse a negative balance.
          DB.prepare(`UPDATE customers SET balance = balance + ? WHERE id=? AND (? > 0 OR balance - on_hold >= ?)`).bind(signed, c.id, signed, amount),
          DB.prepare(`INSERT INTO wallet_tx (customer_id,kind,amount,balance_after,ref,note,by,created_at) SELECT ?,?,?,(SELECT balance FROM customers WHERE id=?),NULL,?,?,? WHERE changes() = 1`).bind(c.id, kind, signed, c.id, reason, actor, ts),
          DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) SELECT ?,?,?,?,?,(SELECT json_object('balance', balance, 'change', ?, 'reason', ?) FROM customers WHERE id=?),?,? WHERE changes() = 1`)
            .bind(ts, actor, 'customer.wallet.' + (kind === 'admin_add' ? 'add' : 'deduct'), `customer #${c.id}`, trimJson({ balance: c.balance, on_hold: c.on_hold }), signed, reason, c.id, ctx.ip, ctx.ua),
        ]);
      } catch (e) { if (/CHECK/i.test(String(e.message))) bad('Not enough balance. A balance can never go negative.', 409); throw e; }
      const after = await DB.prepare(`SELECT balance,on_hold FROM customers WHERE id=?`).bind(c.id).first();
      if (after.balance === c.balance) bad(`Not enough available balance (available ${fmtR(c.balance - c.on_hold)}). A balance can never go negative.`, 409);
      return json({ ok: true, balance: after.balance, on_hold: after.on_hold });
    }
  }

  // ----- services, operators (rates), plans, offers
  if (path === '/catalog' && m === 'GET') {
    const { results: plans } = await DB.prepare(`SELECT * FROM plans ORDER BY operator_code, circle, category, sort, price`).all();
    const { results: offers } = await DB.prepare(`SELECT * FROM offers ORDER BY sort, id DESC`).all();
    const operators = await operatorsList(DB, true);
    // a manager uses this for Plans only: no commission / cashback rates, no offer cards
    if (!isOwner) return json({ ok: true, services: await servicesList(DB, true), operators: operators.map(({ code, name, category, enabled }) => ({ code, name, category, enabled })), plans, offers: [], circles: CIRCLES });
    return json({ ok: true, services: await servicesList(DB, true), operators, plans, offers, circles: CIRCLES });
  }
  if (path === '/services' && m === 'POST') {
    const b = await readBody(req);
    const key = V.key(b.key); if (!key) bad('Service key: 2–24 small letters/numbers, starting with a letter');
    const name = V.text(b.name, 40); if (name.length < 2) bad('Enter a service name');
    const icon = ['phone', 'receipt', 'dish', 'bolt', 'wifi', 'flame', 'drop', 'car', 'gift', 'star', 'tv', 'card', 'shield', 'home'].includes(b.icon) ? b.icon : 'star';
    const category = V.key(b.category) || key;
    const label = V.text(b.account_label, 50) || 'Account number';
    const before = await DB.prepare(`SELECT * FROM services WHERE key=?`).bind(key).first();
    const after = { key, name, icon, category: before ? before.category : category, account_label: label, hint: V.text(b.hint, 120), enabled: b.enabled === false ? 0 : 1, sort: V.int(b.sort ?? (before ? before.sort : 50), 0, 999) ?? 50 };
    await DB.batch([
      DB.prepare(`INSERT INTO services (key,name,icon,category,account_label,hint,enabled,sort) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET name=excluded.name, icon=excluded.icon, account_label=excluded.account_label, hint=excluded.hint, enabled=excluded.enabled, sort=excluded.sort`)
        .bind(after.key, after.name, after.icon, after.category, after.account_label, after.hint, after.enabled, after.sort),
      auditStmt(DB, ctx, actor, before ? 'service.update' : 'service.add', `service ${key}`, before, after),
    ]);
    return json({ ok: true });
  }
  if (path === '/operators' && m === 'POST') {
    const b = await readBody(req);
    const code = V.code(b.code); if (!code) bad('Operator code: 2–16 capital letters/numbers');
    const before = await DB.prepare(`SELECT * FROM operators WHERE code=?`).bind(code).first();
    const name = b.name === undefined && before ? before.name : V.text(b.name, 60);
    if (!name || name.length < 2) bad('Enter the operator / biller name');
    const category = before ? before.category : V.key(b.category);
    if (!category || !(await DB.prepare(`SELECT key FROM services WHERE category=?`).bind(category).first())) bad('Choose a service for this operator');
    const pick = (k, d) => (b[k] === undefined ? d : b[k]);
    const commission = V.rate(pick('commission', before ? before.commission : 0)), cust = V.rate(pick('cust_comm', before ? before.cust_comm : 0));
    const commType = pick('comm_type', before ? before.comm_type : 'pct') === 'flat' ? 'flat' : 'pct', custType = pick('cust_type', before ? before.cust_type : 'pct') === 'flat' ? 'flat' : 'pct';
    if (commission === null || cust === null) bad('Rates must be numbers of 0 or more');
    if ((commType === 'pct' && commission > 100) || (custType === 'pct' && cust > 100)) bad('A % rate cannot be more than 100');
    const after = { code, name, category, region: V.text(pick('region', before ? before.region : ''), 40), enabled: pick('enabled', before ? !!before.enabled : true) === false ? 0 : 1,
      commission, comm_type: commType, cust_comm: cust, cust_type: custType, sort: V.int(pick('sort', before ? before.sort : 100), 0, 9999) ?? 100 };
    await DB.batch([
      DB.prepare(`INSERT INTO operators (code,name,category,region,enabled,commission,comm_type,cust_comm,cust_type,sort) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(code) DO UPDATE SET name=excluded.name, region=excluded.region, enabled=excluded.enabled, commission=excluded.commission, comm_type=excluded.comm_type, cust_comm=excluded.cust_comm, cust_type=excluded.cust_type, sort=excluded.sort`)
        .bind(after.code, after.name, after.category, after.region, after.enabled, after.commission, after.comm_type, after.cust_comm, after.cust_type, after.sort),
      auditStmt(DB, ctx, actor, before ? 'operator.update' : 'operator.add', `operator ${code}`, before, after),
    ]);
    return json({ ok: true });
  }
  if (path === '/plans' && m === 'POST') {
    const b = await readBody(req);
    const id = b.id ? V.int(b.id, 1, 1e9) : null;
    const before = id ? await DB.prepare(`SELECT * FROM plans WHERE id=?`).bind(id).first() : null;
    if (id && !before) bad('Plan not found', 404);
    const op = await DB.prepare(`SELECT code FROM operators WHERE code=?`).bind(V.code(b.operator_code) || '').first();
    if (!op) bad('Choose an operator');
    const circle = String(b.circle || ''); if (circle && !CIRCLES.includes(circle)) bad('Choose a valid circle (or All circles)');
    const category = ['popular', 'data', 'talktime', 'other'].includes(b.category) ? b.category : 'popular';
    const price = toPaise(b.price); if (!price || price <= 0) bad('Enter the plan price');
    const after = { operator_code: op.code, circle, category, price, validity: V.text(b.validity, 40), data: V.text(b.data, 40), benefits: V.text(b.benefits, 160), enabled: b.enabled === false ? 0 : 1, sort: V.int(b.sort ?? 0, 0, 9999) ?? 0 };
    const ts = nowIso();
    if (before) {
      await DB.batch([DB.prepare(`UPDATE plans SET operator_code=?,circle=?,category=?,price=?,validity=?,data=?,benefits=?,enabled=?,sort=?,updated_at=? WHERE id=?`).bind(after.operator_code, after.circle, after.category, after.price, after.validity, after.data, after.benefits, after.enabled, after.sort, ts, id),
        auditStmt(DB, ctx, actor, 'plan.update', `plan #${id}`, before, after)]);
    } else {
      const r = await DB.prepare(`INSERT INTO plans (operator_code,circle,category,price,validity,data,benefits,enabled,sort,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(after.operator_code, after.circle, after.category, after.price, after.validity, after.data, after.benefits, after.enabled, after.sort, ts, ts).run();
      await audit(DB, ctx, actor, 'plan.add', `plan #${r.meta.last_row_id}`, null, after);
    }
    return json({ ok: true });
  }
  const pd = /^\/(plans|offers)\/(\d+)\/delete$/.exec(path);
  if (pd && m === 'POST') {
    const row = await DB.prepare(`SELECT * FROM ${pd[1]} WHERE id=?`).bind(Number(pd[2])).first();
    if (!row) bad('Not found', 404);
    await DB.batch([DB.prepare(`DELETE FROM ${pd[1]} WHERE id=?`).bind(row.id), auditStmt(DB, ctx, actor, pd[1].slice(0, -1) + '.delete', `${pd[1].slice(0, -1)} #${row.id}`, row, null)]);
    return json({ ok: true });
  }
  if (path === '/offers' && m === 'POST') {
    const b = await readBody(req);
    const id = b.id ? V.int(b.id, 1, 1e9) : null;
    const before = id ? await DB.prepare(`SELECT * FROM offers WHERE id=?`).bind(id).first() : null;
    if (id && !before) bad('Offer not found', 404);
    const title = V.text(b.title, 60); if (title.length < 2) bad('Enter an offer title');
    const svc = b.service_key ? await DB.prepare(`SELECT key FROM services WHERE key=?`).bind(V.key(b.service_key) || '').first() : null;
    const after = { title, subtitle: V.text(b.subtitle, 120), color: ['indigo', 'green', 'orange', 'pink', 'blue', 'dark'].includes(b.color) ? b.color : 'indigo', service_key: svc ? svc.key : null, active: b.active === false ? 0 : 1, sort: V.int(b.sort ?? 0, 0, 999) ?? 0 };
    if (before) await DB.batch([DB.prepare(`UPDATE offers SET title=?,subtitle=?,color=?,service_key=?,active=?,sort=? WHERE id=?`).bind(after.title, after.subtitle, after.color, after.service_key, after.active, after.sort, id), auditStmt(DB, ctx, actor, 'offer.update', `offer #${id}`, before, after)]);
    else { const r = await DB.prepare(`INSERT INTO offers (title,subtitle,color,service_key,active,sort,created_at) VALUES (?,?,?,?,?,?,?)`).bind(after.title, after.subtitle, after.color, after.service_key, after.active, after.sort, nowIso()).run(); await audit(DB, ctx, actor, 'offer.add', `offer #${r.meta.last_row_id}`, null, after); }
    return json({ ok: true });
  }

  // ----- settings
  if (path === '/settings' && m === 'GET') {
    const out = {}; for (const k of [...EDITABLE_SETTINGS, ...SECURITY_SETTINGS]) out[k] = settings[k] ?? '';
    out.upi_qr = settings.upi_qr ? 'set' : '';
    out.firebase_builtin = settings.__fb_builtin ? '1' : '';
    return json({ ok: true, settings: out, session_method: admin.method, session_remembered: !!(admin.sess && admin.sess.remembered), backup: backupReminder(settings) });
  }
  if (path === '/settings' && m === 'POST') {
    const b = await readBody(req); const changes = {}; const before = {};
    for (const k of EDITABLE_SETTINGS) {
      if (b[k] === undefined) continue;
      let v = b[k];
      if (['shop_closed', 'pay_upi_link', 'pay_qr', 'pay_copy_upi', 'pay_custom_link', 'allow_wallet_use', 'add_money_enabled'].includes(k)) v = v === true || v === '1' ? '1' : '0';
      else if (k === 'cashback_cap') { v = String(v ?? '').trim(); if (v && toPaise(v) === null) bad('Cashback limit must be a number like 50, or empty'); v = v ? String(toPaise(v) / 100) : ''; }
      else if (['min_amount', 'max_amount', 'min_add', 'max_add'].includes(k)) { if (!toPaise(v)) bad('Amounts must be numbers like 10 or 5000'); v = String(Number(v)); }
      else if (k === 'upi_id') { v = String(v).trim(); if (v && !V.upi(v)) bad('UPI ID looks wrong (example: name@bank)'); }
      else if (k === 'custom_pay_link') { const u = V.url(v); if (u === null) bad('Payment link must start with https://'); v = u; }
      else if (k === 'upi_qr') { v = String(v); if (v && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) bad('QR must be a PNG, JPG or WEBP image'); if (v.length > 900000) bad('QR image is too big (keep it under 600 KB)'); }
      else if (TEMPLATE_KEYS.includes(k)) { v = V.text(v, TEMPLATE_MAX + 200); if (v.length > TEMPLATE_MAX) bad(`Message templates can be at most ${TEMPLATE_MAX} characters`); if (!v) bad('A message template cannot be empty'); }
      else if (['support_phone', 'support_whatsapp'].includes(k)) { v = String(v).trim(); if (v && !V.mobile(v)) bad('Phone numbers must be 10-digit Indian mobile numbers'); v = v ? V.mobile(v) : ''; }
      else v = V.text(v, k === 'announcement' ? 200 : 80);
      if ((settings[k] ?? '') === v) continue;
      changes[k] = v; before[k] = k === 'upi_qr' ? (settings[k] ? '(image)' : '') : settings[k];
    }
    const nmin = toPaise(changes.min_amount ?? settings.min_amount), nmax = toPaise(changes.max_amount ?? settings.max_amount);
    if (nmin && nmax && nmin > nmax) bad('Minimum amount cannot be more than maximum');
    const keys = Object.keys(changes);
    if (keys.length) {
      const shown = {}; for (const k of keys) shown[k] = k === 'upi_qr' ? (changes[k] ? '(new image)' : '(removed)') : changes[k];
      await DB.batch([...keys.map((k) => DB.prepare(`INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(k, changes[k])), auditStmt(DB, ctx, actor, 'settings.update', keys.join(','), before, shown)]);
    }
    return json({ ok: true, changed: keys });
  }
  if (path === '/security' && m === 'POST') {
    const b = await readBody(req); const changes = {};
    const googleSession = admin.method === 'google' && String(admin.email || '').toLowerCase() === ADMIN_EMAIL;
    const FB_RULES = {
      firebase_api_key: [/^AIza[0-9A-Za-z_-]{30,45}$/, 'Firebase apiKey looks wrong (it starts with AIza)'],
      firebase_auth_domain: [/^([a-z0-9-]+\.(firebaseapp\.com|web\.app)|bpay\.sites\.tab\.bot)$/, 'authDomain should look like your-project.firebaseapp.com'],
      firebase_project_id: [/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, 'projectId looks wrong (small letters, numbers and dashes)'],
      firebase_app_id: [/^1:\d{6,20}:web:[0-9a-f]{6,40}$/, 'appId looks wrong (like 1:1234567890:web:abc123…)'],
    };
    const fbTouched = FIREBASE_KEYS.some((k) => b[k] !== undefined);
    if (fbTouched) {
      if (on(settings.admin_password_login_disabled) && !googleSession) bad('Sign in with Google as ' + ADMIN_EMAIL + ' to change this', 403);
      for (const k of FIREBASE_KEYS) {
        if (b[k] === undefined) continue;
        const v = String(b[k]).trim();
        if (v && !FB_RULES[k][0].test(v)) bad(FB_RULES[k][1]);
        changes[k] = v;
      }
      const merged = { ...settings, ...changes };
      if (!firebaseConfig(merged) && on(settings.admin_password_login_disabled)) bad('Turn admin password login back on before removing the Firebase settings');
    }
    if (b.phone_otp_enabled !== undefined) changes.phone_otp_enabled = b.phone_otp_enabled === true ? '1' : '0';
    if (b.customer_password_login !== undefined) {
      const v = b.customer_password_login === true ? '1' : '0';
      if (v === '0' && !firebaseConfig({ ...settings, ...changes })) bad('Set up Firebase sign-in first, or customers could not log in at all');
      changes.customer_password_login = v;
    }
    if (b.admin_password_login_disabled !== undefined) {
      if (!googleSession || !firebaseConfig(settings)) bad('Only a session signed in with Google as ' + ADMIN_EMAIL + ' can change this switch', 403);
      changes.admin_password_login_disabled = b.admin_password_login_disabled === true ? '1' : '0';
    }
    const keys = Object.keys(changes).filter((k) => (settings[k] ?? '') !== changes[k]);
    if (keys.length) {
      const before = {}; for (const k of keys) before[k] = settings[k];
      const stmts = keys.map((k) => DB.prepare(`INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(k, changes[k]));
      if (changes.admin_password_login_disabled === '1') stmts.push(DB.prepare(`DELETE FROM sess WHERE kind='admin' AND method<>'google'`), DB.prepare(`DELETE FROM push_subs WHERE sess_hash NOT IN (SELECT id_hash FROM sess WHERE kind='admin')`));
      if (changes.customer_password_login === '0') stmts.push(DB.prepare(`DELETE FROM sess WHERE kind='customer' AND method='password'`));
      stmts.push(auditStmt(DB, ctx, actor, 'security.update', keys.join(','), before, Object.fromEntries(keys.map((k) => [k, changes[k]]))));
      await DB.batch(stmts);
    }
    return json({ ok: true, changed: keys });
  }

  // ----- audit log (read only — there is no delete)
  if (path === '/audit' && m === 'GET') {
    const before = V.int(url.searchParams.get('before') || 0, 1, 1e12); const q = String(url.searchParams.get('q') || '').trim().slice(0, 40);
    const where = []; const args = [];
    if (before) { where.push('id<?'); args.push(before); }
    if (q) { where.push('(action LIKE ? OR actor LIKE ? OR target LIKE ?)'); args.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const { results } = await DB.prepare(`SELECT * FROM audit ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 100`).bind(...args).all();
    return json({ ok: true, entries: results });
  }

  // ----- backup / restore / reset
  if (path === '/backup/full' && m === 'GET') {
    // v24: ?shareable=1 = the same backup with customer password hashes removed (to keep or share outside; it cannot be restored).
    const shareable = url.searchParams.get('shareable') === '1';
    const full = await makeBackup(DB);
    const bk = shareable ? shareableBackup(full) : full;
    const ts = nowIso();
    // The weekly reminder counts only the owner's own full downloads (not the temporary maintenance key, not the shareable copy).
    const stmts = [auditStmt(DB, ctx, actor, shareable ? 'backup.shareable.download' : 'backup.full.download', null, null, { counts: bk.counts })];
    if (admin.method !== 'maint' && !shareable) stmts.unshift(DB.prepare(`INSERT INTO settings (k,v) VALUES ('last_full_backup_at', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`).bind(ts));
    await DB.batch(stmts);
    return download(JSON.stringify(bk, null, 1), `bagbul-pay-${shareable ? 'shareable' : 'full'}-backup-${istDate()}.json`, 'application/json; charset=utf-8');
  }

  // ----- v24 customer "Delete my account / data" requests (owner only; listed in OWNER_ONLY_ROUTES)
  if (path === '/delete-requests' && m === 'GET') {
    const { results } = await DB.prepare(`SELECT d.id, d.customer_id, d.reason, d.status, d.created_at, d.done_at, d.done_by, d.note, c.name, c.mobile, c.balance, c.on_hold, c.deleted_at,
        (SELECT COUNT(*) FROM requests WHERE customer_id=d.customer_id AND status='pending') pending_requests,
        (SELECT COUNT(*) FROM topups WHERE customer_id=d.customer_id AND status='pending') pending_topups
      FROM delete_requests d LEFT JOIN customers c ON c.id=d.customer_id ORDER BY (d.status='pending') DESC, d.id DESC LIMIT 100`).all();
    return json({ ok: true, requests: results });
  }
  const drm = /^\/delete-requests\/(\d+)\/(complete|reject)$/.exec(path);
  if (drm && m === 'POST') {
    const b = await readBody(req);
    const d = await DB.prepare(`SELECT * FROM delete_requests WHERE id=?`).bind(Number(drm[1])).first(); if (!d) bad('Request not found', 404);
    if (d.status !== 'pending') bad('This request is already ' + d.status, 409);
    const note = String(b.note || '').trim().slice(0, 300) || null;
    if (drm[2] === 'reject') {
      await DB.batch([DB.prepare(`UPDATE delete_requests SET status='rejected', done_at=?, done_by=?, note=? WHERE id=? AND status='pending'`).bind(nowIso(), actor, note, d.id),
        auditStmt(DB, ctx, actor, 'customer.delete.reject', `customer #${d.customer_id}`, null, { note })]);
      return json({ ok: true });
    }
    if (String(b.confirm || '').trim().toUpperCase() !== 'DELETE') bad('Type DELETE to confirm');
    const c = await DB.prepare(`SELECT * FROM customers WHERE id=?`).bind(d.customer_id).first(); if (!c) bad('Customer not found', 404);
    // Wallet rules stay as they are: money is never written off here. Settle the wallet and pending items first.
    if (c.balance > 0 || c.on_hold > 0) bad(`This customer still has ₹${(c.balance / 100).toFixed(2)} in the wallet. Pay it back and deduct it in Customers → Wallet first.`, 409);
    if (await DB.prepare(`SELECT id FROM requests WHERE customer_id=? AND status='pending'`).bind(c.id).first()) bad('This customer has a pending request. Finish it (Done or Reject) first.', 409);
    if (await DB.prepare(`SELECT id FROM topups WHERE customer_id=? AND status='pending'`).bind(c.id).first()) bad('This customer has a pending add-money. Approve or reject it first.', 409);
    const ts = nowIso();
    await DB.batch([
      // Profile anonymised and login removed. Requests, UTRs, add-money, wallet history, promo uses and tickets are KEPT (accounting
      // and dispute records), now linked only to "Deleted customer #id". The number can sign up again as a new, empty account.
      DB.prepare(`UPDATE customers SET name=?, mobile=NULL, email=NULL, dob=NULL, phone=NULL, firebase_uid=NULL, pass_hash=NULL, salt=NULL, pw_iter=NULL, lang=NULL, mobile_verified=0, status='blocked', deleted_at=? WHERE id=? AND balance=0 AND on_hold=0`).bind('Deleted customer #' + c.id, ts, c.id),
      DB.prepare(`DELETE FROM saved_numbers WHERE customer_id=?`).bind(c.id),
      DB.prepare(`DELETE FROM customer_notes WHERE customer_id=?`).bind(c.id),
      DB.prepare(`DELETE FROM sess WHERE kind='customer' AND subject_id=?`).bind(c.id),
      DB.prepare(`UPDATE delete_requests SET status='done', done_at=?, done_by=?, note=? WHERE id=? AND status='pending'`).bind(ts, actor, note, d.id),
      auditStmt(DB, ctx, actor, 'customer.delete.complete', `customer #${c.id}`, { name: c.name, mobile: maskMobile(c.mobile) }, { anonymised: true, kept: 'requests, UTRs, add-money, wallet history, promo uses, tickets' }),
    ]);
    return json({ ok: true });
  }
  const csvm = /^\/backup\/csv\/([a-z_]+)$/.exec(path);
  if (csvm && m === 'GET') {
    const out = await exportCsv(DB, csvm[1], url, settings);
    if (!out) return fail('Unknown export', 404);
    const day = csvm[1] === 'closeday' ? (V.date(url.searchParams.get('date')) || istDate()) : null;
    await audit(DB, ctx, actor, csvm[1] === 'closeday' ? 'closeday.download' : 'backup.csv.download', csvm[1], null, day ? { date: day } : null);
    return download(out, `bagbul-pay-${csvm[1] === 'closeday' ? 'closing-' + day : csvm[1] + '-' + istDate()}.csv`, 'text/csv; charset=utf-8');
  }
  if (path === '/restore' && m === 'POST') {
    const b = await readBody(req);
    if (String(b.confirm || '').trim() !== 'RESTORE') bad('Type RESTORE to confirm');
    const counts = await restoreBackup(DB, b.backup);
    await DB.batch([DB.prepare(`DELETE FROM sess WHERE kind='customer'`), auditStmt(DB, ctx, actor, 'backup.restore', null, null, { counts })]);
    return json({ ok: true, counts });
  }
  if (path === '/reset' && m === 'POST') {
    const b = await readBody(req);
    if (String(b.confirm || '').trim() !== 'DELETE ALL') bad('Type DELETE ALL to confirm');
    const before = await tableCounts(DB);
    await DB.batch([...RESET_TABLES.map((t) => DB.prepare(`DELETE FROM ${t}`)), DB.prepare(`DELETE FROM sess WHERE kind='customer'`), DB.prepare(`DELETE FROM rate`), DB.prepare(`DELETE FROM guard WHERE k LIKE 'c:%'`),
      auditStmt(DB, ctx, actor, 'data.reset', null, before, { kept: 'admin, settings (incl. message templates and provider settings), services, operators, plans, offers, audit log', deleted_also: 'support tickets, provider balance history, promo code uses, customer notes and tags (promo codes, happy hours and staff accounts are kept)' })]);
    return json({ ok: true, deleted: before });
  }
  // ----- weekly backups + backup key for Tab (owner only: not in STAFF_ROUTES, so staff and managers were refused above)
  if (path === '/backup/snapshots' || path.startsWith('/backup/snapshots/')) return snapshotApi(req, env, ctx, actor, path, m, url);
  if (path === '/backup-key' || path.startsWith('/backup-key/')) return backupKeyApi(req, env, ctx, actor, path, m);
  return fail('Not found', 404);
}
const signedPaise = (v) => { const s = String(v ?? '').trim(); const neg = s.startsWith('-') || s.startsWith('−'); const p = toPaise(neg ? s.slice(1) : s); return p === null ? null : neg ? -p : p; };

// ---------------------------------------------------------------- income
async function incomeReport(DB, from, to) {
  const s = await DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) vol, COALESCE(SUM(earned),0) earned, COALESCE(SUM(cashback),0) cb FROM requests WHERE status='success' AND ${IST_DAY} BETWEEN ? AND ?`).bind(from, to).first();
  const c = await DB.prepare(`SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount END),0) inc, COALESCE(SUM(CASE WHEN kind='expense' THEN amount END),0) exp FROM cashbook WHERE entry_date BETWEEN ? AND ?`).bind(from, to).first();
  const { results: daysR } = await DB.prepare(`SELECT ${IST_DAY} d, COUNT(*) n, SUM(amount) vol, SUM(earned) earned, SUM(cashback) cb FROM requests WHERE status='success' AND ${IST_DAY} BETWEEN ? AND ? GROUP BY d`).bind(from, to).all();
  const { results: daysC } = await DB.prepare(`SELECT entry_date d, SUM(CASE WHEN kind='income' THEN amount ELSE 0 END) inc, SUM(CASE WHEN kind='expense' THEN amount ELSE 0 END) exp FROM cashbook WHERE entry_date BETWEEN ? AND ? GROUP BY d`).bind(from, to).all();
  const map = {};
  for (const r of daysR) map[r.d] = { date: r.d, count: r.n, volume: r.vol, earned: r.earned, cashback: r.cb, other_income: 0, expenses: 0 };
  for (const r of daysC) { map[r.d] = map[r.d] || { date: r.d, count: 0, volume: 0, earned: 0, cashback: 0, other_income: 0, expenses: 0 }; map[r.d].other_income = r.inc; map[r.d].expenses = r.exp; }
  const days = Object.values(map).sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ ...d, net: d.earned - d.cashback + d.other_income - d.expenses }));
  const { results: ops } = await DB.prepare(`SELECT operator_name name, service_name service, COUNT(*) n, SUM(amount) vol, SUM(earned) earned, SUM(cashback) cb FROM requests WHERE status='success' AND ${IST_DAY} BETWEEN ? AND ? GROUP BY operator_code ORDER BY vol DESC`).bind(from, to).all();
  const { results: entries } = await DB.prepare(`SELECT * FROM cashbook WHERE entry_date BETWEEN ? AND ? ORDER BY entry_date DESC, id DESC LIMIT 200`).bind(from, to).all();
  return { from, to, totals: { count: s.n, volume: s.vol, earned: s.earned, cashback: s.cb, other_income: c.inc, expenses: c.exp, net: s.earned - s.cb + c.inc - c.exp },
    days, operators: ops.map((o) => ({ ...o, profit: o.earned - o.cb })), entries };
}

// v22 Promo report ("promo hisab"), read-only. One row per promo code for a period (IST dates; "All" = from 2000-01-01).
// Only requests that reached Done count. Promo cost of a Done request = the cashback actually credited at Done, counted up to the
// promo's own share: MIN(requests.cashback, requests.promo_cashback). Since v11 a promo request gets ONLY the promo cashback, so this is
// the whole cashback; the MIN only matters for old stacked requests. There is no price discount in B Pay: a promo gives wallet cashback.
// Done requests are dated by done_at, rejected ones by updated_at (when rejected), pending ones by created_at — all in India time.
const PROMO_COST = `MIN(r.cashback, r.promo_cashback)`;
const PROMO_IN = (from, to) => [`((r.status='success' AND date(r.done_at,'+330 minutes') BETWEEN ? AND ?) OR (r.status='rejected' AND date(r.updated_at,'+330 minutes') BETWEEN ? AND ?) OR (r.status='pending' AND date(r.created_at,'+330 minutes') BETWEEN ? AND ?))`, [from, to, from, to, from, to]];
const maskCust = (name, mobile) => { const first = String(name || '').trim().split(/\s+/)[0] || 'Customer'; return (first.length > 12 ? first.slice(0, 12) : first) + (mobile ? ' · ' + maskMobile(mobile) : ''); };
async function promoReport(DB, from, to) {
  const [cond, args] = PROMO_IN(from, to);
  const { results: rows } = await DB.prepare(`SELECT r.promo_code code,
      SUM(CASE WHEN r.status='success' THEN 1 ELSE 0 END) used,
      COUNT(DISTINCT CASE WHEN r.status='success' THEN r.customer_id END) customers,
      COALESCE(SUM(CASE WHEN r.status='success' THEN r.amount END),0) volume,
      COALESCE(SUM(CASE WHEN r.status='success' THEN ${PROMO_COST} END),0) cost,
      COALESCE(SUM(CASE WHEN r.status='success' THEN r.earned END),0) earned,
      SUM(CASE WHEN r.status='rejected' THEN 1 ELSE 0 END) rejected,
      SUM(CASE WHEN r.status='pending' THEN 1 ELSE 0 END) pending,
      MAX(CASE WHEN r.status='success' THEN r.done_at END) last_done,
      MAX(r.created_at) last_any
    FROM requests r WHERE r.promo_code IS NOT NULL AND r.promo_code<>'' AND ${cond} GROUP BY r.promo_code`).bind(...args).all();
  const { results: codes } = await DB.prepare(`SELECT id, code, kind, value, max_cashback, active, valid_to FROM promo_codes ORDER BY id`).all();
  const now = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 16);
  const byCode = new Map(rows.map((x) => [String(x.code).toUpperCase(), x]));
  const out = [];
  const shape = (code, p, x) => {
    const live = !!(p && p.active && (!p.valid_to || p.valid_to >= now));
    const r = x || { used: 0, customers: 0, volume: 0, cost: 0, earned: 0, rejected: 0, pending: 0, last_done: null, last_any: null };
    return { code, promo_id: p ? p.id : null, exists: !!p, active: live, switched_on: !!(p && p.active), expired: !!(p && p.valid_to && p.valid_to < now),
      offer: p ? (p.kind === 'flat' ? '₹' + p.value : p.value + '%') + (p.max_cashback ? ' · max ₹' + (p.max_cashback / 100) : '') : '',
      used: r.used || 0, customers: r.customers || 0, volume: r.volume || 0, cost: r.cost || 0, earned: r.earned || 0, net: (r.earned || 0) - (r.cost || 0),
      cost_pct: r.volume ? Math.round((r.cost / r.volume) * 10000) / 100 : 0, rejected: r.rejected || 0, pending: r.pending || 0, last_used: r.last_done || null, last_seen: r.last_any || null };
  };
  for (const p of codes) { out.push(shape(p.code, p, byCode.get(String(p.code).toUpperCase()))); byCode.delete(String(p.code).toUpperCase()); }
  for (const [code, x] of byCode) out.push(shape(x.code || code, null, x)); // a code that was deleted later still shows its history
  out.sort((a, b) => (b.used - a.used) || (b.cost - a.cost) || (b.pending + b.rejected - a.pending - a.rejected) || a.code.localeCompare(b.code));
  const t = out.reduce((s, x) => ({ used: s.used + x.used, volume: s.volume + x.volume, cost: s.cost + x.cost, earned: s.earned + x.earned, rejected: s.rejected + x.rejected, pending: s.pending + x.pending }),
    { used: 0, volume: 0, cost: 0, earned: 0, rejected: 0, pending: 0 });
  const cu = await DB.prepare(`SELECT COUNT(DISTINCT r.customer_id) n FROM requests r WHERE r.status='success' AND r.promo_code IS NOT NULL AND r.promo_code<>'' AND date(r.done_at,'+330 minutes') BETWEEN ? AND ?`).bind(from, to).first();
  const all = await DB.prepare(`SELECT COALESCE(SUM(amount),0) vol FROM requests WHERE status='success' AND ${IST_DAY} BETWEEN ? AND ?`).bind(from, to).first();
  return { from, to, rows: out, totals: { ...t, customers: cu.n, net: t.earned - t.cost, cost_pct: t.volume ? Math.round((t.cost / t.volume) * 10000) / 100 : 0,
    cost_pct_all: all.vol ? Math.round((t.cost / all.vol) * 10000) / 100 : 0, all_volume: all.vol } };
}
async function promoUses(DB, code, from, to) {
  const [cond, args] = PROMO_IN(from, to);
  const { results } = await DB.prepare(`SELECT r.ref, r.amount, r.status, r.created_at, r.done_at, r.updated_at, r.promo_cashback, r.earned, r.cashback, c.name cname, c.mobile cmobile,
      CASE WHEN r.status='success' THEN ${PROMO_COST} ELSE 0 END cost
    FROM requests r LEFT JOIN customers c ON c.id=r.customer_id WHERE UPPER(r.promo_code)=UPPER(?) AND ${cond} ORDER BY r.id DESC LIMIT 1000`).bind(code, ...args).all();
  return results.map((r) => ({ ref: r.ref, customer: maskCust(r.cname, r.cmobile), amount: r.amount, status: r.status,
    discount: r.status === 'success' ? r.cost : r.promo_cashback, earned: r.status === 'success' ? r.earned : null,
    date: r.status === 'success' ? r.done_at : r.status === 'rejected' ? r.updated_at : r.created_at }));
}
function promoPeriod(url) {
  const p = url.searchParams.get('period'); const today = istDate();
  const back = (n) => istDate(new Date(Date.now() - n * 86400e3));
  let from = V.date(url.searchParams.get('from')), to = V.date(url.searchParams.get('to'));
  if (p === 'today') { from = today; to = today; } else if (p === '7d') { from = back(6); to = today; } else if (p === '30d') { from = back(29); to = today; }
  else if (p === 'all' || (!from && !to)) { from = '2000-01-01'; to = today; }
  from = from || '2000-01-01'; to = to || today;
  if (from > to) bad('From date is after To date');
  return [from, to];
}

// ---------------------------------------------------------------- backup / restore
const BACKUP_TABLES = ['customers', 'requests', 'utrs', 'topups', 'wallet_tx', 'saved_numbers', 'cashbook', 'services', 'operators', 'plans', 'offers', 'settings', 'tickets', 'ticket_msgs', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff', 'ai_chat', 'delete_requests'];
const RESTORE_TABLES = BACKUP_TABLES; // the audit log is exported (read-only) but never replaced
// Tables added in v4. A backup made before v4 has none of them; restoring such a file leaves them empty.
const V4_TABLES = ['tickets', 'ticket_msgs', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff', 'ai_chat', 'delete_requests']; // + v21 ai_chat (older files: left empty)
const RESET_TABLES = ['delete_requests', 'customer_notes', 'promo_uses', 'ticket_msgs', 'tickets', 'provider_ledger', 'wallet_tx', 'utrs', 'topups', 'requests', 'saved_numbers', 'cashbook', 'customers'];
async function tableCounts(DB) { const o = {}; for (const t of [...BACKUP_TABLES, 'audit']) o[t] = await countRows(DB, t); return o; }
async function makeBackup(DB) {
  const tables = {}; const counts = {};
  for (const t of BACKUP_TABLES) {
    let { results } = await DB.prepare(`SELECT * FROM ${t}`).all();
    if (t === 'settings') results = results.filter((r) => !HIDDEN_SETTINGS.includes(r.k));
    tables[t] = results; counts[t] = results.length;
  }
  const { results: auditRows } = await DB.prepare(`SELECT * FROM audit ORDER BY id DESC LIMIT 5000`).all();
  tables.audit_log_readonly = auditRows; counts.audit_log_readonly = auditRows.length;
  return { app: 'bagbul-pay', format: 3, includes: ['tickets', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff'], created_at: nowIso(), note: 'Amounts are in paise (100 paise = ₹1). Admin password and login sessions are not included.', counts, tables };
}
// v24: the shareable copy = the full backup without customer password hashes/salts and Google ids. It can be kept or shared outside
// the platform; it cannot be restored (customers would lose their passwords), so Restore refuses it.
const SHAREABLE_DROP = { customers: ['pass_hash', 'salt', 'pw_iter', 'firebase_uid'] };
function shareableBackup(bk) {
  const tables = {};
  for (const [t, rows] of Object.entries(bk.tables)) tables[t] = SHAREABLE_DROP[t] ? rows.map((r) => { const y = { ...r }; for (const k of SHAREABLE_DROP[t]) delete y[k]; return y; }) : rows;
  return { ...bk, kind: 'shareable', shareable: true, note: bk.note + ' SHAREABLE COPY: customer password hashes and Google ids removed. This file cannot be used for Restore.', tables };
}
// The file checks Restore makes before touching anything (no database needed). Used by Restore itself and by the backup tests.
function validateBackup(bk) {
  if (bk && bk.shareable) bad('This is a shareable backup (no passwords). Restore needs the FULL backup file.');
  if (!bk || bk.app !== 'bagbul-pay' || bk.format !== 3 || !bk.tables || typeof bk.tables !== 'object') bad('This is not a B Pay (Bagbul Pay v3) full backup file');
  for (const t of RESTORE_TABLES) {
    const rows = V4_TABLES.includes(t) && bk.tables[t] === undefined ? [] : bk.tables[t];
    if (!Array.isArray(rows)) bad(`Backup is missing the ${t} table`);
    for (const row of rows) {
      if (!row || typeof row !== 'object') bad(`Bad row in ${t}`);
      for (const k of Object.keys(row)) { const v = row[k]; if (v !== null && typeof v === 'object') bad(`Bad value in ${t}.${k}`); }
    }
  }
  return true;
}
async function restoreBackup(DB, bk) {
  if (bk && bk.shareable) bad('This is a shareable backup (no passwords). Restore needs the FULL backup file.');
  if (!bk || bk.app !== 'bagbul-pay' || bk.format !== 3 || !bk.tables || typeof bk.tables !== 'object') bad('This is not a B Pay (Bagbul Pay v3) full backup file');
  const stmts = []; const counts = {};
  const cols = {};
  for (const t of RESTORE_TABLES) {
    const { results } = await DB.prepare(`PRAGMA table_info(${t})`).all();
    cols[t] = results.map((r) => r.name);
  }
  for (const t of [...RESTORE_TABLES].reverse()) {
    if (t === 'settings') stmts.push(DB.prepare(`DELETE FROM settings WHERE k NOT IN (${[...SECURITY_SETTINGS, ...HIDDEN_SETTINGS, 'last_full_backup_at'].map(() => '?').join(',')})`).bind(...SECURITY_SETTINGS, ...HIDDEN_SETTINGS, 'last_full_backup_at'));
    else stmts.push(DB.prepare(`DELETE FROM ${t}`));
  }
  for (const t of RESTORE_TABLES) {
    const rows = V4_TABLES.includes(t) && bk.tables[t] === undefined ? [] : bk.tables[t];
    if (!Array.isArray(rows)) bad(`Backup is missing the ${t} table`);
    counts[t] = 0;
    for (const row of rows) {
      if (!row || typeof row !== 'object') bad(`Bad row in ${t}`);
      if (t === 'settings' && (SECURITY_SETTINGS.includes(row.k) || HIDDEN_SETTINGS.includes(row.k) || row.k === 'last_full_backup_at')) continue;
      const keys = Object.keys(row).filter((k) => cols[t].includes(k));
      if (!keys.length) continue;
      const vals = keys.map((k) => { const v = row[k]; if (v !== null && typeof v === 'object') bad(`Bad value in ${t}.${k}`); return v; });
      stmts.push(DB.prepare(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...vals));
      counts[t]++;
    }
  }
  stmts.push(DB.prepare(`DELETE FROM sess WHERE kind='admin' AND method='staff'`)); // staff sign in again after a restore (the staff list may have changed)
  stmts.push(DB.prepare(`DELETE FROM push_subs WHERE user_key LIKE 'staff:%' AND sess_hash NOT IN (SELECT id_hash FROM sess WHERE kind='admin')`)); // v24
  // One transaction: if any row breaks a rule (negative balance, duplicate UTR, bad status…), nothing changes.
  try { await DB.batch(stmts); } catch (e) { bad('Restore refused, nothing was changed: ' + String(e.message).slice(0, 160)); }
  return counts;
}

// ---------------------------------------------------------------- CSV (Excel-friendly: UTF-8 BOM, ₹ amounts in rupees)
const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (head, rows) => '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const R = (p) => (Number(p || 0) / 100).toFixed(2);
async function exportCsv(DB, which, url, settings = {}) {
  const all = async (sql, ...a) => (await DB.prepare(sql).bind(...a).all()).results;
  if (which === 'customers') return toCsv(['ID', 'Name', 'Mobile', 'Email', 'Date of birth', 'Google linked', 'Wallet balance (₹)', 'On hold (₹)', 'Status', 'Joined', 'Last login', 'Tags (private)', 'Note (private)', 'Language'],
    (await all(`SELECT c.*, n.tags ntags, n.note nnote FROM customers c LEFT JOIN customer_notes n ON n.customer_id=c.id ORDER BY c.id`)).map((c) => [c.id, c.name, c.mobile, c.email, c.dob, c.firebase_uid ? 'yes' : 'no', R(c.balance), R(c.on_hold), c.status, c.created_at, c.last_login_at, c.ntags, c.nnote, c.lang]));
  if (which === 'staff') return toCsv(['Email', 'Name', 'Role', 'Active', 'Added', 'Added by', 'Last sign-in'],
    (await all(`SELECT * FROM staff ORDER BY id`)).map((s) => [s.email, s.name, s.role, s.active ? 'yes' : 'no', s.created_at, s.created_by, s.last_login_at]));
  if (which === 'requests') return toCsv(['Ref', 'Date', 'Customer', 'Mobile', 'Service', 'Operator', 'Circle', 'Number / Account', 'Amount (₹)', 'Wallet used (₹)', 'Paid by UPI (₹)', 'UTR', 'Status', 'Reason', 'My commission (₹)', 'Cashback given (₹)', 'Profit (₹)', 'Done at', 'Done by', 'Offer', 'Offer cashback (₹)', 'Promo code', 'Promo cashback (₹)'],
    (await all(`SELECT r.*, c.name cname, c.mobile cmobile FROM requests r LEFT JOIN customers c ON c.id=r.customer_id ORDER BY r.id`)).map((r) => [r.ref, r.created_at, r.cname, r.cmobile, r.service_name, r.operator_name, r.circle, r.account, R(r.amount), R(r.wallet_used), R(r.pay_amount), r.utr, r.status, r.reason, R(r.earned), R(r.cashback), R(r.earned - r.cashback), r.done_at, r.done_by, r.offer_title, R(r.offer_cashback), r.promo_code, R(r.promo_cashback)]));
  if (which === 'wallet') return toCsv(['Date', 'Customer ID', 'Customer', 'Type', 'Amount (₹)', 'Balance after (₹)', 'Ref', 'Note', 'By'],
    (await all(`SELECT w.*, c.name cname FROM wallet_tx w LEFT JOIN customers c ON c.id=w.customer_id ORDER BY w.id`)).map((w) => [w.created_at, w.customer_id, w.cname, w.kind, R(w.amount), R(w.balance_after), w.ref, w.note, w.by]));
  if (which === 'topups') return toCsv(['Ref', 'Date', 'Customer', 'Amount (₹)', 'UTR', 'Status', 'Reason', 'Done by'],
    (await all(`SELECT t.*, c.name cname FROM topups t LEFT JOIN customers c ON c.id=t.customer_id ORDER BY t.id`)).map((t) => [t.ref, t.created_at, t.cname, R(t.amount), t.utr, t.status, t.reason, t.done_by]));
  if (which === 'cashbook') return toCsv(['Date', 'Type', 'Amount (₹)', 'Note', 'Added by', 'Added at'],
    (await all(`SELECT * FROM cashbook ORDER BY entry_date, id`)).map((e) => [e.entry_date, e.kind === 'income' ? '+ Income' : '- Expense', R(e.amount), e.note, e.created_by, e.created_at]));
  if (which === 'income') {
    const from = V.date(url.searchParams.get('from')) || '2000-01-01', to = V.date(url.searchParams.get('to')) || istDate();
    const rep = await incomeReport(DB, from, to);
    const rows = rep.days.map((d) => [d.date, d.count, R(d.volume), R(d.earned), R(d.cashback), R(d.other_income), R(d.expenses), R(d.net)]);
    const t = rep.totals; rows.push(['TOTAL', t.count, R(t.volume), R(t.earned), R(t.cashback), R(t.other_income), R(t.expenses), R(t.net)]);
    return toCsv(['Date', 'Recharges done', 'Volume (₹)', 'Commission earned (₹)', 'Cashback given (₹)', 'Other income (₹)', 'Expenses (₹)', 'Net (₹)'], rows);
  }
  if (which === 'rates') return toCsv(['Code', 'Operator / biller', 'Service', 'Enabled', 'My commission', 'Type', 'Customer cashback', 'Type'],
    (await all(`SELECT * FROM operators ORDER BY category, sort`)).map((o) => [o.code, o.name, o.category, o.enabled ? 'yes' : 'no', o.commission, o.comm_type, o.cust_comm, o.cust_type]));
  if (which === 'plans') return toCsv(['ID', 'Operator', 'Circle', 'Category', 'Price (₹)', 'Validity', 'Data', 'Benefits', 'Enabled'],
    (await all(`SELECT * FROM plans ORDER BY operator_code, price`)).map((p) => [p.id, p.operator_code, p.circle || 'All circles', p.category, R(p.price), p.validity, p.data, p.benefits, p.enabled ? 'yes' : 'no']));
  if (which === 'tickets') {
    const tks = await all(`SELECT t.*, c.name cname, c.mobile cmobile FROM tickets t LEFT JOIN customers c ON c.id=t.customer_id ORDER BY t.id`);
    const msgs = await all(`SELECT ticket_id, sender, body, created_at FROM ticket_msgs ORDER BY id`);
    return toCsv(['Ticket', 'Opened', 'Customer', 'Mobile', 'Request ref', 'Problem', 'Status', 'Messages (oldest first)', 'Last update', 'Closed at', 'Closed by'],
      tks.map((t) => [t.ref, t.created_at, t.cname, t.cmobile, t.request_ref, TICKET_CATS[t.category] || t.category, t.status, msgs.filter((x) => x.ticket_id === t.id).map((x) => `[${x.created_at.slice(0, 16).replace('T', ' ')} ${x.sender === 'admin' ? 'Shop' : 'Customer'}] ${x.body}`).join('\n'), t.updated_at, t.closed_at, t.closed_by]));
  }
  if (which === 'provider') return toCsv(['Date', 'Type', 'Change (₹)', 'Balance after (₹)', 'Request ref', 'Note', 'By', 'Recorded at'],
    (await all(`SELECT * FROM provider_ledger ORDER BY id`)).map((p) => [p.entry_date, { set: 'Balance set', topup: 'Top up', done: 'Recharge done' }[p.kind] || p.kind, R(p.amount), R(p.balance_after), p.ref, p.note, p.created_by, p.created_at]));
  if (which === 'promos') return toCsv(['Code', 'Type', 'Extra cashback', 'Max cashback per use (₹)', 'Minimum amount (₹)', 'Valid from (IST)', 'Valid to (IST)', 'Total usage limit', 'One use per customer', 'Services', 'On', 'Used', 'Reserved (pending)', 'Cashback given (₹)'],
    (await all(`SELECT p.*, (SELECT COUNT(*) FROM promo_uses u WHERE u.promo_id=p.id AND u.status='used') used, (SELECT COUNT(*) FROM promo_uses u WHERE u.promo_id=p.id AND u.status='reserved') reserved, (SELECT COALESCE(SUM(amount),0) FROM promo_uses u WHERE u.promo_id=p.id AND u.status='used') given FROM promo_codes p ORDER BY p.id`))
      .map((p) => [p.code, p.kind === 'flat' ? 'Flat ₹' : 'Percent', p.kind === 'flat' ? p.value : p.value + '%', p.max_cashback ? R(p.max_cashback) : 'no cap', R(p.min_amount), p.valid_from || '', p.valid_to || '', p.usage_limit || 'no limit', p.one_per_customer ? 'yes' : 'no', p.services || 'all', p.active ? 'yes' : 'no', p.used, p.reserved, R(p.given)]));
  if (which === 'promo_report') { // v22: the Promo report for a period, then every use (Done, rejected, pending) underneath
    const [from, to] = promoPeriod(url); const rp = await promoReport(DB, from, to); const t = rp.totals;
    const rows = [['Period', from === '2000-01-01' ? 'All time to ' + to : from + ' to ' + to], ['Promo cost (₹)', R(t.cost)], ['Promo cost % of promo volume', t.cost_pct + '%'], ['Promo cost % of all volume', t.cost_pct_all + '%'],
      ['Done uses', t.used], ['Promo volume (₹)', R(t.volume)], ['My commission on these (₹)', R(t.earned)], ['Net (₹)', R(t.net)], ['Rejected uses (not counted)', t.rejected], ['Pending uses (not counted)', t.pending], [],
      ['Code', 'Status', 'Offer', 'Times used (Done)', 'Unique customers', 'Recharge volume (₹)', 'Promo cost (₹)', 'My commission (₹)', 'Net (₹)', 'Cost % of volume', 'Rejected (not counted)', 'Pending (not counted)', 'Last used (Done)'],
      ...rp.rows.map((x) => [x.code, !x.exists ? 'deleted' : x.active ? 'active' : x.expired ? 'expired' : 'off', x.offer, x.used, x.customers, R(x.volume), R(x.cost), R(x.earned), R(x.net), x.cost_pct + '%', x.rejected, x.pending, x.last_used || '']),
      [], ['ALL USES'], ['Code', 'Ref', 'Customer', 'Amount (₹)', 'Promo cashback (₹; paid only when Done)', 'My commission (₹)', 'Status', 'Date']];
    for (const x of rp.rows) if (x.used || x.rejected || x.pending) for (const u of await promoUses(DB, x.code, from, to))
      rows.push([x.code, u.ref, u.customer, R(u.amount), R(u.discount), u.earned === null ? '' : R(u.earned), { success: 'Done', rejected: 'Rejected', pending: 'Pending' }[u.status] || u.status, u.date]);
    return toCsv(['Promo report', ''], rows);
  }
  if (which === 'promo_uses') return toCsv(['Code', 'Request ref', 'Customer', 'Mobile', 'Promo cashback (₹)', 'Status', 'Time'],
    (await all(`SELECT u.*, p.code, c.name cname, c.mobile cmobile FROM promo_uses u LEFT JOIN promo_codes p ON p.id=u.promo_id LEFT JOIN customers c ON c.id=u.customer_id ORDER BY u.id`)).map((u) => [u.code, u.request_ref, u.cname, u.cmobile, R(u.amount), u.status, u.updated_at]));
  if (which === 'happy_hours') return toCsv(['Title', 'Type', 'Service', 'Extra cashback %', 'Days (0=Sun)', 'From time', 'To time', 'Start date', 'End date', 'On'],
    (await all(`SELECT * FROM happy_hours ORDER BY id`)).map((o) => [o.title, o.kind === 'festival' ? 'Festival' : 'Happy hour', o.service_key || 'all', o.extra_pct, o.days, o.start_time, o.end_time, o.start_date, o.end_date, o.active ? 'yes' : 'no']));
  if (which === 'saved_numbers') return toCsv(['Customer ID', 'Customer', 'Service', 'Number / Account', 'Nickname', 'Operator', 'Circle', 'Saved by customer', 'Last used'],
    (await all(`SELECT s.*, c.name cname FROM saved_numbers s LEFT JOIN customers c ON c.id=s.customer_id ORDER BY s.customer_id, s.last_at DESC`)).map((s) => [s.customer_id, s.cname, s.service_key, s.account, s.nickname, s.operator_code, s.circle, s.saved ? 'yes' : 'no (remembered from a request)', s.last_at]));
  if (which === 'templates') return toCsv(['Template', 'Text'], TEMPLATE_KEYS.map((k) => [{ tpl_done: 'Done', tpl_rejected: 'Rejected', tpl_custom: 'Custom' }[k], settings[k] || '']));
  if (which === 'closeday') {
    const date = V.date(url.searchParams.get('date')) || istDate();
    const rp = await closeDayReport(DB, date, settings); const P = rp.provider;
    const rows = [['Shop', rp.shop], ['Date', date], ['Requests done', rp.done.count], ['Requests rejected', rp.rejected.count], ['Still pending (made this day)', rp.pending_from_this_day],
      ['Volume done (₹)', R(rp.done.volume)], ['Rejected volume (₹)', R(rp.rejected.volume)], ['Commission earned (₹)', R(rp.done.earned)], ['Cashback given (₹)', R(rp.done.cashback)],
      ['Other income (₹)', R(rp.other_income)], ['Expenses (₹)', R(rp.expenses)], ['NET (₹)', R(rp.net)],
      ['Provider balance change (₹)', P.tracked ? R(P.change) : 'not tracked'], ['  of which top-ups (₹)', R(P.topups)], ['  of which recharges done (₹)', R(P.done_deductions)], ['  of which balance corrections (₹)', R(P.corrections)], ...(P.opening_entered !== null ? [['Opening balance entered this day (₹)', R(P.opening_entered)]] : []),
      ['Provider balance now (₹)', P.tracked ? R(P.balance_now) : 'not tracked'], [], ['DONE REQUESTS'], ['Ref', 'Done at', 'Customer', 'Operator', 'Number', 'Amount (₹)', 'Commission (₹)', 'Cashback (₹)', 'UTR'],
      ...rp.done_list.map((r) => [r.ref, r.done_at, r.customer_name, r.operator_name || r.service_name, r.account, R(r.amount), R(r.earned), R(r.cashback), r.utr]),
      [], ['REJECTED REQUESTS'], ['Ref', 'Rejected at', 'Customer', 'Operator', 'Number', 'Amount (₹)', 'Reason', 'UTR'],
      ...rp.rejected_list.map((r) => [r.ref, r.updated_at, r.customer_name, r.operator_name || r.service_name, r.account, R(r.amount), r.reason, r.utr]),
      [], ['OTHER INCOME / EXPENSES'], ['Type', 'Amount (₹)', 'Note'], ...rp.entries.map((e) => [e.kind === 'income' ? '+ Income' : '- Expense', R(e.amount), e.note])];
    return toCsv(['Daily closing report', ''], rows);
  }
  if (which === 'audit') return toCsv(['ID', 'Time', 'Who', 'Action', 'Target', 'Before', 'After', 'IP'],
    (await all(`SELECT * FROM audit ORDER BY id`)).map((a) => [a.id, a.at, a.actor, a.action, a.target, a.before, a.after, a.ip]));
  return null;
}
function download(body, filename, type) {
  return new Response(body, { headers: { 'content-type': type, 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store' } });
}


// ---------------------------------------------------------------- weekly snapshots (separate file storage, R2 binding BACKUPS)
// A snapshot is byte-for-byte the same JSON as Admin > Backup > "Download full backup", so Restore accepts it.
// Snapshots live in file storage, outside the database: they are never inside a backup (no recursion), and Reset never deletes them.
// Bookkeeping (last snapshot time, the write lock, the backup key hash) is in backup_state, which backup/restore/reset never touch.
const SNAP_PREFIX = 'weekly/';
const SNAP_KEEP = 8;
const SNAP_EVERY_MS = 7 * 86400e3;
const SNAP_RETRY_MS = 60 * 60e3;       // after a failed automatic snapshot, wait an hour before trying again
const SNAP_LOCK_MS = 5 * 60e3;         // a lock older than this is treated as abandoned
const EXPORT_FRESH_MS = 86400e3;       // the backup key gets a fresh snapshot when the newest is older than 1 day
const SNAP_KEY_RE = /^weekly\/bpay-backup-\d{4}-\d{2}-\d{2}-\d{4}-[0-9a-f]{6}\.json$/;
const SYS_CTX = { ip: 'server', ua: 'weekly auto backup' };
let snapNextCheck = 0; // per-isolate: skip the database check for a while after "not due" (saves a read on every request)

async function bsGet(DB, k) { return await DB.prepare(`SELECT v, n FROM backup_state WHERE k=?`).bind(k).first(); }
const bsSetStmt = (DB, k, v, n = null) => DB.prepare(`INSERT INTO backup_state (k, v, n) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, n=excluded.n`).bind(k, v, n);
const istStamp = (d = new Date()) => { const s = new Date(d.getTime() + 330 * 60e3).toISOString(); return s.slice(0, 10) + '-' + s.slice(11, 13) + s.slice(14, 16); };
// The D1 lock row: only one request can hold it (one atomic statement); a crashed holder's lock expires after SNAP_LOCK_MS.
async function snapLock(DB) {
  const token = randHex(12); const now = Date.now();
  await DB.prepare(`INSERT INTO backup_state (k, v, n) VALUES ('lock', ?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, n=excluded.n WHERE backup_state.n IS NULL OR backup_state.n < ?`).bind(token, now + SNAP_LOCK_MS, now).run();
  const row = await bsGet(DB, 'lock');
  return row && row.v === token ? token : null;
}
const snapUnlock = (DB, token) => DB.prepare(`DELETE FROM backup_state WHERE k='lock' AND v=?`).bind(token).run();
async function listSnapshots(env) {
  const out = []; let cursor;
  do {
    const r = await env.BACKUPS.list({ prefix: SNAP_PREFIX, cursor, include: ['customMetadata'] });
    for (const o of r.objects) if (SNAP_KEY_RE.test(o.key)) out.push({ key: o.key, size: o.size, uploaded: o.uploaded instanceof Date ? o.uploaded.toISOString() : String(o.uploaded || ''), meta: o.customMetadata || {} });
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)); // newest first (names sort by IST date + time)
}
const snapView = (s) => ({ key: s.key, name: s.key.slice(SNAP_PREFIX.length), date_ist: s.key.slice(SNAP_PREFIX.length + 12, SNAP_PREFIX.length + 22), time_ist: s.key.slice(SNAP_PREFIX.length + 23, SNAP_PREFIX.length + 25) + ':' + s.key.slice(SNAP_PREFIX.length + 25, SNAP_PREFIX.length + 27), size: s.size, created_at: s.meta.created_at || s.uploaded, trigger: s.meta.trigger || '' });
// Write one snapshot (caller holds the lock), then keep only the newest SNAP_KEEP. Returns { key, size, deleted }.
async function writeSnapshot(env, ctx, actor, trigger) {
  const DB = env.DB;
  const bk = await makeBackup(DB);
  const body = JSON.stringify(bk, null, 1); // identical to the "Download full backup" file
  const key = `${SNAP_PREFIX}bpay-backup-${istStamp()}-${randHex(3)}.json`;
  await env.BACKUPS.put(key, body, { httpMetadata: { contentType: 'application/json; charset=utf-8' }, customMetadata: { created_at: bk.created_at, trigger, format: '3' } });
  const size = enc.encode(body).length;
  const all = await listSnapshots(env);
  const old = all.slice(SNAP_KEEP).map((s) => s.key).filter((k) => k !== key);
  if (old.length) await env.BACKUPS.delete(old);
  await DB.batch([bsSetStmt(DB, 'last_snapshot', key, Date.now()), DB.prepare(`DELETE FROM backup_state WHERE k='last_snapshot_fail'`),
    auditStmt(DB, ctx, actor, 'backup.snapshot.create', key, null, { trigger, size, counts: bk.counts, deleted_old: old })]);
  return { key, size, deleted: old, created_at: bk.created_at };
}
// Lazy weekly trigger. Runs inside ctx.waitUntil, so it never slows or breaks the request that woke it.
async function weeklySnapshotIfDue(env) {
  const DB = env.DB; const now = Date.now();
  const last = await bsGet(DB, 'last_snapshot');
  if (last && now - Number(last.n) < SNAP_EVERY_MS) { snapNextCheck = now + 10 * 60e3; return 'not_due'; }
  const failed = await bsGet(DB, 'last_snapshot_fail');
  if (failed && now - Number(failed.n) < SNAP_RETRY_MS) return 'retry_later';
  const token = await snapLock(DB);
  if (!token) return 'locked';
  try {
    const again = await bsGet(DB, 'last_snapshot'); // someone may have finished one between our check and the lock
    if (again && Date.now() - Number(again.n) < SNAP_EVERY_MS) return 'not_due';
    await writeSnapshot(env, SYS_CTX, 'system (weekly auto backup)', 'weekly');
    return 'written';
  } catch (e) {
    const msg = String(e && e.message || e).slice(0, 200);
    try { await DB.batch([bsSetStmt(DB, 'last_snapshot_fail', msg, Date.now()), auditStmt(DB, SYS_CTX, 'system (weekly auto backup)', 'backup.snapshot.fail', null, null, { error: msg, retry: 'in about 1 hour' })]); } catch (_) {}
    return 'failed';
  } finally { try { await snapUnlock(DB, token); } catch (_) {} }
}
function scheduleWeeklySnapshot(env, execCtx) {
  if (!env.BACKUPS || !execCtx || typeof execCtx.waitUntil !== 'function' || Date.now() < snapNextCheck) return;
  execCtx.waitUntil(weeklySnapshotIfDue(env).catch((e) => console.error('weekly snapshot', e && e.message)));
}
// Owner-only admin routes for Admin > Backup > Weekly backups and Admin > Login & security > Backup key for Tab.
async function snapshotApi(req, env, ctx, actor, path, m, url) {
  const DB = env.DB;
  if (!env.BACKUPS) return fail('Backup file storage is not connected on this server', 503);
  if (path === '/backup/snapshots' && m === 'GET') {
    const list = await listSnapshots(env); const last = await bsGet(DB, 'last_snapshot'); const failed = await bsGet(DB, 'last_snapshot_fail');
    return json({ ok: true, keep: SNAP_KEEP, every_days: 7, snapshots: list.map(snapView), last_snapshot_at: last ? new Date(Number(last.n)).toISOString() : '',
      next_due_at: last ? new Date(Number(last.n) + SNAP_EVERY_MS).toISOString() : '', last_fail: failed ? { at: new Date(Number(failed.n)).toISOString(), error: failed.v } : null });
  }
  if (path === '/backup/snapshots' && m === 'POST') {
    if (!(await rateHit(DB, 'snap:now', 6, 60 * 60e3))) bad('Too many backups in one hour. Please wait a little.', 429);
    const token = await snapLock(DB);
    if (!token) bad('A backup is being made right now. Try again in a minute.', 409);
    try { const r = await writeSnapshot(env, ctx, actor, 'manual'); return json({ ok: true, snapshot: { key: r.key, size: r.size }, deleted_old: r.deleted.length }); }
    finally { await snapUnlock(DB, token); }
  }
  if (path === '/backup/snapshots/download' && m === 'GET') {
    const key = String(url.searchParams.get('key') || '');
    if (!SNAP_KEY_RE.test(key)) bad('Unknown backup', 404);
    const obj = await env.BACKUPS.get(key); if (!obj) bad('Unknown backup', 404);
    let body = await obj.text();
    const shareable = url.searchParams.get('shareable') === '1'; // v24: the same weekly file without customer password hashes
    if (shareable) { try { body = JSON.stringify(shareableBackup(JSON.parse(body)), null, 1); } catch (_) { bad('This weekly backup could not be read', 500); } }
    await audit(DB, ctx, actor, shareable ? 'backup.snapshot.download.shareable' : 'backup.snapshot.download', key, null, { size: body.length });
    return download(body, key.slice(SNAP_PREFIX.length).replace(/^bpay-backup-/, shareable ? 'bpay-shareable-backup-' : 'bpay-full-backup-'), 'application/json; charset=utf-8');
  }
  if (path === '/backup/snapshots/restore' && m === 'POST') {
    // The same restore as "Restore from full backup", with the same "type RESTORE" confirmation; only the file comes from storage.
    const b = await readBody(req);
    if (String(b.confirm || '').trim() !== 'RESTORE') bad('Type RESTORE to confirm');
    const key = String(b.key || '');
    if (!SNAP_KEY_RE.test(key)) bad('Unknown backup', 404);
    const obj = await env.BACKUPS.get(key); if (!obj) bad('Unknown backup', 404);
    let bk; try { bk = JSON.parse(await obj.text()); } catch (_) { bad('That backup file is damaged'); }
    const counts = await restoreBackup(DB, bk);
    await DB.batch([DB.prepare(`DELETE FROM sess WHERE kind='customer'`), auditStmt(DB, ctx, actor, 'backup.restore', key, null, { counts, source: 'weekly backup ' + key })]);
    return json({ ok: true, counts });
  }
  return fail('Not found', 404);
}

// ---------------------------------------------------------------- backup-only key (for Tab to fetch the weekly backup)
// GET /api/backup-export with "Authorization: Bearer <key>". The key does nothing else: no session or cookie is made, it is
// ignored by every other route, and the only write it can cause is a new snapshot. Only its SHA-256 is stored (backup_state).
const BKEY_PREFIX = 'bpk_';
async function backupKeyInfo(DB) {
  const h = await bsGet(DB, 'export_key'); const used = await bsGet(DB, 'export_key_used');
  let u = null; try { u = used ? JSON.parse(used.v) : null; } catch (_) {}
  return { on: !!(h && h.v), created_at: h && h.v ? new Date(Number(h.n)).toISOString() : '', last_used_at: used ? new Date(Number(used.n)).toISOString() : '', last_used_ip: u ? u.ip : '', uses: u ? u.uses : 0 };
}
async function backupKeyApi(req, env, ctx, actor, path, m) {
  const DB = env.DB;
  if (path === '/backup-key' && m === 'GET') return json({ ok: true, key: await backupKeyInfo(DB), url: new URL(req.url).origin + '/api/backup-export' });
  if (path === '/backup-key/new' && m === 'POST') {
    const b = await readBody(req);
    if (String(b.confirm || '') !== 'NEW') bad('Confirm to make a new key');
    const key = BKEY_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));
    const had = await backupKeyInfo(DB);
    await DB.batch([bsSetStmt(DB, 'export_key', await sha256(key), Date.now()), DB.prepare(`DELETE FROM backup_state WHERE k='export_key_used'`),
      auditStmt(DB, ctx, actor, 'backup_key.new', 'backup key for Tab', { on: had.on }, { on: true, fingerprint: (await sha256(key)).slice(0, 8), old_key_stopped: had.on })]);
    return json({ ok: true, key, shown_once: true, header: 'Authorization: Bearer ' + key });
  }
  if (path === '/backup-key/off' && m === 'POST') {
    const had = await backupKeyInfo(DB);
    await DB.batch([DB.prepare(`DELETE FROM backup_state WHERE k IN ('export_key','export_key_used')`), auditStmt(DB, ctx, actor, 'backup_key.off', 'backup key for Tab', { on: had.on }, { on: false })]);
    return json({ ok: true, key: await backupKeyInfo(DB) });
  }
  return fail('Not found', 404);
}
const b64url = (u8) => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
async function backupExport(req, env, ctx) {
  const DB = env.DB;
  if (req.method !== 'GET') return notFound();
  // rate limit before the key check (brute force): 10 tries per hour per IP, 30 per hour in total
  if (!(await rateHit(DB, 'bkx:ip:' + ctx.ip, 10, 60 * 60e3)) || !(await rateHit(DB, 'bkx:all', 30, 60 * 60e3))) {
    await audit(DB, ctx, 'backup key', 'backup_export.limited', null);
    return fail('Too many tries. Try again later.', 429);
  }
  const m = /^Bearer\s+(\S{10,200})\s*$/i.exec(req.headers.get('authorization') || '');
  const stored = await bsGet(DB, 'export_key');
  const given = await sha256(m ? m[1] : 'none');
  const ok = !!(stored && stored.v) && safeEqual(given, stored.v) && !!m;
  if (!ok) {
    await audit(DB, ctx, 'backup key', 'backup_export.denied', null, null, { reason: !m ? 'no key' : !(stored && stored.v) ? 'key is off' : 'wrong key' });
    return fail('Not allowed', 401, {});
  }
  if (!env.BACKUPS) return fail('Backup file storage is not connected on this server', 503);
  let list = await listSnapshots(env); let fresh = false;
  const newest = list[0];
  const newestAt = newest ? Date.parse(newest.meta.created_at || newest.uploaded) : 0;
  if (!newest || !(Date.now() - newestAt < EXPORT_FRESH_MS)) {
    const token = await snapLock(DB);
    if (token) {
      try { await writeSnapshot(env, ctx, 'backup key (Tab)', 'backup key'); fresh = true; }
      catch (e) { await audit(DB, ctx, 'backup key (Tab)', 'backup.snapshot.fail', null, null, { error: String(e && e.message || e).slice(0, 200) }); }
      finally { await snapUnlock(DB, token); }
      list = await listSnapshots(env);
    }
  }
  const pick = list[0];
  if (!pick) return fail('No backup yet. Try again in a minute.', 503);
  const obj = await env.BACKUPS.get(pick.key);
  if (!obj) return fail('No backup yet. Try again in a minute.', 503);
  const body = await obj.text();
  const prev = await backupKeyInfo(DB);
  await DB.batch([bsSetStmt(DB, 'export_key_used', JSON.stringify({ ip: ctx.ip, uses: (prev.uses || 0) + 1 }), Date.now()),
    auditStmt(DB, ctx, 'backup key (Tab)', 'backup_export.download', pick.key, null, { size: body.length, fresh })]);
  return download(body, pick.key.slice(SNAP_PREFIX.length).replace(/^bpay-backup-/, 'bpay-full-backup-'), 'application/json; charset=utf-8');
}

// ---------------------------------------------------------------- staff (admin password) login + temporary maintenance key
async function staffApi(req, env, url, ctx) {
  const DB = env.DB; const path = url.pathname; const settings = await getSettings(DB);
  if (path === '/api/staff/info' && req.method === 'GET') {
    return json({ ok: true, password_login: !on(settings.admin_password_login_disabled), firebase: firebaseConfig(settings) });
  }
  if (path === '/api/staff/login' && req.method === 'POST') {
    const b = await readBody(req);
    const pw = String(b.password || '').slice(0, 300);
    if (on(settings.admin_password_login_disabled)) { await audit(DB, ctx, 'visitor', 'login.admin.refused', null, null, { reason: 'password login disabled' }); bad('Admin password login is turned off. Please use Google sign-in.', 403); }
    const a = await DB.prepare(`SELECT * FROM admins ORDER BY id LIMIT 1`).first();
    const keys = ['a:acct:' + (a ? a.id : 0), 'a:ip:' + ctx.ip];
    const lockedMin = await guardCheck(DB, keys);
    if (lockedMin) { await audit(DB, ctx, 'visitor', 'login.admin.locked', a ? `admin #${a.id}` : null, null, { minutes_left: lockedMin }); bad(`Too many wrong tries. Admin login is locked. Try again in ${lockedMin} min.`, 429); }
    if (!pw || !(await checkPassword(pw, a))) {
      const lm = await guardFail(DB, [[keys[0], 5], [keys[1], 5]]);
      await audit(DB, ctx, 'visitor', 'login.admin.fail', a ? `admin #${a.id}` : null, null, lm ? { locked_minutes: lm } : null);
      bad(lm ? `Too many wrong tries. Admin login is locked for ${lm} min.` : 'Wrong password', lm ? 429 : 401);
    }
    await guardSuccess(DB, keys);
    const mustChange = pw.length < ADMIN_MIN_PW;
    const remember = false; // v24: owner sessions are 8 h max / 1 h idle; the old "remember" checkbox value is ignored
    const cookie = await createSession(DB, ctx, 'admin', a.id, 'password', { must_change: mustChange, remember });
    await audit(DB, ctx, `admin (password, ${a.username})`, 'login.admin.password', `admin #${a.id}`, null, { must_change: mustChange, remembered: remember });
    return json({ ok: true, redirect: '/admin', must_change: mustChange }, 200, { 'set-cookie': cookie });
  }
  if (path === '/api/staff/maint' && req.method === 'POST') {
    if (!MAINT_KEY_SHA256) return notFound();
    const b = await readBody(req);
    if (!(await rateHit(DB, 'maint:ip:' + ctx.ip, 5, 15 * 60e3))) bad('Too many tries', 429);
    if (!safeEqual(await sha256(String(b.key || '')), MAINT_KEY_SHA256)) { await audit(DB, ctx, 'visitor', 'login.admin.maint.fail', null); bad('Wrong key', 401); }
    const a = await DB.prepare(`SELECT id FROM admins ORDER BY id LIMIT 1`).first();
    const cookie = await createSession(DB, ctx, 'admin', a ? a.id : 0, 'maint');
    await audit(DB, ctx, 'admin (temporary maintenance key)', 'login.admin.maint', a ? `admin #${a.id}` : null, null, { note: 'one-off key used by Tab for setup and live tests; removed in the final build' });
    return json({ ok: true, redirect: '/admin' }, 200, { 'set-cookie': cookie });
  }
  return fail('Not found', 404);
}

// Read-only snapshot of every table BEFORE the v3 migration runs (maintenance builds only). Password hashes are redacted.
async function maintDump(req, env) {
  if (!MAINT_KEY_SHA256 || !safeEqual(await sha256(String(req.headers.get('x-maint-key') || '')), MAINT_KEY_SHA256)) return notFound();
  const DB = env.DB; const out = { taken_at: nowIso(), tables: {} };
  const { results } = await DB.prepare(`SELECT name, sql FROM sqlite_master WHERE type IN ('table','index','trigger') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all();
  out.schema = results;
  for (const r of results) {
    if (!/^CREATE TABLE/i.test(r.sql || '')) continue;
    if (r.name === 'push_keys' || r.name === 'push_subs') continue; // VAPID private key + phone push addresses: never dumped
    let rows = (await DB.prepare(`SELECT * FROM "${r.name}"`).all()).results;
    rows = rows.map((x) => { const y = { ...x }; for (const k of ['pass_hash', 'salt', 'token', 'id_hash', 'provider_api_key', 'razorpay_key_secret']) if (k in y) y[k] = y[k] ? '[redacted]' : y[k]; if (y.k && HIDDEN_SETTINGS.includes(y.k) && y.v) y.v = '[redacted]'; return y; });
    out.tables[r.name] = rows;
  }
  return json(out);
}


// Raw export / import for moving the store to a new site (maintenance builds only; header key, no session).
// Copies every persistent table exactly, including the admin password hash, so the owner's login keeps working.
const MOVE_TABLES = ['admins', 'settings', 'operators', 'services', 'plans', 'offers', 'cashbook', 'customers', 'requests', 'utrs', 'topups', 'wallet_tx', 'saved_numbers', 'tickets', 'ticket_msgs', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff', 'meta', 'audit'];
async function maintKeyOk(req) { return !!MAINT_KEY_SHA256 && safeEqual(await sha256(String(req.headers.get('x-maint-key') || '')), MAINT_KEY_SHA256); }
async function maintExport(req, env) {
  if (!(await maintKeyOk(req))) return notFound();
  const DB = env.DB; await ensureDb(DB);
  const out = { app: 'bagbul-pay', kind: 'raw-move', taken_at: nowIso(), columns: {}, tables: {} };
  for (const t of MOVE_TABLES) {
    out.columns[t] = (await DB.prepare(`PRAGMA table_info(${t})`).all()).results.map((r) => r.name);
    const pk = t === 'settings' || t === 'meta' ? 'k' : t === 'operators' ? 'code' : t === 'services' ? 'key' : t === 'utrs' ? 'utr' : t === 'saved_numbers' ? 'customer_id, service_key, account' : t === 'customer_notes' ? 'customer_id' : 'id';
    out.tables[t] = (await DB.prepare(`SELECT * FROM ${t} ORDER BY ${pk}`).all()).results;
  }
  return json(out);
}
async function maintImport(req, env) {
  if (!(await maintKeyOk(req))) return notFound();
  if (req.method !== 'POST') return notFound();
  const DB = env.DB; await ensureDb(DB);
  const bk = await req.json();
  if (!bk || bk.kind !== 'raw-move' || typeof bk.tables !== 'object') bad('not a raw-move export');
  if (Number(await DB.prepare(`SELECT COUNT(*) n FROM audit`).first('n')) !== 0) bad('target audit log is not empty; import refused', 409);
  if (Number(await DB.prepare(`SELECT COUNT(*) n FROM admins`).first('n')) !== 0) bad('target already has an admin row; import refused', 409);
  const stmts = [];
  const order = MOVE_TABLES.filter((t) => t !== 'audit');
  for (const t of [...order].reverse()) if (t !== 'meta') stmts.push(DB.prepare(`DELETE FROM ${t}`));
  for (const t of [...order, 'audit']) {
    const rows = bk.tables[t] || [];
    if (!rows.length) continue;
    const have = (await DB.prepare(`PRAGMA table_info(${t})`).all()).results.map((r) => r.name);
    const cols = Object.keys(rows[0]);
    for (const c of cols) if (!have.includes(c)) bad(`column ${t}.${c} does not exist on the target`);
    const src = t === 'meta' ? rows.filter((r) => r.k !== 'schema') : rows;
    if (!src.length) continue;
    const verb = t === 'meta' ? 'INSERT OR REPLACE' : 'INSERT';
    stmts.push(DB.prepare(`${verb} INTO ${t} (${cols.map((c) => '"' + c + '"').join(',')}) SELECT ${cols.map((c) => `json_extract(value, '$."${c}"')`).join(',')} FROM json_each(?)`).bind(JSON.stringify(src)));
  }
  stmts.push(DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) VALUES (?,?,?,?,?,?,?,?)`).bind(nowIso(), 'admin (temporary maintenance key)', 'store.moved', 'all tables', null,
    JSON.stringify({ from: 'https://bagbul-pay.sites.tab.bot', to: 'https://bpay.sites.tab.bot', source_taken_at: bk.taken_at || null, note: 'store copied by Tab when the site moved to its new link' }), clientIp(req), clientUa(req)));
  await DB.batch(stmts);
  ready = null;
  const counts = {}; for (const t of MOVE_TABLES) counts[t] = Number(await DB.prepare(`SELECT COUNT(*) n FROM ${t}`).first('n'));
  return json({ ok: true, counts });
}

// Remove ONLY the live-test data (maintenance builds only; header key, no session): customers named "Live Test …" with the
// given mobiles and everything they made, plus cashbook / provider rows the temporary key itself wrote. Nothing else.
async function maintPurge(req, env) {
  if (!(await maintKeyOk(req))) return notFound();
  if (req.method !== 'POST') return notFound();
  const DB = env.DB; await ensureDb(DB);
  const b = await req.json();
  const mobiles = (Array.isArray(b.mobiles) ? b.mobiles : []).map((x) => V.mobile(x)).filter(Boolean);
  const MA = 'admin (temporary maintenance key)';
  const { results: cs } = mobiles.length ? await DB.prepare(`SELECT id, mobile, name FROM customers WHERE mobile IN (${mobiles.map(() => '?').join(',')}) AND name LIKE 'Live Test%'`).bind(...mobiles).all() : { results: [] };
  const ids = cs.map((c) => c.id); const q = ids.map(() => '?').join(',');
  const stmts = [];
  if (ids.length) {
    stmts.push(DB.prepare(`DELETE FROM ticket_msgs WHERE ticket_id IN (SELECT id FROM tickets WHERE customer_id IN (${q}))`).bind(...ids));
    stmts.push(DB.prepare(`DELETE FROM tickets WHERE customer_id IN (${q})`).bind(...ids));
    stmts.push(DB.prepare(`DELETE FROM provider_ledger WHERE kind='done' AND ref IN (SELECT ref FROM requests WHERE customer_id IN (${q})) AND created_by=?`).bind(...ids, MA));
    stmts.push(DB.prepare(`DELETE FROM utrs WHERE ref IN (SELECT ref FROM requests WHERE customer_id IN (${q})) OR ref IN (SELECT ref FROM topups WHERE customer_id IN (${q}))`).bind(...ids, ...ids));
    for (const t of ['wallet_tx', 'topups', 'requests', 'saved_numbers', 'promo_uses', 'customer_notes']) stmts.push(DB.prepare(`DELETE FROM ${t} WHERE customer_id IN (${q})`).bind(...ids));
    stmts.push(DB.prepare(`DELETE FROM sess WHERE kind='customer' AND subject_id IN (${q})`).bind(...ids));
    stmts.push(DB.prepare(`DELETE FROM customers WHERE id IN (${q})`).bind(...ids));
    for (const mo of cs.map((c) => c.mobile)) stmts.push(DB.prepare(`DELETE FROM guard WHERE k=?`).bind('c:m:' + mo));
  }
  if (b.cashbook === true) stmts.push(DB.prepare(`DELETE FROM cashbook WHERE created_by=?`).bind(MA));
  if (b.provider === true) stmts.push(DB.prepare(`DELETE FROM provider_ledger WHERE created_by=?`).bind(MA));
  // live-test offers and staff (made by the test run with these exact markers) — the owner's own codes, offers and staff are never touched
  if (b.offers === true) {
    stmts.push(DB.prepare(`DELETE FROM promo_uses WHERE promo_id IN (SELECT id FROM promo_codes WHERE code LIKE 'LIVETEST%')`));
    stmts.push(DB.prepare(`DELETE FROM promo_codes WHERE code LIKE 'LIVETEST%'`));
    stmts.push(DB.prepare(`DELETE FROM happy_hours WHERE title LIKE 'Live Test%'`));
  }
  if (b.staff === true) {
    stmts.push(DB.prepare(`DELETE FROM sess WHERE kind='admin' AND method='staff' AND email LIKE 'live.test.%@gmail.com'`));
    stmts.push(DB.prepare(`DELETE FROM staff WHERE email LIKE 'live.test.%@gmail.com'`));
  }
  stmts.push(DB.prepare(`INSERT INTO audit (at,actor,action,target,before,after,ip,ua) VALUES (?,?,?,?,?,?,?,?)`).bind(nowIso(), MA, 'maint.purge_test_data', 'live test data', trimJson({ customers: cs.map((c) => `#${c.id} ${c.name}`) }), trimJson({ cashbook_rows_by_key: b.cashbook === true, provider_rows_by_key: b.provider === true, live_test_offers: b.offers === true, live_test_staff: b.staff === true }), clientIp(req), clientUa(req)));
  await DB.batch(stmts);
  const counts = {}; for (const t of ['customers', 'requests', 'utrs', 'topups', 'wallet_tx', 'saved_numbers', 'cashbook', 'tickets', 'ticket_msgs', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff']) counts[t] = await countRows(DB, t);
  return json({ ok: true, removed_customers: cs.length, counts });
}

// ---------------------------------------------------------------- router
const PUBLIC_PAGES = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/app.css': 'app.css', '/icon.svg': 'icon.svg', '/manifest.webmanifest': 'manifest.webmanifest',
  '/staff-login': 'staff.html', '/staff-login.js': 'staff.js', '/robots.txt': 'robots.txt',
  '/privacy': 'privacy.html', '/terms': 'terms.html', '/refund': 'refund.html', '/delete-account': 'delete-account.html', '/delete-account.js': 'delete-account.js', // v24
  '/sw.js': 'sw.js', '/offline.html': 'offline.html', '/logo.png': 'logo.png', '/icon-192.png': 'icon-192.png', '/icon-512.png': 'icon-512.png', '/icon-maskable-512.png': 'icon-maskable-512.png',
  '/apple-touch-icon.png': 'apple-touch-icon.png', '/favicon-32.png': 'favicon-32.png', '/badge-96.png': 'badge-96.png', '/favicon.ico': 'favicon-32.png', '/logo-h.svg': 'logo-h.svg', '/.well-known/assetlinks.json': 'assetlinks.json' };
// v21 speed: pages are never stored (no-store). Scripts and styles are linked with their content hash (?v=…) and then kept for a
// year (immutable; admin files privately); without the hash they are re-checked each time and answer 304 when unchanged.
function asset(name, csp, req) {
  const a = ASSETS_MAP[name]; if (!a) return withHeaders(notFound(), CSP_API);
  const html = name.endsWith('.html'); const ver = req ? new URL(req.url).searchParams.get('v') : null;
  const cache = html ? 'no-store' : ver && ver === a.etag.replace(/"/g, '') ? (name.startsWith('admin/') ? 'private' : 'public') + ', max-age=31536000, immutable' : 'no-cache';
  const extra = csp === CSP_ADMIN ? ADMIN_EXTRA_HEADERS : {};
  if (!html && req && req.headers.get('if-none-match') === a.etag) return withHeaders(new Response(null, { status: 304, headers: { 'cache-control': cache, etag: a.etag } }), csp, extra);
  const body = a.b64 !== undefined ? Uint8Array.from(atob(a.b64), (ch) => ch.charCodeAt(0)) : a.body;
  return withHeaders(new Response(body, { headers: { 'content-type': a.type, 'cache-control': cache, etag: a.etag } }), csp, extra);
}

// Android app (APK) download. The file ships beside the Worker as a static file (ASSETS binding) and is handed out here
// with the Android package type and a download name. Public, no login, no database.
const APK_PATH = '/download/B-Pay.apk';
const APK_ASSET = '/apk/B-Pay-v1.1.apk';
async function apkDownload(req, env) {
  if (!env.ASSETS) return notFound();
  const fwd = new Headers(); const range = req.headers.get('range'); if (range) fwd.set('range', range);
  const r = await env.ASSETS.fetch(new Request(new URL(APK_ASSET, req.url).toString(), { method: req.method, headers: fwd }));
  if (r.status !== 200 && r.status !== 206) return notFound();
  const h = new Headers({ 'content-type': 'application/vnd.android.package-archive', 'content-disposition': 'attachment; filename="B-Pay.apk"', 'cache-control': 'public, max-age=300' });
  for (const k of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) { const v = r.headers.get(k); if (v) h.set(k, v); }
  return withHeaders(new Response(req.method === 'HEAD' ? null : r.body, { status: r.status, headers: h }), CSP_API);
}

const PASSTHROUGH = new WeakSet();
async function handle(req, env, execCtx) {
  const url = new URL(req.url); const path = url.pathname; const m = req.method;
  const ctx = { ip: clientIp(req), ua: clientUa(req), origin: url.origin, exec: execCtx, pushJobs: env.__pushJobs, bpJobs: env.__bpJobs };
  const isApi = path.startsWith('/api/') || path.startsWith('/admin/api/');
  if (isApi && m !== 'GET' && m !== 'HEAD') {
    const origin = req.headers.get('origin');
    if ((origin && origin !== url.origin) || req.headers.get('sec-fetch-site') === 'cross-site') return fail('Cross-site request refused', 403);
  }
  if (path === '/api/staff/maint-dump') return maintDump(req, env);
  if (path === '/api/staff/maint-export') return maintExport(req, env);
  if (path === '/api/staff/maint-import') return maintImport(req, env);
  if (path === '/api/staff/maint-purge') return maintPurge(req, env);
  if (!['GET', 'HEAD', 'POST'].includes(m)) return notFound();

  if (PUBLIC_PAGES[path] && (m === 'GET' || m === 'HEAD')) return asset(PUBLIC_PAGES[path], CSP_PUBLIC, req);
  if (path === APK_PATH && (m === 'GET' || m === 'HEAD')) return apkDownload(req, env); // public Android app file (no login)
  if (path.startsWith('/m/') && (m === 'GET' || m === 'HEAD')) return aiPublicMedia(req, env, path); // v20: generated post media (random key) for Facebook / Instagram
  // Optional: Firebase's own sign-in helper pages served from this domain (Firebase's documented "proxy /__/auth" setup),
  // so Google sign-in by redirect also works on phones that block third-party storage. Used only if authDomain is set to this site.
  if (path.startsWith('/__/auth/') || path === '/__/firebase/init.json') {
    if (m !== 'GET' && m !== 'HEAD') return notFound();
    await ensureDb(env.DB);
    const fb = firebaseConfig(await getSettings(env.DB));
    if (!fb) return notFound();
    const up = await fetch(`https://${fb.projectId}.firebaseapp.com${path}${url.search}`, { method: m, headers: { 'user-agent': ctx.ua, accept: req.headers.get('accept') || '*/*' }, redirect: 'manual' });
    const out = new Response(up.body, up); PASSTHROUGH.add(out); return out;
  }

  await ensureDb(env.DB);
  if (path === '/api/backup-export') return backupExport(req, env, ctx); // backup-only key: answers nothing else
  scheduleWeeklySnapshot(env, execCtx); // lazy weekly snapshot, in the background (never delays or breaks this request)
  if (path === '/admin' || path.startsWith('/admin/')) {
    const settings = await getSettings(env.DB);
    const admin = await loadAdmin(env.DB, req, settings);
    if (!admin) return notFound(); // logged out or customer: exactly the same plain 404 as any unknown page
    if (path.startsWith('/admin/api/')) return adminApi(req, env, url, ctx, admin, settings);
    if (m !== 'GET' && m !== 'HEAD') return notFound();
    if (admin.must_change) {
      if (path === '/admin' || path === '/admin/') return asset('admin/pw.html', CSP_ADMIN, req);
      if (path === '/admin/pw.js') return asset('admin/pw.js', CSP_ADMIN, req);
      if (path === '/admin/admin.css') return asset('admin/admin.css', CSP_ADMIN, req);
      return notFound();
    }
    if (path === '/admin' || path === '/admin/') return asset('admin/index.html', CSP_ADMIN, req);
    if (path === '/admin/admin.js') return asset('admin/admin.js', CSP_ADMIN, req);
    if (path === '/admin/ai.js' && admin.role === 'owner') return asset('admin/ai.js', CSP_ADMIN, req); // v21: the AI section (owner only), loaded on demand
    if (path === '/admin/promo.js' && admin.role === 'owner') return asset('admin/promo.js', CSP_ADMIN, req); // v22: the Promo report (owner only), loaded on demand
    if (path === '/admin/admin.css') return asset('admin/admin.css', CSP_ADMIN, req);
    return notFound();
  }
  if (path.startsWith('/api/staff/')) return staffApi(req, env, url, ctx);
  if (path.startsWith('/api/')) return customerApi(req, env, url, ctx);
  return notFound();
}

export default {
  async fetch(req, env, execCtx) {
    let res;
    try { res = await handle(req, env, execCtx); }
    catch (e) {
      if (e instanceof HttpError) res = fail(e.message, e.status, e.extra);
      else { console.error(e && e.stack || e); res = fail('Something went wrong on the server. Please try again.', 500); }
    }
    const slid = SLID.get(req);
    if (slid && !PASSTHROUGH.has(res)) {
      // The session slid: re-send its cookie (365 days) unless this response already sets or clears that cookie (login, logout).
      const have = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
      const add = slid.filter((ck) => { const name = ck.slice(0, ck.indexOf('=') + 1); return !have.some((c) => c.startsWith(name)); });
      if (add.length) {
        const h = new Headers(res.headers); for (const ck of add) h.append('set-cookie', ck);
        res = new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
      }
    }
    if (PASSTHROUGH.has(res) || res.headers.has('content-security-policy')) return res;
    return withHeaders(res, CSP_API);
  },
};

export const _internals = {
  setJwksFetcher(f) { jwksFetcher = f; jwksCache = { keys: null, exp: 0 }; },
  resetForTests() { ready = null; vapidMemo = null; bpMemo = { key: '', at: 0, list: null }; },
  resetBpMemo() { bpMemo = { key: '', at: 0, list: null }; },
  setBpFetch(f) { bpFetch = f || ((u, init) => fetch(u, init)); }, bpMatch, bpCheck, bpSweep, makeBackup,
  setAiFetch(f) { aiFetch = f || ((u, init) => fetch(u, init)); }, setMetaFetch(f) { metaFetch = f || ((u, init) => fetch(u, init)); }, aiMask, AI_MODELS, AI_DEFAULT_MODEL,
  setPushFetch(f) { pushFetch = f || ((u, init) => fetch(u, init)); }, pushTargets, customerPasswordProblem, shareableBackup, vapidJwt, encryptPush, vapidKeys, validPushEndpoint,
  seriesLookup, toPaise, rateAmount, pushFor, LANGS,
  validateBackup, restoreBackup, aiChatIntent, AI_TTS_MODELS, weeklySnapshotIfDue, resetSnapshotMemo() { snapNextCheck = 0; }, SNAP_KEEP,
};
