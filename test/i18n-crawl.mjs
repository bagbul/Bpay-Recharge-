
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const [BASE, LANG, OUT, ADMIN_PW, SHOTS] = process.argv.slice(2);
const browser = await chromium.launch();
const found = new Map(); const errors = [];
async function collect(p, where) {
  await p.waitForTimeout(700);
  const list = await p.evaluate(() => {
    const out = []; const SK = 'script,style,svg,textarea,[data-noi18n],noscript';
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) { const n = tw.currentNode; const pe = n.parentElement; if (!pe || pe.closest(SK)) continue;
      const cs = getComputedStyle(pe); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const t = n.nodeValue.replace(/\s+/g, ' ').trim(); if (/[A-Za-z]{2}/.test(t)) out.push(t); }
    for (const el of document.querySelectorAll('[placeholder],[title],[aria-label]')) { if (el.closest('[data-noi18n]')) continue; for (const a of ['placeholder', 'title', 'aria-label']) { const v = el.getAttribute(a); if (v && /[A-Za-z]{2}/.test(v)) out.push('@' + v); } }
    return out;
  });
  for (const t of list) { if (!found.has(t)) found.set(t, where); }
}
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript((l) => { try { if (!sessionStorage.getItem('lset')) { localStorage.setItem('bp_lang', l); sessionStorage.setItem('lset', '1'); } } catch (_) {} }, LANG);
const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.dismiss().catch(() => {}));
// logged out
await p.goto(BASE + '/#/login'); await p.waitForSelector('.auth'); await collect(p, 'login');
const tabs = await p.$$('.seg button'); if (tabs[1]) { await tabs[1].click(); await collect(p, 'signup'); }
await p.goto(BASE + '/staff-login'); await collect(p, 'staff-login');
// customer
await p.goto(BASE + '/');
const cj = (pp, b) => p.evaluate(async ([pp, b]) => { const r = await fetch(pp, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [pp, b]);
// admin first, to switch add-money on
const pa = await ctx.newPage(); pa.on('pageerror', (e) => errors.push('admin: ' + e.message)); pa.on('dialog', (d) => d.dismiss().catch(() => {}));
const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctxA.addInitScript((l) => { try { localStorage.setItem('bp_lang', l); } catch (_) {} }, LANG);
const a = await ctxA.newPage(); a.on('pageerror', (e) => errors.push('admin: ' + e.message)); a.on('dialog', (d) => d.dismiss().catch(() => {}));
await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.fill('#pw', ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/);
const aj = (pp, b) => a.evaluate(async ([pp, b]) => { const r = await fetch('/admin/api' + pp, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; }, [pp, b]);
await aj('/settings', { add_money_enabled: true, allow_wallet_use: true, announcement: '' });
await pa.close();
console.log('signup', (await cj('/api/auth/signup', { name: 'Rahim Sk', mobile: '9832011122', dob: '1995-02-03', password: 'cust-pass-123' })).s);
const r1 = await cj('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876541234', amount: '299', utr: '512398765401' });
const r2 = await cj('/api/requests', { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9733012345', amount: '199', utr: '512398765402' });
const t1 = await cj('/api/wallet/topup', { amount: '500', utr: '512398765403' });
console.log('reqs', r1.s, r2.s, t1.s);
await p.goto(BASE + '/'); await p.waitForTimeout(1200);
if (SHOTS) { await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); }); await p.waitForTimeout(400); await p.screenshot({ path: SHOTS }); }
await collect(p, 'home');
for (const h of ['#/pay/mobile', '#/history', '#/wallet', '#/add-money', '#/help', '#/profile', '#/numbers', '#/tickets']) { await p.goto(BASE + '/' + h); await p.waitForTimeout(900); await collect(p, h); }
if (r1.j && r1.j.request) { await p.goto(BASE + '/#/request/' + r1.j.request.ref); await p.waitForTimeout(900); await collect(p, 'request'); await p.goto(BASE + '/#/report/' + r1.j.request.ref); await p.waitForTimeout(900); await collect(p, 'report'); }
// pay flow: details -> review
await p.goto(BASE + '/#/pay/mobile'); await p.waitForTimeout(900);
try { await p.fill('input[inputmode=numeric]', '9876500011'); await p.waitForTimeout(600); await collect(p, 'pay-filled'); } catch (_) {}
// admin views
for (const v of ['pending', 'home', 'income', 'support', 'provider', 'closeday', 'customers', 'more', 'requests', 'rates', 'plans', 'offers', 'settings', 'security', 'audit', 'backup']) {
  await a.goto(BASE + '/admin#/' + v); await a.waitForTimeout(1300); await collect(a, 'admin:' + v);
}
// admin sheets
await a.goto(BASE + '/admin#/pending'); await a.waitForTimeout(1300);
for (const sel of ['[data-done]', '[data-rej]', '[data-tok]', '[data-trej]']) { try { const b = await a.$(sel); if (b) { await b.click({ timeout: 3000 }); await a.waitForTimeout(700); await collect(a, 'admin:sheet' + sel); } } catch (_) {} await a.reload(); await a.waitForTimeout(1300); }
await a.goto(BASE + '/admin#/customers'); await a.waitForTimeout(1200); const row = await a.$('[data-cid], .row[data-id], [data-c]'); if (row) { try { await row.click({ timeout: 3000 }); await a.waitForTimeout(900); await collect(a, 'admin:customer'); } catch (_) {} }
fs.writeFileSync(OUT, JSON.stringify({ found: [...found].map(([t, w]) => ({ t, w })), errors }, null, 1));
console.log('found', found.size, 'errors', errors.length);
await browser.close();
