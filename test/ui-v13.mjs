
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT] = [process.argv[2], process.argv[3]]; fs.mkdirSync(OUT, { recursive: true });
const facts = {}; const errors = [];
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const browser = await chromium.launch();
async function run(label, startPath, clickGo) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(label + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(label + ': ' + m.text()); });
  const navs = []; p.on('framenavigated', (f) => { if (f === p.mainFrame()) navs.push(f.url()); });
  await p.goto(BASE + startPath); await p.waitForTimeout(800);
  await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', process.env.ADMIN_PW); await p.click('#go'); await p.waitForURL(/\/admin/);
  await p.waitForSelector('#fixal #fixgo', { timeout: 15000 }); await p.waitForTimeout(2500);
  facts[label + '_card'] = (await p.textContent('#fixal')).replace(/\s+/g, ' ').trim();
  facts[label + '_ptest_visible'] = await p.isVisible('#ptest');
  facts[label + '_dl_href'] = await p.$eval('#fixdl', (a) => a.getAttribute('href')).catch(() => null);
  if (clickGo) {
    let intentUrl = null;
    p.on('request', (r) => { if (r.url().startsWith('intent:')) intentUrl = r.url(); });
    await p.evaluate(() => { window.__nav = null; });
    await p.click('#fixgo').catch((e) => errors.push(label + ' click: ' + e.message)); await p.waitForTimeout(800);
    facts[label + '_navs_after'] = navs.slice(-3); facts[label + '_intent'] = intentUrl;
    facts[label + '_guide_visible'] = await p.isVisible('#fixguide').catch(() => false);
  }
  await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); });
  const el = await p.$('#fixal'); await el.scrollIntoViewIfNeeded();
  await el.screenshot({ path: OUT + '/card-' + label + '.png' });
  await p.screenshot({ path: OUT + '/page-' + label + '.png' });
  await ctx.close();
}
await run('app11', '/?bpay_app=2', false);
await run('browser', '/', true);
await run('app10', '/', false).catch((e) => errors.push('app10 ' + e.message));
console.log(JSON.stringify({ facts, errors }, null, 1)); await browser.close();
