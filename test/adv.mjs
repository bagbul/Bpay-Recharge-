
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW] = process.argv.slice(2);
const browser = await chromium.launch();
const c = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/); await p.waitForTimeout(2500);
const menu = () => p.evaluate(() => { const m = document.getElementById('bplangmenu'); if (!m) return null; const r = m.getBoundingClientRect(); const h = document.elementFromPoint(r.left + 20, r.top + 20); return { pos: getComputedStyle(m).position, r: [r.top, r.left, r.width], top: !!(h && m.contains(h)) }; });
// a) page code that stops clicks at document level
await p.evaluate(() => { document.addEventListener('click', (e) => e.stopPropagation(), true); document.querySelector('.hdr').addEventListener('click', (e) => e.stopPropagation()); });
await p.tap('.hdr [data-langopen]'); await p.waitForTimeout(400); console.log('a) stopPropagation on page:', JSON.stringify(await menu()));
await p.keyboard.press('Escape');
// b) stale/missing stylesheet
await p.evaluate(() => document.querySelectorAll('link[rel=stylesheet]').forEach((l) => l.remove()));
await p.tap('.hdr [data-langopen]'); await p.waitForTimeout(400); console.log('b) no stylesheet:', JSON.stringify(await menu()));
await p.keyboard.press('Escape');
// c) the click is lost after the touch (only pointerdown/pointerup reach the page)
await p.evaluate(() => { window.__eat = (e) => { if (e.isTrusted) { e.stopImmediatePropagation(); e.preventDefault(); } }; window.addEventListener('click', window.__eat, true); });
await p.reload(); await p.waitForTimeout(2500);
await p.evaluate(() => { window.addEventListener('click', (e) => { e.stopImmediatePropagation(); }, { capture: true }); });
const b = await p.$('.hdr [data-langopen]'); const bb = await b.boundingBox();
const cdp = await c.newCDPSession(p);
await p.evaluate(() => { const kill = (e) => e.stopImmediatePropagation(); /* registered after lang.js, but simulate a lost click by blocking click entirely */ });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }] });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await p.waitForTimeout(400); console.log('c) touch (pointerup) path:', JSON.stringify(await menu()));
await p.tap('#bplangmenu [data-setlang="hi"]'); await p.waitForTimeout(1200); console.log('c) choose hi ->', await p.evaluate(() => document.documentElement.lang));
await p.evaluate(() => window.BPL.set('en')); await p.waitForTimeout(800);
await browser.close();
