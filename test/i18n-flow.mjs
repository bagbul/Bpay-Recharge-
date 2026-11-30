
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, LANG, OUTDIR] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript((l) => { try { if (!sessionStorage.getItem('lset')) { localStorage.setItem('bp_lang', l); sessionStorage.setItem('lset', '1'); } } catch (_) {} }, LANG);
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const hide = () => p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); });
await p.goto(BASE + '/#/login'); await p.waitForSelector('.auth'); await p.waitForTimeout(600);
await p.click('[data-langopen]'); await p.waitForTimeout(300); await p.screenshot({ path: `${OUTDIR}/login-menu-${LANG}.png` });
await p.keyboard.press('Escape');
const cj = (pp, b) => p.evaluate(async ([pp, b]) => { const r = await fetch(pp, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [pp, b]);
console.log('signup', (await cj('/api/auth/signup', { name: 'Rahim Sk', mobile: LANG === 'hi' ? '9832011155' : LANG === 'bn' ? '9832011166' : '9832011177', dob: '1995-02-03', password: 'cust-pass-123' })).s);
await p.goto(BASE + '/#/pay/mobile'); await p.waitForTimeout(1000);
await p.fill('#acc', '9876500011'); await p.waitForTimeout(800);
try { await p.selectOption('#opsel', { index: 1 }); } catch (_) {}
try { await p.selectOption('#circ', { index: 1 }); } catch (_) {}
await p.fill('#amt', '199'); await p.waitForTimeout(600); await hide();
await p.screenshot({ path: `${OUTDIR}/details-${LANG}.png`, fullPage: true });
await p.click('#next'); await p.waitForTimeout(1500); await hide();
await p.screenshot({ path: `${OUTDIR}/review-${LANG}.png`, fullPage: true });
await p.fill('#utr', '512398700001'); await p.click('#sub'); await p.waitForTimeout(1500); await hide();
await p.screenshot({ path: `${OUTDIR}/done-${LANG}.png`, fullPage: true });
await p.goto(BASE + '/#/profile'); await p.waitForTimeout(1000); await hide();
await p.screenshot({ path: `${OUTDIR}/profile-${LANG}.png`, fullPage: true });
await p.goto(BASE + '/#/wallet'); await p.waitForTimeout(1000); await hide();
await p.screenshot({ path: `${OUTDIR}/wallet-${LANG}.png`, fullPage: true });
console.log(JSON.stringify(errs)); await browser.close();
