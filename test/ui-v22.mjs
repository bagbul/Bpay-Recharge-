// v22 phone check (local copy, fake data): the Promo report at 360x800 — More entry, Offers/Income links, period switch, a code's uses.
// usage: DB_FILE=/tmp/x.db node test/server.mjs ; node test/ui-v22.mjs <base> <admin-pw> <out.png>
import { chromium, request } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, OUT] = process.argv.slice(2);
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const custs = [];
for (const [mob, name] of [['9000050101', 'Bina Das'], ['9000050102', 'Rafiq Ali'], ['9000050103', 'Mou Sen'], ['9000050104', 'Tanmoy Roy']]) {
  const c = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-test-ip': '10.5.0.' + mob.slice(-1) } });
  await c.post('/api/auth/signup', { data: { name, mobile: mob, dob: '1992-03-04', password: 'cust-pass-123' } }); custs.push(c);
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/);
await p.waitForSelector('.stats .stat');
const A = (path, body) => p.evaluate(async ([path, body]) => { const r = await fetch('/admin/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return r.json(); }, [path, body]);
await A('/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '2.5', comm_type: 'pct' }] }).catch(() => {});
for (const pr of [{ code: 'DIWALI5', kind: 'pct', value: 5, max_cashback: '20' }, { code: 'NEW10', kind: 'flat', value: 10 }, { code: 'JIO3', kind: 'pct', value: 3 }, { code: 'PUJA20', kind: 'flat', value: 20, active: false }])
  await A('/promos', { one_per_customer: false, active: true, ...pr });
let u = 512400000100;
const plan = [['DIWALI5', 299, 'd'], ['DIWALI5', 199, 'd'], ['DIWALI5', 449, 'd'], ['DIWALI5', 239, 'd'], ['DIWALI5', 666, 'd'], ['DIWALI5', 349, 'r'], ['DIWALI5', 299, 'p'],
  ['NEW10', 199, 'd'], ['NEW10', 149, 'd'], ['NEW10', 99, 'd'], ['NEW10', 155, 'r'], ['JIO3', 719, 'd'], ['JIO3', 299, 'd'], ['JIO3', 349, 'p']];
const refs = [];
for (let i = 0; i < plan.length; i++) {
  const [code, amt, st] = plan[i]; const c = custs[i % (code === 'NEW10' ? 3 : 4)];
  const r = await c.post('/api/requests', { data: { service: 'mobile', operator: code === 'JIO3' || i % 2 ? 'JIO' : 'AIRTEL', circle: 'West Bengal', account: '98765500' + String(10 + i), amount: String(amt), utr: String(++u), promo_code: code } });
  const j = await r.json(); if (!j.ok) console.log('submit', code, j.error); refs.push([j.request && j.request.ref, st]);
}
const q = await A('/queue'); const byRef = Object.fromEntries((q.requests || []).map((r) => [r.ref, r.id]));
for (const [ref, st] of refs) { if (st === 'd') await A(`/requests/${byRef[ref]}/done`, {}); if (st === 'r') await A(`/requests/${byRef[ref]}/reject`, { reason: 'Duplicate request' }); }
// More → Promo report (near the top)
await p.goto(BASE + '/admin#/more'); await p.waitForSelector('.menu a[href="#/promo"]');
const idx = await p.$$eval('.menu a', (as) => as.map((a) => a.getAttribute('href')).indexOf('#/promo')); ok(idx >= 0 && idx <= 2, 'Promo report near the top of More (#' + (idx + 1) + ')');
await p.tap('.menu a[href="#/promo"]'); await p.waitForSelector('.prtot'); await p.waitForTimeout(300);
ok((await p.textContent('#htitle')) === 'Promo report', 'title');
ok(await p.$eval('.bnav a.on', (a) => a.dataset.v) === 'more', 'More highlighted');
const cost = await p.textContent('#prcost'); ok(/₹/.test(cost), 'totals cost ' + cost);
await p.tap('.prper button[data-p="all"]'); await p.waitForSelector('.prper button.on[data-p="all"]'); ok(true, 'period switch (All)');
await p.tap('.prper button[data-p="30d"]'); await p.waitForSelector('.prper button.on[data-p="30d"]');
await p.tap('.prper button[data-p="custom"]'); ok(await p.isVisible('#prcust'), 'custom range opens'); await p.tap('.prper button[data-p="30d"]'); await p.waitForSelector('#prcust[hidden]', { state: 'attached' });
const cards = await p.$$eval('.prcard .prcode', (e) => e.map((x) => x.textContent)); ok(cards[0] === 'DIWALI5', 'codes sorted by uses: ' + cards.join(','));
const grey = await p.$eval('.prcard', (e) => e.querySelector('.prgrey') && e.querySelector('.prgrey').textContent); ok(/1 rejected · 1 pending/.test(grey || ''), 'grey counts: ' + grey);
ok(await p.$eval('a.btn[href*="csv/promo_report"]', (a) => !!a), 'Export Excel button');
const ex = await p.evaluate(async () => { const a = document.querySelector('a.btn[href*="csv/promo_report"]'); const r = await fetch(a.href); return [r.status, r.headers.get('content-type'), (await r.text()).slice(0, 40)]; });
ok(ex[0] === 200 && /csv/.test(ex[1]), 'Excel download ' + ex.join(' | '));
const wide = await p.evaluate(() => document.documentElement.scrollWidth); ok(wide <= 360, 'no sideways scroll (' + wide + ')');
await p.screenshot({ path: OUT, fullPage: false });
await p.screenshot({ path: OUT.replace(/\.png$/, '-full.png'), fullPage: true });
await p.tap('.prcard[data-code="DIWALI5"]'); await p.waitForSelector('.pruses .row'); await p.waitForTimeout(250);
const rows = await p.$$eval('.pruses .row', (r) => r.map((x) => x.textContent)); ok(rows.length === 7, 'uses list ' + rows.length);
ok(!rows.join(' ').match(/9000050|Das|Ali\b/), 'customers masked'); 
await p.screenshot({ path: OUT.replace(/\.png$/, '-uses.png') });
await p.tap('[data-close]');
await p.goto(BASE + '/admin#/offers'); await p.waitForSelector('.prlink'); await p.tap('.prlink'); await p.waitForSelector('.prtot'); ok(true, 'Offers → Promo report');
await p.goto(BASE + '/admin#/income'); await p.waitForSelector('.prlink'); await p.tap('.prlink'); await p.waitForSelector('.prtot'); ok(true, 'Income → Promo report');
ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
await browser.close(); console.log(fails ? fails + ' FAILED' : 'all ok'); process.exit(fails ? 1 : 0);
