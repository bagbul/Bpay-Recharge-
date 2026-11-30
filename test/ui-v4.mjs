// v4 phone UI walk-through (390 px): WhatsApp send, provider balance, support tickets, close-day report.
// usage: ADMIN_PW=... (local) | MAINT_KEY=... (live) node test/ui-v4.mjs BASE OUTDIR MOBILE
// The key/password is read from the environment only and never written anywhere.
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT, MOBILE] = [process.argv[2], process.argv[3], process.argv[4]];
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = []; const facts = {};
const mk = async () => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`)); return { ctx, p }; };
const shot = async (p, n, full = false) => { await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); }); await p.waitForTimeout(350); return p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full }); };
const overflow = async (p, n) => { const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); facts['overflow_' + n] = o; return o; };
const utr = () => String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 900) + 100);
const H = { origin: BASE };
// customer: sign up + two requests through the API (same cookies as the browser page)
const { ctx: cc, p: c } = await mk();
let r = await cc.request.post(BASE + '/api/auth/signup', { data: { name: 'Live Test UI', mobile: MOBILE, dob: '1991-03-03', password: 'ui-test-pass-1' }, headers: H });
facts.signup = r.status();
const r1 = (await (await cc.request.post(BASE + '/api/requests', { data: { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9000054321', amount: '199', utr: utr() }, headers: H })).json()).request;
const r2 = (await (await cc.request.post(BASE + '/api/requests', { data: { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9000054322', amount: '99', utr: utr() }, headers: H })).json()).request;
facts.r1 = r1.ref; facts.r2 = r2.ref;
// admin
const { ctx: ac, p: a } = await mk();
if (process.env.MAINT_KEY) { r = await ac.request.post(BASE + '/api/staff/maint', { data: { key: process.env.MAINT_KEY }, headers: H }); facts.admin_login = r.status(); }
else { await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.fill('#pw', process.env.ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/); facts.admin_login = 200; }
await a.goto(BASE + '/admin#/provider'); await a.waitForSelector('#pset');
await a.click('#pset'); await a.fill('#pa', '5000'); await a.fill('#pn', 'Live test opening balance'); await a.click('#go'); await a.waitForTimeout(700);
await a.click('#ptop'); await a.fill('#pa', '1000'); await a.fill('#pn', 'Live test top up'); await a.click('#go'); await a.waitForTimeout(700);
// Done -> WhatsApp sheet
await a.goto(BASE + '/admin#/pending'); await a.waitForSelector(`.qcard`);
const card1 = a.locator('.qcard', { hasText: '9000054321' }); await card1.locator('[data-done]').click();
await a.waitForSelector('#de'); await a.click('#go'); await a.waitForSelector('#wgo'); await a.waitForTimeout(400);
facts.wa_done_href = await a.getAttribute('#wgo', 'href'); facts.wa_done_text = await a.inputValue('#wt'); facts.wa_to = await a.textContent('#wto');
await overflow(a, 'wa'); await shot(a, 'bagbul-pay-v4-whatsapp-send');
await a.click('[data-close]'); await a.waitForTimeout(300);
const card2 = a.locator('.qcard', { hasText: '9000054322' }); await card2.locator('[data-rej]').click();
await a.waitForSelector('.reasons button'); await a.locator('.reasons button').first().click(); await a.click('#go'); await a.waitForSelector('#wgo'); await a.waitForTimeout(300);
facts.wa_reject_text = await a.inputValue('#wt');
await a.click('[data-t="custom"]'); await a.waitForTimeout(500); facts.wa_custom_text = await a.inputValue('#wt');
await a.click('[data-close]');
// customer reports a problem
await c.goto(BASE + '/#/request/' + r1.ref); await c.waitForSelector('#rpt'); await shot(c, 'c-request-report-button');
await c.click('#rpt'); await c.waitForSelector('#tm'); await c.check('input[value="not_received"]');
await c.fill('#tm', 'Recharge not received yet on 9000054321 <b>bold?</b> & "quotes"'); await overflow(c, 'report'); await shot(c, 'c-report-form');
await c.click('#tf button'); await c.waitForSelector('.thread'); await shot(c, 'c-ticket-open');
// admin support tab
await a.goto(BASE + '/admin#/support'); await a.waitForSelector('.tkrow'); await a.waitForTimeout(500);
facts.badge = await a.textContent('#btk'); await overflow(a, 'support'); await shot(a, 'a-support-list');
await a.locator('.tkrow').first().click(); await a.waitForSelector('#tr'); await a.waitForTimeout(300);
facts.ticket_msg_rendered = await a.locator('.thread .msg').first().innerText();
await a.fill('#tr', 'Sorry for the delay. It is done now, please check.'); await shot(a, 'bagbul-pay-v4-support');
await a.click('#tsend'); await a.waitForTimeout(800);
await c.goto(BASE + '/#/tickets'); await c.waitForSelector('.item'); await c.goto(BASE + '/#/ticket/' + (await c.getAttribute('.list .item', 'href')).split('/').pop());
await c.waitForSelector('.thread'); await c.waitForTimeout(300); facts.customer_sees = await c.locator('.card .kv').first().innerText(); await shot(c, 'c-ticket-replied');
// provider + close day
await a.goto(BASE + '/admin#/provider'); await a.waitForSelector('.net'); await a.waitForTimeout(400);
facts.provider_balance = await a.textContent('.net b'); await overflow(a, 'provider'); await shot(a, 'bagbul-pay-v4-provider-balance');
await a.goto(BASE + '/admin#/income'); await a.waitForSelector('.provcard'); await overflow(a, 'income'); await shot(a, 'a-income-cards');
await a.goto(BASE + '/admin#/closeday'); await a.waitForSelector('#rep'); await a.waitForTimeout(400);
await overflow(a, 'closeday'); await shot(a, 'bagbul-pay-v4-close-day'); await shot(a, 'a-close-day-full', true);
await a.emulateMedia({ media: 'print' }); await shot(a, 'a-close-day-print', true); await a.emulateMedia({ media: 'screen' });
facts.errors = errors;
fs.writeFileSync(OUT + '/ui-facts.json', JSON.stringify(facts, null, 1));
console.log(JSON.stringify(facts, null, 1));
await browser.close();
