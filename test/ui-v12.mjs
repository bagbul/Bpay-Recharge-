// v12 UI + real Web Push end-to-end on a LOCAL copy: a real Chromium (headed, normal profile, under Xvfb) subscribes through
// Google's push service; the app tab is then CLOSED, a customer request is made, and the notification shown by the service
// worker is read back. usage: DISPLAY=:99 ADMIN_PW=... node test/ui-v12.mjs BASE OUT
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT] = [process.argv[2], process.argv[3]]; fs.mkdirSync(OUT, { recursive: true });
const facts = {}; const errors = [];
const ctx = await chromium.launchPersistentContext('/tmp/bp12-prof-' + Date.now(), { headless: false, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.grantPermissions(['notifications'], { origin: BASE });
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); return p; };
const a = watch(await ctx.newPage());
// splash on "/" while the app script is still loading
await a.route('**/app.js', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
await a.goto(BASE + '/'); await a.waitForTimeout(300); facts.splash_home_visible = await a.isVisible('#splash'); await a.screenshot({ path: OUT + '/bpay-splash.png' });
await a.waitForTimeout(3000); facts.splash_home_gone_after_render = !(await a.$('#splash'));
await a.unroute('**/app.js');
await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.fill('#pw', process.env.ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/);
await a.waitForTimeout(1500); facts.splash_admin_gone = !(await a.$('#splash'));
await a.waitForSelector('#snd'); await a.click('#snd');
await a.waitForFunction(() => { const p = document.getElementById('pushok'); return p && !p.hidden && p.textContent; }, null, { timeout: 30000 }).catch(() => {});
facts.pushok = await a.textContent('#pushok'); facts.ptest_visible = await a.isVisible('#ptest');
facts.endpoint_host = await a.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration('/'); const s = r && await r.pushManager.getSubscription(); return s ? new URL(s.endpoint).hostname : null; });
await a.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); });
await a.screenshot({ path: OUT + '/bpay-push-on.png' });
// owner test alert
await a.click('#ptest'); await a.waitForTimeout(3000); facts.test_toast = await a.textContent('#toast');
// reload: still subscribed, no second subscription posted
await a.reload(); await a.waitForTimeout(4000); facts.pushok_after_reload = await a.textContent('#pushok');
// CLOSE the app tab, then a customer makes a request
const keep = await ctx.newPage(); await keep.goto('about:blank'); await a.close();
const cust = await ctx.request.post(BASE + '/api/auth/signup', { data: { name: 'Push Test', mobile: '9876501234', dob: '1994-05-05', password: 'ui-test-pass-12' }, headers: { origin: BASE } }); facts.signup = cust.status();
await ctx.request.post(BASE + '/admin/api/operators', { data: { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' }, headers: { origin: BASE } }).catch(() => {});
const rq = await ctx.request.post(BASE + '/api/requests', { data: { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876501234', amount: '299', utr: String(Date.now()).slice(-12) }, headers: { origin: BASE } });
facts.request = rq.status(); facts.ref = (await rq.json().catch(() => ({}))).request?.ref;
await new Promise((x) => setTimeout(x, 8000));
// read back what the service worker showed while no app tab was open
const b = watch(await ctx.newPage()); await b.goto(BASE + '/offline.html');
facts.notifications = await b.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration('/'); const ns = await r.getNotifications(); return ns.map((n) => ({ title: n.title, body: n.body, tag: n.tag, icon: n.icon, renotify: n.renotify, data: n.data })); });
console.log(JSON.stringify({ facts, errors }, null, 1)); await ctx.close();
