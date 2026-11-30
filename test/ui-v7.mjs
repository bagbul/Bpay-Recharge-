import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, OUT] = process.argv.slice(2);
const browser = await chromium.launch(); const facts = {}; const errors = [];
const AND = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
async function page(ua, mobile) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ua, timezoneId: 'Asia/Kolkata', locale: 'en-IN' });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(BASE + '/'); await p.evaluate(() => localStorage.setItem('bp_lang', 'en'));
  const r = await p.request.post(BASE + '/api/auth/signup', { data: { name: 'Rahim Test', mobile, dob: '1990-05-17', password: 'cust-pass-123' }, headers: { origin: BASE } });
  facts['signup_' + mobile] = r.status(); return p;
}
// login footer (Android, logged out)
{ const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, userAgent: AND }); const p = await ctx.newPage();
  await p.goto(BASE + '/'); await p.evaluate(() => localStorage.setItem('bp_lang', 'en')); await p.reload(); await p.waitForSelector('.getapp', { timeout: 15000 });
  facts.login_link = await p.$eval('.getapp a', (a) => a.getAttribute('href')); await p.screenshot({ path: OUT + '/login.png', fullPage: true }); await ctx.close(); }
{ const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, userAgent: IOS }); const p = await ctx.newPage();
  await p.goto(BASE + '/'); await p.waitForSelector('.auth'); await p.waitForTimeout(500); facts.login_link_ios = await p.$('.getapp') ? 'shown' : 'hidden'; await ctx.close(); }
// Android profile
const p = await page(AND, '9876500011');
await p.goto(BASE + '/#/profile'); await p.waitForSelector('#dlcard', { timeout: 15000 }); await p.waitForTimeout(500);
facts.android = (await p.$eval('#dlcard', (e) => e.innerText)).replace(/\s+/g, ' ');
facts.android_href = await p.$eval('#dlapk', (a) => a.getAttribute('href'));
facts.overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.click('#dlapk')]);
facts.download_name = dl.suggestedFilename(); await dl.saveAs(OUT + '/dl.apk');
await p.$eval('#dlcard', (e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300);
await p.screenshot({ path: OUT + '/android.png' });
// Bengali
await p.click('[data-lang="bn"]'); await p.waitForTimeout(800); await p.goto(BASE + '/#/profile'); await p.waitForSelector('#dlcard'); await p.waitForTimeout(600);
facts.bengali = (await p.$eval('#dlcard', (e) => e.innerText)).replace(/\s+/g, ' ');
await p.$eval('#dlcard', (e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); await p.screenshot({ path: OUT + '/android-bn.png' });
await p.click('[data-lang="en"]'); await p.waitForTimeout(500);
// iPhone
const q = await page(IOS, '9876500022');
await q.goto(BASE + '/#/profile'); await q.waitForSelector('#dlcard'); await q.waitForTimeout(400);
facts.ios = (await q.$eval('#dlcard', (e) => e.innerText)).replace(/\s+/g, ' '); facts.ios_has_apk = !!(await q.$('#dlapk'));
await q.$eval('#dlcard', (e) => e.scrollIntoView({ block: 'center' })); await q.screenshot({ path: OUT + '/ios.png' });
// Inside installed app (TWA referrer)
const r = await page(AND, '9876500033');
await r.evaluate(() => sessionStorage.setItem('bp_inapp', '1'));
await r.goto(BASE + '/#/profile'); await r.waitForSelector('#dlcard'); await r.waitForTimeout(400);
facts.installed = (await r.$eval('#dlcard', (e) => e.innerText)).replace(/\s+/g, ' '); facts.installed_has_apk = !!(await r.$('#dlapk'));
await r.$eval('#dlcard', (e) => e.scrollIntoView({ block: 'center' })); await r.screenshot({ path: OUT + '/installed.png' });
facts.errors = errors; console.log(JSON.stringify(facts, null, 1)); await browser.close();
