// v24 phone check (local copy, fake data, 360x800): login screen policy links, the delete-account page, the owner's Delete requests
// and Backup screens, the 10-character password rule and the lock message. usage: node test/ui-v24.mjs <base> <admin-pw> <outdir>
import { chromium, request } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, OUT] = process.argv.slice(2);
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const browser = await chromium.launch();
const mk = async () => { const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); }); return { ctx, p, errs }; };
// customer: login screen
const { p: c, errs: ce } = await mk();
await c.goto(BASE + '/#/login'); await c.waitForSelector('.legal a[href="/privacy"]');
ok(await c.locator('.legal a[href="/delete-account"]').isVisible(), 'login screen shows Delete my account / data');
await c.tap('.seg button[data-m="signup"]'); await c.fill('#nm', 'Test Phone'); await c.fill('#mb', '6000001101'); await c.fill('#db', '1990-05-05'); await c.fill('#pw', 'password123');
await c.tap('#go'); await c.waitForFunction(() => document.getElementById('er').textContent.length > 0);
ok(/too common/.test(await c.textContent('#er')), 'common password refused on screen: ' + await c.textContent('#er'));
await c.screenshot({ path: OUT + '/v24-login.png', fullPage: true });
await c.fill('#pw', 'mango river bicycle'); await c.tap('#go'); await c.waitForURL(/#\/$/);
// lock message (from another "phone")
const { p: x } = await mk(); await x.goto(BASE + '/#/login'); await x.waitForSelector('#f');
for (let i = 0; i < 5; i++) { await x.fill('#mb', '6000001101'); await x.fill('#pw', 'wrong-wrong-' + i); await x.tap('#go'); await x.waitForFunction((n) => document.getElementById('er').textContent.length > 0 && !document.getElementById('go').disabled, i); await x.evaluate(() => { document.getElementById('er').textContent = ''; }); }
await x.fill('#pw', 'wrong-again'); await x.tap('#go'); await x.waitForFunction(() => document.getElementById('er').textContent.length > 0);
const lockMsg = await x.textContent('#er'); ok(/paused for \d+ min/.test(lockMsg), 'lock message: ' + lockMsg);
await x.screenshot({ path: OUT + '/v24-lock.png' });
// customer asks for deletion
await c.goto(BASE + '/#/profile'); await c.waitForSelector('a[href="/delete-account"]'); await c.tap('a[href="/delete-account"]');
await c.waitForSelector('#dform:not([hidden])'); await c.fill('#dreason', 'Not using it any more'); await c.fill('#dconf', 'DELETE'); await c.tap('#dgo');
await c.waitForSelector('#dcancel:not([hidden])'); ok(/sent on/.test(await c.textContent('#dmsg')), 'delete request sent');
await c.screenshot({ path: OUT + '/v24-delete.png', fullPage: true });
ok(ce.length === 0, 'customer pages: no errors ' + ce.join(' | '));
// owner
const { p, errs } = await mk();
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/);
await p.waitForSelector('.stats .stat');
await p.goto(BASE + '/admin#/more'); await p.waitForSelector('a[data-go="#/deletes"]'); await p.tap('a[data-go="#/deletes"]');
await p.waitForSelector('[data-del]'); await p.waitForTimeout(900); ok((await p.textContent('#v, main').catch(() => p.textContent('body'))).includes('Not using it any more'), 'owner sees the request with the reason');
await p.screenshot({ path: OUT + '/v24-admin-deletes.png' });
await p.goto(BASE + '/admin#/backup'); await p.waitForSelector('#fullsh'); await p.locator('#fullsh').scrollIntoViewIfNeeded();
await p.screenshot({ path: OUT + '/v24-admin-backup.png' });
await p.goto(BASE + '/admin#/security'); await p.waitForTimeout(800);
const sec = await p.textContent('body'); ok(/Allow customer password login/.test(sec), 'security: switch label'); ok(/8 hours/.test(sec), 'security: session rule shown');
await p.screenshot({ path: OUT + '/v24-admin-security.png', fullPage: true });
ok(errs.length === 0, 'admin pages: no errors ' + errs.join(' | '));
await browser.close(); console.log(fails ? fails + ' FAILED' : 'all ok'); process.exit(fails ? 1 : 0);
