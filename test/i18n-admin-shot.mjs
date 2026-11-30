
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, LANG, OUTDIR, PW] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript((l) => { try { if (!sessionStorage.getItem('lset')) { localStorage.setItem('bp_lang', l); localStorage.setItem('bp_lang_at', String(Date.now())); sessionStorage.setItem('lset', '1'); } } catch (_) {} }, LANG);
const a = await ctx.newPage(); const errs = []; a.on('pageerror', (e) => errs.push(e.message));
await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.waitForTimeout(500);
await a.screenshot({ path: `${OUTDIR}/staff-${LANG}.png` });
await a.fill('#pw', PW); await a.click('#go'); await a.waitForURL(/\/admin/); await a.waitForTimeout(2000);
await a.screenshot({ path: `${OUTDIR}/admin-pending-${LANG}.png` });
await a.goto(BASE + '/admin#/settings'); await a.waitForTimeout(2000);
await a.screenshot({ path: `${OUTDIR}/admin-settings-${LANG}.png`, fullPage: true });
const me = await a.evaluate(async () => (await (await fetch('/admin/api/me')).json()).lang);
console.log('server lang', me, JSON.stringify(errs)); await browser.close();
