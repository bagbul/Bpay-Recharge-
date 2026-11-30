// v19 "My Lapu commission" paths in Android-like emulation (360x800, touch). usage: node test/ui-v19-lapu.mjs <base> <admin-pw> [more.png] [card.png]
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, SHOT1, SHOT2] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/);
await p.waitForSelector('.stats .stat'); await p.waitForTimeout(600);
// 1) More menu: first item
await p.locator('.bnav a[data-v="more"]').tap(); await p.waitForSelector('.menu a'); await p.waitForTimeout(500);
const first = await p.$eval('.menu a', (a) => a.getAttribute('href') + ' | ' + a.textContent.trim());
ok(/^#\/lapu \| 💰 My Lapu commission/.test(first), 'More: first item ' + first);
if (SHOT1) await p.screenshot({ path: SHOT1 });
await p.locator('.menu a.hot').tap(); await p.waitForSelector('#lapu .lapurow'); await p.waitForTimeout(500);
ok(/#\/lapu$/.test(p.url()), 'tap opens #/lapu');
ok((await p.$eval('#htitle', (h) => h.textContent)) === 'My Lapu commission', 'title');
const ops = await p.$$eval('#lapu .lapurow', (rs) => rs.map((r) => r.dataset.code)); ok(ops.length >= 4, 'operators: ' + ops.join(','));
ok(/Lapu theke ami koto % commission pai/.test(await p.textContent('#lapu .lapuhelp')), 'help line');
const box = await p.locator('#lapusave').boundingBox(); ok(box && box.y + box.height <= 800 * 1.5, 'Save button near the top: y=' + Math.round(box.y));
if (SHOT2) await p.screenshot({ path: SHOT2 });
// save a value and read it back through the same API
const code = ops[0]; await p.fill(`#lc-${code}`, '3.25'); await p.locator('#lapusave').tap(); await p.waitForTimeout(1000);
const back = await p.evaluate(async (c) => { const r = await fetch('/admin/api/provider', { credentials: 'same-origin' }); const d = await r.json(); return (d.lapu_operators.find((o) => o.code === c) || {}).commission; }, code);
ok(Number(back) === 3.25, 'saved ' + code + ' = ' + back);
// 2) Settings shortcut
await p.goto(BASE + '/admin#/settings'); await p.waitForSelector('#setlapu'); await p.waitForTimeout(400);
const sy = (await p.locator('#setlapu').boundingBox()).y; ok(sy < 300, 'Settings shortcut near the top: y=' + Math.round(sy));
await p.locator('#setlapu').tap(); await p.waitForSelector('#lapu .lapurow'); ok(/#\/lapu$/.test(p.url()), 'Settings → My Lapu commission');
// 3) Home shortcut
await p.goto(BASE + '/admin#/home'); await p.waitForSelector('.lapulink'); await p.locator('.lapulink').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
await p.locator('.lapulink').tap(); await p.waitForSelector('#lapu .lapurow'); ok(/#\/lapu$/.test(p.url()), 'Home → My Lapu commission');
// Income → Provider balance tile → card visible on that screen
await p.goto(BASE + '/admin#/income'); await p.waitForSelector('.provcard'); await p.locator('.provcard').first().scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
await p.locator('.provcard').first().tap(); await p.waitForSelector('#lapu .lapurow'); ok(/#\/provider$/.test(p.url()), 'Income → Provider balance (card on it)');
const ly = (await p.locator('#lapu').boundingBox()).y; ok(ly < 800, 'Lapu card in the first screen of Provider balance: y=' + Math.round(ly));
// Bengali labels
await p.goto(BASE + '/admin#/more'); await p.waitForSelector('[data-setlang="bn"]'); await p.locator('[data-setlang="bn"]').tap(); await p.waitForTimeout(1200);
const bnFirst = await p.$eval('.menu a', (a) => a.textContent.trim()); ok(/আমার Lapu কমিশন/.test(bnFirst), 'bn More item: ' + bnFirst);
await p.goto(BASE + '/admin#/lapu'); await p.waitForSelector('#lapu .lapurow'); await p.waitForTimeout(800);
const help = await p.textContent('#lapu .lapuhelp'); ok(/Lapu থেকে আমি কত % কমিশন পাই/.test(help), 'bn help line'); if (process.env.SHOT_BN) await p.screenshot({ path: process.env.SHOT_BN });
await p.goto(BASE + '/admin#/more'); await p.waitForSelector('[data-setlang="en"]'); await p.locator('[data-setlang="en"]').tap(); await p.waitForTimeout(800);
console.log('bn help:', help, '| title:', await p.textContent('#htitle'));
ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
await browser.close(); console.log(fails ? fails + ' FAILED' : 'ALL OK'); process.exit(fails ? 1 : 0);
