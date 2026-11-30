
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, OUTDIR] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/#/login'); await p.waitForSelector('.auth');
const first = await p.evaluate(() => document.documentElement.lang); console.log('first visit lang', first);
const cj = (pp, b) => p.evaluate(async ([pp, b]) => { const r = await fetch(pp, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [pp, b]);
console.log('signup', (await cj('/api/auth/signup', { name: 'Rahim Sk', mobile: '9832011122', dob: '1995-02-03', password: 'cust-pass-123' })).s);
await cj('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876541234', amount: '299', utr: '512398765401' });
await cj('/api/requests', { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9733012345', amount: '199', utr: '512398765402' });
for (const l of ['en', 'bn', 'hi']) {
  await p.goto(BASE + '/'); await p.waitForSelector('[data-langopen]'); await p.waitForTimeout(800);
  if (l !== 'en') { await p.click('[data-langopen]'); await p.waitForTimeout(200); await p.click(`[data-setlang="${l}"]`); await p.waitForTimeout(1200); }
  await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); window.scrollTo(0, 0); }); await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUTDIR}/bpay-lang-${l}.png` });
  const me = await cj('/api/me'); console.log(l, 'html lang', await p.evaluate(() => document.documentElement.lang), 'account lang', me.j.me.lang, 'overflow', await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
}
console.log(JSON.stringify(errs)); await browser.close();
