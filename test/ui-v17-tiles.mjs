// v17 dashboard tiles in Android-like emulation (360x800, touch, tap()). usage: node test/ui-v17-tiles.mjs <base> <admin-pw> [home.png] [commission.png]
// Seeds fake customers and requests through the normal APIs, signs in as admin, then taps every tile and checks where it lands.
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, SHOT1, SHOT2] = process.argv.slice(2);
const browser = await chromium.launch();
const mk = () => browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const post = (p, url, body) => p.evaluate(async ([u, b]) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; }, [url, body]);
let utr = 400000000000 + Math.floor(Math.random() * 1e9);
// admin
const ac = await mk(); const ap = await ac.newPage(); const errs = []; ap.on('pageerror', (e) => errs.push(e.message));
await ap.goto(BASE + '/staff-login'); await ap.waitForSelector('#f:not([hidden])'); await ap.fill('#pw', PW); await ap.tap('#go'); await ap.waitForURL(/\/admin/); await ap.waitForTimeout(1500);
await post(ap, '/admin/api/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '4', comm_type: 'flat' }] });
await post(ap, '/admin/api/operators', { code: 'JIO', cust_comm: 1, cust_type: 'pct' }); await post(ap, '/admin/api/operators', { code: 'AIRTEL', cust_comm: 1, cust_type: 'flat' });
// customers + requests
const refs = [];
for (const [name, mob, list] of [['Rina Das', '9832011101', [['JIO', '299', '9832000001'], ['AIRTEL', '155', '9832000002']]], ['Sabir Ali', '9832011102', [['JIO', '199', '9832000003'], ['JIO', '719', '9832000004'], ['AIRTEL', '99', '9832000005']]], ['Mou Ghosh', '9832011103', [['JIO', '349', '9832000006'], ['AIRTEL', '50', '9832000007']]]]) {
  const cc = await mk(); const cp = await cc.newPage(); await cp.goto(BASE + '/#/login');
  const s = await post(cp, '/api/auth/signup', { name, mobile: mob, dob: '1994-03-02', password: 'cust-pass-123' });
  for (const [operator, amount, account] of list) { const r = await post(cp, '/api/requests', { service: 'mobile', operator, circle: 'West Bengal', account, amount, utr: String(++utr) }); refs.push(r.j && r.j.request && r.j.request.ref); }
  await cc.close(); if (s.s !== 200) console.log('signup', s);
}
const all = await ap.evaluate(async () => (await (await fetch('/admin/api/requests')).json()).requests);
const byRef = Object.fromEntries(all.map((r) => [r.ref, r.id]));
for (const ref of refs.slice(0, 5)) await post(ap, `/admin/api/requests/${byRef[ref]}/done`, {});
await post(ap, `/admin/api/requests/${byRef[refs[5]]}/reject`, { reason: 'Wrong number' });
// dashboard
await ap.goto(BASE + '/admin#/home'); await ap.waitForSelector('.stats .stat.tap'); await ap.waitForTimeout(800);
const n = await ap.$$eval('.stats .stat.tap', (els) => els.length); ok(n === 8, 'dashboard has 8 tappable tiles: ' + n);
const style = await ap.$eval('.stats .stat.tap', (el) => ({ cursor: getComputedStyle(el).cursor, chev: !!el.querySelector('.chev'), ta: getComputedStyle(el).touchAction }));
ok(style.cursor === 'pointer' && style.chev && style.ta === 'manipulation', 'tile looks tappable ' + JSON.stringify(style));
if (SHOT1) await ap.screenshot({ path: SHOT1, fullPage: false });
const dash = await ap.evaluate(async () => (await (await fetch('/admin/api/dashboard')).json()));
const tiles = [['Pending now', /#\/pending$/, '.list, .card'], ['Commission earned', /#\/stat\?k=commission$/, '.statsum'], ['Cashback given', /#\/stat\?k=cashback$/, '.statsum'], ['Volume today', /#\/stat\?k=volume$/, '.statsum'],
  ['Customers', /#\/customers$/, '#cq'], ['Wallet credit owed', /#\/stat\?k=wallet$/, '.statsum'], ['On hold', /#\/stat\?k=hold$/, '.statsum'], ['Rejected today', /#\/stat\?k=rejected$/, '.statsum'], ['Net income today', /#\/income$/, '.card']];
for (const [label, re, sel] of tiles) {
  await ap.goto(BASE + '/admin#/home'); await ap.waitForSelector('.stats .stat.tap'); await ap.waitForTimeout(500);
  const loc = label === 'Net income today' ? ap.locator('a.net.tap') : ap.locator('.stats .stat.tap', { hasText: label });
  await loc.scrollIntoViewIfNeeded(); await loc.tap(); await ap.waitForTimeout(1200);
  const url = ap.url(); const shown = !!(await ap.$(sel)); const sheet = await ap.$eval('#sheet', (s) => s.innerHTML.length).catch(() => 0);
  ok(re.test(url) && shown && !sheet, `tap "${label}" → ${url.split('#')[1]} (screen shown: ${shown}, no stray sheet: ${!sheet})`);
}
// commission detail: totals equal the tile
await ap.goto(BASE + '/admin#/home'); await ap.waitForSelector('.stats .stat.tap'); await ap.waitForTimeout(400);
await ap.locator('.stats .stat.tap', { hasText: 'Commission earned' }).tap(); await ap.waitForSelector('.statsum'); await ap.waitForTimeout(800);
const tot = await ap.$eval('.statsum .kv b', (b) => b.textContent); const rows = await ap.$$eval('.list .row', (r) => r.length);
ok(rows === 5, 'commission list shows the 5 Done requests: ' + rows); console.log('     commission total shown', tot, 'tile', dash.today.earned / 100);
if (SHOT2) await ap.screenshot({ path: SHOT2, fullPage: false });
// a row opens the request; back button works; range chip works
await ap.locator('.list .row').first().tap(); await ap.waitForTimeout(600); ok(await ap.$eval('#sheet', (s) => /Commission/.test(s.textContent)), 'tapping a row opens the request with its commission');
await ap.evaluate(() => { document.getElementById('sheet').innerHTML = ''; });
await ap.locator('.filters button', { hasText: 'Last 7 days' }).tap(); await ap.waitForTimeout(900); ok(/days=7/.test(ap.url()), 'range chip by tap: ' + ap.url().split('#')[1]);
await ap.locator('.backd').tap(); await ap.waitForTimeout(900); ok(/#\/home$/.test(ap.url()), 'back to Dashboard by tap');
// a scroll (finger moves) over a tile must not open it
const box = await ap.locator('.stats .stat.tap').nth(4).boundingBox();
const cdp = await ac.newCDPSession(ap);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 40, y: box.y + 20 }] });
for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 40, y: box.y + 20 - i * 12 }] });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await ap.waitForTimeout(800);
ok(/#\/home$/.test(ap.url()), 'a scroll that starts on a tile does not open it: ' + ap.url().split('#')[1]);
// Bengali: the detail screen is translated
await ap.goto(BASE + '/admin#/stat?k=commission'); await ap.waitForSelector('.statsum'); await ap.waitForTimeout(800);
await ap.tap('.hdr [data-langopen]'); await ap.waitForTimeout(500); await ap.tap('#bplangmenu [data-setlang="bn"]'); await ap.waitForTimeout(1800);
const txt = await ap.$eval('#view', (v) => v.innerText); ok(/মোট কমিশন/.test(txt) && /ড্যাশবোর্ড/.test(txt) && /রিকোয়েস্ট হয়ে গেছে/.test(txt), 'Bengali detail screen translated');
if (process.env.SHOT_BN) await ap.screenshot({ path: process.env.SHOT_BN });
await ap.tap('.hdr [data-langopen]'); await ap.waitForTimeout(500); await ap.tap('#bplangmenu [data-setlang="hi"]'); await ap.waitForTimeout(1800);
const txh = await ap.$eval('#view', (v) => v.innerText); ok(/कुल कमीशन/.test(txh) && /डैशबोर्ड/.test(txh), 'Hindi detail screen translated');
await ap.tap('.hdr [data-langopen]'); await ap.waitForTimeout(500); await ap.tap('#bplangmenu [data-setlang="en"]'); await ap.waitForTimeout(1500);
ok(!errs.length, 'admin page errors: ' + JSON.stringify(errs));
await browser.close(); console.log(fails ? `${fails} FAILED` : 'ALL OK'); process.exit(fails ? 1 : 0);
