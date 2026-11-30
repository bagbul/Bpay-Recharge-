
// v16 language-menu check in Android-like emulation (360x800, touch, tap()). usage: node test/ui-v16-lang.mjs <base> <admin-pw> [shot.png]
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, SHOT] = process.argv.slice(2);
const browser = await chromium.launch();
const mk = () => browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const menu = (p) => p.evaluate(() => { const m = document.getElementById('bplangmenu'); if (!m) return null; const r = m.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 20); return { top: r.top, left: r.left, w: r.width, h: r.height, onTop: !!(hit && m.contains(hit)), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; });
const lang = (p) => p.evaluate(() => document.documentElement.lang);
async function flow(p, sel, name) {
  await p.tap(sel); await p.waitForTimeout(500);
  const m = await menu(p); ok(m && m.onTop && m.inView, `${name}: tap opens the menu, visible and on top ${JSON.stringify(m)}`);
  await p.tap('#bplangmenu [data-setlang="bn"]'); await p.waitForTimeout(1200);
  ok(await lang(p) === 'bn', `${name}: choosing বাংলা switches (lang=${await lang(p)})`);
  ok(!(await menu(p)), `${name}: menu closed after choosing`);
  await p.tap(sel); await p.waitForTimeout(500); ok(!!(await menu(p)), `${name}: menu opens again`);
  await p.tap('#bplangmenu [data-setlang="en"]'); await p.waitForTimeout(1200); ok(await lang(p) === 'en', `${name}: back to English`);
  await p.tap(sel); await p.waitForTimeout(400); await p.tap(sel); await p.waitForTimeout(400); ok(!(await menu(p)), `${name}: second tap on the button closes it`);
  await p.tap(sel); await p.waitForTimeout(400); await p.touchscreen.tap(30, 700); await p.waitForTimeout(400); ok(!(await menu(p)), `${name}: tap outside closes it`);
}
// 1) customer login screen
{ const c = await mk(); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/#/login'); await p.waitForSelector('.auth'); await p.waitForTimeout(800);
  await flow(p, '.auth [data-langopen]', 'login');
  // customer header after sign-up
  const r = await p.evaluate(async () => (await fetch('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Test Cust', mobile: '98320' + String(Date.now()).slice(-5), dob: '1995-02-03', password: 'cust-pass-123' }) })).status);
  await p.goto(BASE + '/#/'); await p.waitForTimeout(1500);
  await flow(p, '.top [data-langopen]', 'customer header (signup ' + r + ')');
  ok(!errs.length, 'customer page errors: ' + JSON.stringify(errs)); await c.close(); }
// 2) /staff-login
{ const c = await mk(); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.waitForTimeout(500);
  await flow(p, '#langsw', 'staff-login');
  // 3) admin header
  await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/); await p.waitForTimeout(2500);
  await flow(p, '.hdr [data-langopen]', 'admin header');
  await p.goto(BASE + '/admin#/dashboard'); await p.waitForTimeout(2000);
  await p.tap('.hdr [data-langopen]'); await p.waitForTimeout(600);
  if (SHOT) await p.screenshot({ path: SHOT });
  ok(!!(await menu(p)), 'admin dashboard: menu open for the screenshot');
  await p.keyboard.press('Escape');
  // 4) admin More / Settings language card (3 buttons)
  await p.goto(BASE + '/admin#/more'); await p.waitForTimeout(2000);
  const has = await p.$('#langcard [data-setlang="hi"]'); ok(!!has, 'admin More has the language card');
  if (has) { await p.locator('#langcard [data-setlang="hi"]').scrollIntoViewIfNeeded(); await p.tap('#langcard [data-setlang="hi"]'); await p.waitForTimeout(1500); ok(await lang(p) === 'hi', 'admin More card: हिंदी switches (lang=' + await lang(p) + ')');
    await p.locator('#langcard [data-setlang="en"]').scrollIntoViewIfNeeded(); await p.tap('#langcard [data-setlang="en"]'); await p.waitForTimeout(1500); ok(await lang(p) === 'en', 'admin More card: English switches back'); }
  const me = await p.evaluate(async () => (await (await fetch('/admin/api/me')).json()).lang); ok(me === 'en', 'admin language saved on the account: ' + me);
  ok(!errs.length, 'admin page errors: ' + JSON.stringify(errs)); await c.close(); }
await browser.close(); console.log(fails ? `${fails} FAILED` : 'ALL OK'); process.exit(fails ? 1 : 0);
