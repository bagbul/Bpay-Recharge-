
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const BASE = process.argv[2], PW = process.argv[3];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
const a = await ctx.newPage(); const errs = []; a.on('pageerror', (e) => errs.push(e.message)); a.on('console', m => { if (m.type()==='error') errs.push('console:'+m.text()); });
await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.waitForTimeout(500);
await a.fill('#pw', PW); await a.tap('#go'); await a.waitForURL(/\/admin/); await a.waitForTimeout(2500);
const info = await a.evaluate(() => { const b = document.querySelector('.hdr [data-langopen]'); if (!b) return 'no button'; const r = b.getBoundingClientRect(); const x = r.left + r.width/2, y = r.top + r.height/2; const top = document.elementFromPoint(x, y); return { r: [r.left, r.top, r.width, r.height], top: top && (top.outerHTML.slice(0,120)), same: top === b || b.contains(top) }; });
console.log('btn', JSON.stringify(info));
await a.tap('.hdr [data-langopen]'); 
for (const t of [0, 100, 400, 1500]) { await a.waitForTimeout(t); console.log('menu after', t, await a.evaluate(() => { const m = document.getElementById('bplangmenu'); if (!m) return null; const r = m.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, getComputedStyle(m).display]; })); }
await a.screenshot({ path: process.argv[4] || '/tmp/repro.png' });
console.log('errs', JSON.stringify(errs)); await browser.close();
