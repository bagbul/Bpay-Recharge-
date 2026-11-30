// Phone + desktop UI walk-through. usage: ADMIN_PW=... | MAINT_KEY=... node test/e2e-ui.mjs BASE OUTDIR [mobile]
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT, MOBILE] = [process.argv[2], process.argv[3], process.argv[4] || ('70019' + String(Date.now()).slice(-5))];
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const mk = async (w, h, mobile) => { const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile }); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`[${w}] console: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`[${w}] pageerror: ${e.message}`)); return { ctx, p }; };
const log = (...a) => console.log(...a);
const shot = (p, n, full = false) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full });
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// ---------------- customer (390 px)
const { p: c } = await mk(390, 844, true);
await c.goto(BASE + '/#/login'); await c.waitForSelector('.auth');
await shot(c, 'c01-login');
await c.click('.seg button[data-m="signup"]');
await c.fill('#nm', 'Test Customer A'); await c.fill('#mb', MOBILE); await c.fill('#pw', 'test-pass-1234'); await c.click('#go');
await c.waitForSelector('.wallet'); await c.waitForTimeout(400);
log('home overflow', await overflow(c)); await shot(c, 'c02-home');
await c.click('a.svc[href="#/pay/mobile"]'); await c.waitForSelector('#acc');
await c.fill('#acc', '7001234567'); await c.waitForSelector('.suggest', { timeout: 5000 }).catch(() => log('no suggestion shown'));
await c.waitForTimeout(800);
log('suggestion:', await c.textContent('#sug').catch(() => ''), 'plans shown:', await c.locator('.plan').count());
await shot(c, 'c03-recharge'); await shot(c, 'c03-recharge-full', true);
if (await c.locator('.plan').count()) await c.locator('.plan').first().click(); else await c.fill('#amt', '199');
await c.click('#next'); await c.waitForSelector('#sub'); await c.waitForTimeout(500);
log('review overflow', await overflow(c)); await shot(c, 'c04-pay'); await shot(c, 'c04-pay-full', true);
const utr = String(Date.now()).slice(-12).padStart(12, '7');
await c.fill('#utr', utr); await c.click('#sub'); await c.waitForSelector('.done-wrap'); await c.waitForTimeout(900);
await shot(c, 'c05-done');
log('customer submitted utr', utr);
fs.writeFileSync(`${OUT}/state.json`, JSON.stringify({ mobile: MOBILE, utr }));

// ---------------- admin (390 px then desktop)
const { p: a } = await mk(390, 844, true);
if (process.env.MAINT_KEY) {
  await a.goto(BASE + '/staff-login');
  const r = await a.evaluate(async (key) => (await fetch('/api/staff/maint', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) })).status, process.env.MAINT_KEY);
  log('maint login', r);
} else {
  await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await shot(a, 'a00-staff-login');
  await a.fill('#pw', process.env.ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/);
}
await a.goto(BASE + '/admin'); await a.waitForSelector('.qcard, .empty'); await a.waitForTimeout(500);
log('admin pending overflow', await overflow(a)); await shot(a, 'a01-pending'); await shot(a, 'a01-pending-full', true);
if (await a.locator('.qcard').count()) { await a.locator('[data-done]').first().click(); await a.waitForSelector('#sheet .sh'); await a.waitForTimeout(400); await shot(a, 'a02-done-sheet'); await a.click('#sheet [data-close]'); }
for (const v of ['home', 'income', 'customers', 'more', 'settings', 'security', 'backup', 'rates', 'plans', 'audit']) {
  await a.goto(BASE + '/admin#/' + v); await a.waitForTimeout(900);
  log('admin', v, 'overflow', await overflow(a)); await shot(a, 'a-' + v);
}
const { p: d } = await mk(1440, 900, false);
await d.context().addCookies(await a.context().cookies());
for (const v of ['pending', 'home', 'income']) { await d.goto(BASE + '/admin#/' + v); await d.waitForTimeout(1000); await shot(d, 'd-' + v); }
const { p: dc } = await mk(1440, 900, false);
await dc.context().addCookies(await c.context().cookies());
await dc.goto(BASE + '/#/'); await dc.waitForSelector('.wallet'); await dc.waitForTimeout(400); await shot(dc, 'd-customer-home');
log('ERRORS', JSON.stringify(errors, null, 1));
await browser.close();
