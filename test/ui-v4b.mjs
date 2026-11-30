// v4 batch 2 phone UI walk-through (390 px): Bengali, saved numbers, promo, offers admin, PWA (manifest, service worker, offline page).
// usage: ADMIN_PW=... (local) | MAINT_KEY=... (live) node test/ui-v4b.mjs BASE OUTDIR MOBILE
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT, MOBILE] = [process.argv[2], process.argv[3], process.argv[4]];
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = []; const facts = {}; const untranslated = new Set();
const mk = async (locale = 'en-IN') => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale }); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`)); return { ctx, p }; };
const shot = async (p, n, full = false) => { await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); }); await p.waitForTimeout(400); return p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full }); };
const overflow = async (p, n) => { const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); facts['overflow_' + n] = o; return o; };
const latin = async (p, where) => { const l = await p.evaluate(() => { const out = []; const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (tw.nextNode()) { const n = tw.currentNode; const t = n.nodeValue.trim(); if (!t || !/[A-Za-z]{3,}/.test(t)) continue; const el = n.parentElement; if (!el || el.closest('script,style,svg,[data-noi18n],option') || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue; out.push(t); }
  document.querySelectorAll('[placeholder]').forEach((e) => { const t = e.getAttribute('placeholder'); if (/[A-Za-z]{3,}/.test(t)) out.push('ph:' + t); }); return out; }); l.forEach((t) => untranslated.add(where + ' | ' + t)); };
const utr = () => String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 900) + 100);
const H = { origin: BASE };
// admin: a promo code + a festival offer that is live today + an evening happy hour
const { ctx: ac, p: a } = await mk();
let r;
if (process.env.MAINT_KEY) { r = await ac.request.post(BASE + '/api/staff/maint', { data: { key: process.env.MAINT_KEY }, headers: H }); facts.admin_login = r.status(); }
else { await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.fill('#pw', process.env.ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/); facts.admin_login = 200; }
const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
const in7 = new Date(Date.now() + 330 * 60e3 + 7 * 864e5).toISOString().slice(0, 16);
r = await ac.request.post(BASE + '/admin/api/promos', { data: { code: 'LIVETEST10', kind: 'pct', value: 10, max_cashback: '15', min_amount: '50', valid_to: in7, usage_limit: 5, one_per_customer: true, services: ['mobile'], active: true }, headers: H }); facts.promo_create = r.status();
r = await ac.request.post(BASE + '/admin/api/happy', { data: { kind: 'festival', title: 'Live Test Puja Offer', extra_pct: 2, service_key: 'mobile', start_date: today, end_date: today, active: true }, headers: H }); facts.happy_create = r.status();
r = await ac.request.post(BASE + '/admin/api/happy', { data: { kind: 'happy', title: 'Live Test Evening Hour', extra_pct: 1, days: [5, 6], start_time: '18:00', end_time: '21:00', active: false }, headers: H }); facts.happy2_create = r.status();
await a.goto(BASE + '/admin#/offers'); await a.waitForSelector('#addp'); await a.waitForTimeout(500); await overflow(a, 'offers_admin'); await shot(a, 'bagbul-pay-v4-offers-admin');
await a.click('#addp'); await a.waitForSelector('#pcd'); await overflow(a, 'promo_sheet'); await shot(a, 'a-promo-sheet'); await a.click('[data-close]');
// customer with a Bengali phone: app opens in Bengali
const { ctx: cc, p: c } = await mk('bn-IN');
await c.goto(BASE + '/#/login'); await c.waitForSelector('.auth'); await c.waitForTimeout(500); facts.login_lang = await c.evaluate(() => document.documentElement.lang); await latin(c, 'login'); await shot(c, 'c-login-bn');
r = await cc.request.post(BASE + '/api/auth/signup', { data: { name: 'Live Test BN', mobile: MOBILE, dob: '1992-04-04', password: 'ui-test-pass-2' }, headers: H }); facts.signup = r.status();
await c.goto(BASE + '/#/'); await c.waitForSelector('.offerbar'); await c.waitForTimeout(600); facts.me_lang = (await (await cc.request.get(BASE + '/api/me')).json()).me.lang;
await overflow(c, 'home_bn'); await latin(c, 'home'); await shot(c, 'bagbul-pay-v4-bengali');
for (const h of ['#/pay/mobile', '#/history', '#/wallet', '#/help', '#/profile', '#/numbers', '#/tickets']) { await c.goto(BASE + '/' + h); await c.waitForTimeout(900); await latin(c, h); await overflow(c, 'bn_' + h); }
// error from the server, translated
await c.goto(BASE + '/#/numbers'); await c.waitForSelector('#ngo'); await c.fill('#na', '12'); await c.fill('#nn', 'x'); await c.click('#ngo'); await c.waitForTimeout(600); facts.bn_error = await c.textContent('#ner');
// switch to English with the header button (remembered on the account)
await c.goto(BASE + '/#/'); await c.waitForSelector('[data-langtoggle]'); await c.click('[data-langtoggle]'); await c.waitForTimeout(800);
facts.after_toggle_lang = (await (await cc.request.get(BASE + '/api/me')).json()).me.lang; facts.home_en_sample = (await c.textContent('.sec h2')).trim();
// saved numbers
await c.goto(BASE + '/#/numbers'); await c.waitForSelector('#ngo');
const addNum = async (acc, nick, op) => { await c.selectOption('#ns', 'mobile'); await c.fill('#na', acc); await c.fill('#nn', nick); await c.selectOption('#no', op); await c.selectOption('#nc', 'West Bengal'); await c.click('#ngo'); await c.waitForTimeout(800); };
await addNum('9000077001', 'Maa', 'JIO'); await addNum('9000077002', 'Baba', 'AIRTEL'); await addNum('9000077003', 'My number', 'VI');
await c.waitForSelector('[data-edit]'); await c.locator('.item', { hasText: '9000077002' }).locator('[data-edit]').click(); await c.fill('#nn', 'Baba (office)'); await c.click('#ngo'); await c.waitForTimeout(800);
facts.saved_count = await c.locator('[data-del]').count(); await overflow(c, 'numbers'); await shot(c, 'c-numbers');
await c.goto(BASE + '/#/pay/mobile'); await c.waitForSelector('.mynum'); await c.locator('.mynum', { hasText: 'Maa' }).click(); await c.waitForTimeout(500);
facts.chip_fill = { account: await c.inputValue('#acc'), op_on: await c.locator('.op.on').getAttribute('data-op'), circle: await c.inputValue('#circ') };
await c.fill('#amt', '149'); await c.dispatchEvent('#amt', 'input'); await overflow(c, 'pay_chips'); await shot(c, 'bagbul-pay-v4-saved-numbers');
// promo on the review step
await c.click('#next'); await c.waitForSelector('#pc'); await c.fill('#pc', 'livetest10'); await c.click('#pcgo'); await c.waitForSelector('.promook'); await c.waitForTimeout(500);
facts.review_cb = await c.textContent('.cb'); facts.review_parts = await c.textContent('.cbparts'); await overflow(c, 'promo'); await shot(c, 'bagbul-pay-v4-promo', true);
await c.fill('#utr', utr()); await c.click('#sub'); await c.waitForURL(/#\/done/); await c.waitForTimeout(500); facts.done_text = await c.textContent('.done-wrap');
// PWA: manifest, icons, service worker, offline page
facts.manifest = await (await cc.request.get(BASE + '/manifest.webmanifest')).json();
for (const i of ['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/logo.png']) { const x = await cc.request.get(BASE + i); facts['icon' + i] = `${x.status()} ${x.headers()['content-type']} ${(await x.body()).length}`; }
facts.sw = await c.evaluate(async () => { const reg = await navigator.serviceWorker.ready; return { scope: reg.scope, active: !!reg.active }; });
facts.caches = await c.evaluate(async () => { const ks = await caches.keys(); const out = {}; for (const k of ks) out[k] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname); return out; });
await c.reload(); await c.waitForTimeout(800);
await cc.setOffline(true); await c.goto(BASE + '/?offline-check=1').catch(() => {}); await c.waitForTimeout(800); facts.offline_title = await c.title(); await shot(c, 'c-offline'); await cc.setOffline(false);
await c.goto(BASE + '/#/'); await c.waitForSelector('.nav'); facts.back_online_ok = true;
fs.writeFileSync(`${OUT}/ui-v4b.json`, JSON.stringify({ facts, errors, untranslated: [...untranslated] }, null, 1));
console.log(JSON.stringify({ facts, errors, untranslated: [...untranslated].slice(0, 80) }, null, 1));
await browser.close();
