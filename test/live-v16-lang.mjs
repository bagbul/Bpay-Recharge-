
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const c = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const menu = () => p.evaluate(() => { const m = document.getElementById('bplangmenu'); if (!m) return null; const r = m.getBoundingClientRect(); const h = document.elementFromPoint(r.left + 20, r.top + 20); return { top: r.top, left: r.left, onTop: !!(h && m.contains(h)) }; });
await p.goto('https://bpay.sites.tab.bot/#/login'); await p.waitForSelector('.auth'); await p.waitForTimeout(1200);
console.log('has new engine', await p.evaluate(() => !!document.querySelector('.auth [data-langopen]')));
await p.tap('.auth [data-langopen]'); await p.waitForTimeout(500); console.log('login menu', JSON.stringify(await menu()));
await p.screenshot({ path: '/tmp/live-login-menu.png' });
await p.tap('#bplangmenu [data-setlang="hi"]'); await p.waitForTimeout(800); console.log('lang', await p.evaluate(() => document.documentElement.lang));
await p.tap('.auth [data-langopen]'); await p.waitForTimeout(400); await p.tap('#bplangmenu [data-setlang="en"]'); await p.waitForTimeout(800); console.log('lang', await p.evaluate(() => document.documentElement.lang));
await p.goto('https://bpay.sites.tab.bot/staff-login'); await p.waitForTimeout(1500);
await p.tap('#langsw'); await p.waitForTimeout(500); console.log('staff-login menu', JSON.stringify(await menu()));
console.log('errs', JSON.stringify(errs)); await browser.close();
