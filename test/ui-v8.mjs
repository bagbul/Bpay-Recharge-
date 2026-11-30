
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, CTOK] = process.argv.slice(2); const OUT='/home/user/tab/files';
const browser = await chromium.launch(); const facts = {}; const errors = [];
const AND = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const mk = async () => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: AND, timezoneId: 'Asia/Kolkata', locale: 'en-IN' });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); return [ctx, p]; };
// 1) staff login with the checkbox
{ const [ctx, p] = await mk();
  await p.goto(BASE + '/staff-login'); await p.waitForSelector('#rem'); await p.waitForTimeout(1500);
  await p.check('#rem');
  facts.gbtn_visible = await p.isVisible('#gbtn'); facts.form_visible = await p.isVisible('#f');
  facts.overflow_login = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await p.screenshot({ path: OUT + '/bpay-remember-phone.png' });
  await p.fill('#pw', 'local-test-admin-pw-123');
  await Promise.all([p.waitForURL('**/admin**', { timeout: 15000 }), p.click('#go')]);
  const ck = (await ctx.cookies()).find((c) => c.name === 'bpa'); facts.cookie_days = ck ? Math.round((ck.expires - Date.now() / 1000) / 86400) : null;
  await p.goto(BASE + '/admin#/security'); await p.waitForSelector('#devbox .row', { timeout: 15000 }); await p.waitForTimeout(500);
  facts.devbox = (await p.$eval('#devbox', (e) => e.innerText)).replace(/\s+/g, ' ');
  await p.$eval('#devbox', (e) => e.scrollIntoView({ block: 'start' })); await p.waitForTimeout(300);
  await p.screenshot({ path: '/tmp/bp8-devices.png' });
  await ctx.close(); }
// 2) customer without mobile
{ const [ctx, p] = await mk();
  await ctx.addCookies([{ name: 'bpc', value: CTOK, url: BASE }]);
  await p.goto(BASE + '/'); await p.evaluate(() => localStorage.setItem('bp_lang', 'en'));
  await p.goto(BASE + '/#/wallet'); await p.reload(); await p.waitForSelector('#amf', { timeout: 15000 }); await p.waitForTimeout(500);
  facts.add_en = (await p.$eval('.auth', (e) => e.innerText)).replace(/\s+/g, ' ');
  facts.overflow_mob = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await p.fill('#amb', '5123456789'); await p.click('#amgo'); await p.waitForTimeout(300); facts.err_client = await p.$eval('#amer', (e) => e.textContent);
  await p.fill('#amb', ''); await p.$eval('#amer', (e) => e.textContent = '');
  await p.screenshot({ path: OUT + '/bpay-customer-add-mobile.png' });
  await p.click('[data-langtoggle]'); await p.waitForTimeout(800);
  facts.add_bn = (await p.$eval('.auth', (e) => e.innerText)).replace(/\s+/g, ' ');
  await p.screenshot({ path: '/tmp/bp8-add-mobile-bn.png' });
  await p.click('[data-langtoggle]'); await p.waitForTimeout(500);
  // server-side duplicate (seeded password customer 9800000001 does not exist here; use a fresh signup)
  await p.fill('#amb', '7001234567'); await p.click('#amgo'); await p.waitForTimeout(2500); facts.after_err = await p.$eval('#amer', (e) => e.textContent).catch(() => 'gone');
  facts.after_save_hash = await p.evaluate(() => location.hash); facts.home_loaded = !!(await p.$('.nav'));
  await ctx.close(); }
facts.errors = errors; console.log(JSON.stringify(facts, null, 1)); await browser.close();
