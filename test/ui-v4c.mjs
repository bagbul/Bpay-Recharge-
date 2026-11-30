// v4 batch 3 phone UI walk-through (390 px): fraud flags, Needs attention, notes/tags, staff accounts, staff's own view, receipt.
// usage: ADMIN_PW=... (local) | MAINT_KEY=... (live) node test/ui-v4c.mjs BASE OUTDIR MOBILE_PREFIX(8 digits) [STAFF_COOKIE]
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT, PFX, STAFF_COOKIE] = [process.argv[2], process.argv[3], process.argv[4], process.argv[5]];
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = []; const facts = {};
const mk = async () => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`)); return { ctx, p }; };
const shot = async (p, n, full = false) => { await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); }); await p.waitForTimeout(400); return p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full }); };
const overflow = async (p, n) => { const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); facts['overflow_' + n] = o; return o; };
let un = 0; const utr = () => String(Date.now()).slice(-8) + String(100 + (un++)).padStart(4, '0');
const H = { origin: BASE };
const cust = async (mobile, name, pw) => { const { ctx, p } = await mk();
  let r = await ctx.request.post(BASE + '/api/auth/signup', { data: { name, mobile, dob: '1990-01-01', password: pw || 'ui-test-pass-3' }, headers: H }); facts['signup_' + mobile] = r.status();
  if (r.status() !== 200) { r = await ctx.request.post(BASE + '/api/auth/login', { data: { mobile, password: pw || 'ui-test-pass-3' }, headers: H }); facts['login_' + mobile] = r.status(); }
  return { ctx, p }; };
const sub = async (ctx, extra) => { const j = await (await ctx.request.post(BASE + '/api/requests', { data: { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000066001', amount: '99', utr: utr(), ...extra }, headers: H })).json(); if (!j.ok) { console.log('submit refused:', JSON.stringify(j)); throw new Error('submit refused'); } return j; };
const { ctx: ac, p: a } = await mk();
if (process.env.ADMIN_COOKIE) { await ac.addCookies([{ name: '__Host-bpa', value: process.env.ADMIN_COOKIE, url: BASE, secure: true }]); facts.admin_login = (await ac.request.get(BASE + '/admin/api/me')).status(); }
else if (process.env.MAINT_KEY) { const r = await ac.request.post(BASE + '/api/staff/maint', { data: { key: process.env.MAINT_KEY }, headers: H }); facts.admin_login = r.status(); }
else { await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.fill('#pw', process.env.ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/); facts.admin_login = 200; }
const A = await cust(process.env.A_MOBILE || PFX + '01', 'Live Test Flag', process.env.A_PW); const B = await cust(process.env.B_MOBILE || PFX + '02', 'Live Test Receipt', process.env.B_PW);
const A_MOB = process.env.A_MOBILE || PFX + '01';
// three rejected requests for A, then a repeat of the same number + amount, then a used-UTR try
for (let i = 0; i < 3; i++) { const r = await sub(A.ctx, { account: '90000660' + (10 + i) }); const id = (await (await ac.request.get(BASE + '/admin/api/requests?q=' + r.request.ref)).json()).requests[0].id; await ac.request.post(BASE + `/admin/api/requests/${id}/reject`, { data: { reason: 'Duplicate request' }, headers: H }); }
const used = utr(); await sub(B.ctx, { account: '9000066099', utr: used, amount: '10' });
facts.utr_reuse = (await A.ctx.request.post(BASE + '/api/requests', { data: { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000066098', amount: '10', utr: used }, headers: H })).status();
const f1 = await sub(A.ctx, { account: '9000066050', amount: '149' }); const f2 = await sub(A.ctx, { account: '9000066050', amount: '149' });
// receipt request for B: done by the shop
const rb = await sub(B.ctx, { account: '9000066077', amount: '239' });
const rbid = (await (await ac.request.get(BASE + '/admin/api/requests?q=' + rb.request.ref)).json()).requests[0].id;
facts.done_b = (await ac.request.post(BASE + `/admin/api/requests/${rbid}/done`, { data: {}, headers: H })).status();
// Watch tag through the customer sheet
await a.goto(BASE + '/admin#/customers'); await a.waitForSelector('[data-id]'); await a.locator('.row[data-id]', { hasText: A_MOB }).click(); await a.waitForSelector('#ngo');
await a.check('.chips input[value="Watch"]'); await a.fill('#cnote', 'Three rejects this month — check UTR carefully'); await a.click('#ngo'); await a.waitForTimeout(800);
await overflow(a, 'cust_sheet'); await shot(a, 'a-customer-notes'); await a.click('#sheet [data-close]'); await a.waitForTimeout(300); await a.waitForSelector('[data-tg="Watch"]'); await a.click('[data-tg="Watch"]'); await a.waitForTimeout(700);
facts.watch_filter = await a.locator('.row[data-id]').count(); await shot(a, 'a-customers-watch');
// pending with flags
await a.goto(BASE + '/admin#/pending'); await a.waitForSelector('.qcard.flagged'); await a.waitForTimeout(600);
await a.evaluate(() => { const c = document.querySelector('.qcard.flagged'); c.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); });
facts.flag_texts = await a.locator('.qcard.flagged').first().locator('.flag').allTextContents(); await overflow(a, 'pending_flags'); await shot(a, 'bagbul-pay-v4-fraud-flags');
await a.goto(BASE + '/admin#/home'); await a.waitForSelector('.attn'); facts.attention = await a.locator('.attn .row').count(); await shot(a, 'a-dashboard-attention', true);
// staff accounts
await a.goto(BASE + '/admin#/security'); await a.waitForSelector('#sadd');
await a.fill('#sem', 'live.test.staff@gmail.com'); await a.selectOption('#srl', 'staff'); await a.fill('#snm', 'Live Test Staff'); await a.click('#sadd'); await a.waitForTimeout(800);
await a.fill('#sem', 'live.test.manager@gmail.com'); await a.selectOption('#srl', 'manager'); await a.fill('#snm', 'Live Test Manager'); await a.click('#sadd'); await a.waitForTimeout(800);
await a.evaluate(() => { const d = document.querySelector('#staffbox details'); if (d) d.open = true; document.getElementById('staffbox').scrollIntoView({ block: 'start' }); window.scrollBy(0, -64); });
facts.staff_rows = await a.locator('#staffbox [data-rm]').count(); await overflow(a, 'staff'); await shot(a, 'bagbul-pay-v4-staff');
await a.locator('#staffbox .row', { hasText: 'live.test.manager' }).locator('[data-act]').click({ trial: true });
// the staff member's own screen (local run only: a session made directly in the local test database)
if (STAFF_COOKIE) {
  const { ctx: sc, p: s } = await mk(); await sc.addCookies([{ name: 'bpa', value: STAFF_COOKIE, url: BASE }]);
  await s.goto(BASE + '/admin#/pending'); await s.waitForSelector('.qcard'); await s.waitForTimeout(500);
  facts.staff_nav = await s.locator('.bnav a span:not(.badge)').allTextContents(); facts.staff_money = await s.locator('.qcard .money').first().textContent();
  await shot(s, 'a-staff-view'); await s.goto(BASE + '/admin#/settings'); await s.waitForTimeout(800); facts.staff_settings_view = await s.textContent('#htitle');
  facts.staff_api_settings = (await sc.request.get(BASE + '/admin/api/settings')).status();
}
// customer receipt
await B.p.goto(BASE + '/#/request/' + rb.request.ref); await B.p.waitForSelector('#rcp'); await B.p.click('#rcp'); await B.p.waitForSelector('img.rcpt'); await B.p.waitForTimeout(700);
await overflow(B.p, 'receipt'); await shot(B.p, 'c-receipt-sheet');
const dataUrl = await B.p.evaluate(() => { const img = document.querySelector('img.rcpt'); const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight; cv.getContext('2d').drawImage(img, 0, 0); return cv.toDataURL('image/png'); });
fs.writeFileSync(`${OUT}/bagbul-pay-v4-receipt.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
facts.receipt_other = (await A.ctx.request.get(BASE + `/api/requests/${rb.request.ref}/receipt`)).status();
facts.receipt_pending = (await A.ctx.request.get(BASE + `/api/requests/${f1.request.ref}/receipt`)).status();
facts.customer_sees_flags = /Watch|flags|Three rejects/.test(await (await A.ctx.request.get(BASE + '/api/me')).text()) || /Watch|flags|Three rejects/.test(await (await A.ctx.request.get(BASE + `/api/requests/${f2.request.ref}`)).text());
fs.writeFileSync(`${OUT}/ui-v4c.json`, JSON.stringify({ facts, errors }, null, 1));
console.log(JSON.stringify({ facts, errors }, null, 1));
await browser.close();
