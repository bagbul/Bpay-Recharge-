// v18 admin nav order + default screen in Android-like emulation (360x800, touch). usage: node test/ui-v18-nav.mjs <base> <admin-pw> [shot.png]
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, SHOT] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/);
await p.waitForSelector('.stats .stat'); await p.waitForTimeout(800);
ok(!/#\/pending/.test(p.url()), 'after login it opens on Home: ' + p.url());
const order = await p.$$eval('.bnav a', (as) => as.map((a) => a.dataset.v)); ok(order.join() === 'home,pending,ai,income,support,customers,more', 'bottom bar order ' + order);
const on = await p.$eval('.bnav a.on', (a) => a.dataset.v); ok(on === 'home', 'Home is highlighted: ' + on);
const t = await p.$eval('#htitle', (h) => h.textContent); ok(/Dashboard/.test(t), 'title ' + t);
const pcount = await p.$eval('#pcn', (e) => e.textContent); console.log('pending chip', pcount);
if (SHOT) await p.screenshot({ path: SHOT });
await p.locator('.bnav a[data-v="pending"]').tap(); await p.waitForTimeout(1200);
ok(/#\/pending$/.test(p.url()) && (await p.$('#q')) !== null, 'tapping Pending opens Pending');
await p.goto(BASE + '/admin'); await p.waitForSelector('.stats .stat'); ok(true, 'app open (/admin) lands on Home again');
await p.goto(BASE + '/admin#/pending'); await p.waitForSelector('#q'); ok((await p.$eval('.bnav a.on', (a) => a.dataset.v)) === 'pending', 'alert link /admin#/pending opens Pending');
await p.goto(BASE + '/admin#/settings'); await p.waitForTimeout(1200); ok((await p.$eval('#htitle', (h) => h.textContent)) === 'Settings', 'deep link #/settings still opens Settings');
// an alert tapped while the app is open: the service worker posts bp-nav; simulate the message
await p.goto(BASE + '/admin'); await p.waitForSelector('.stats .stat');
const hasSW = await p.evaluate(() => !!navigator.serviceWorker);
if (hasSW) { await p.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'bp-nav', hash: '#/pending' } }))); await p.waitForTimeout(1200); ok(/#\/pending$/.test(p.url()), 'open app + alert tap goes to Pending'); }
ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
await browser.close(); console.log(fails ? fails + ' FAILED' : 'ALL OK'); process.exit(fails ? 1 : 0);
