// v11 UI: customer review step with a promo applied (EN + BN) and the admin bell persisting across a reload. usage: ADMIN_PW=... node test/ui-v11.mjs BASE OUT
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT] = [process.argv[2], process.argv[3]]; fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(); const facts = {}; const errors = [];
const H = { origin: BASE };
const mk = async (locale = 'en-IN') => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale }); const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); return { ctx, p }; };
const { ctx: ac, p: a } = await mk();
await a.goto(BASE + '/staff-login'); await a.waitForSelector('#f:not([hidden])'); await a.fill('#pw', process.env.ADMIN_PW); await a.click('#go'); await a.waitForURL(/\/admin/);
let r = await ac.request.post(BASE + '/admin/api/operators', { data: { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 2, cust_type: 'pct' }, headers: H }); facts.op = r.status();
r = await ac.request.post(BASE + '/admin/api/promos', { data: { code: 'DIWALI20', kind: 'flat', value: 20, one_per_customer: false, services: ['mobile'], active: true }, headers: H }); facts.promo = r.status();
const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
r = await ac.request.post(BASE + '/admin/api/happy', { data: { kind: 'festival', title: 'Puja Offer', extra_pct: 2, service_key: 'mobile', start_date: today, end_date: today, active: true }, headers: H }); facts.offer = r.status();
// admin bell: turn on, reload -> still on
await a.waitForSelector('#snd'); await a.click('#snd'); await a.waitForTimeout(300); facts.bell_after_tap = await a.getAttribute('#snd', 'class');
await a.reload(); await a.waitForSelector('#snd'); await a.waitForTimeout(500); facts.bell_after_reload = await a.getAttribute('#snd', 'class'); facts.ls = await a.evaluate(() => localStorage.getItem('bp_sound'));
// customer
const { ctx: cc, p: c } = await mk();
r = await cc.request.post(BASE + '/api/auth/signup', { data: { name: 'Rahul Das', mobile: '9876500011', dob: '1994-05-05', password: 'ui-test-pass-11' }, headers: H }); facts.signup = r.status();
const flow = async () => {
  await c.goto(BASE + '/#/pay/mobile'); await c.waitForSelector('#acc'); await c.fill('#acc', '9876500011'); await c.click('.op[data-op="JIO"]').catch(() => {}); await c.waitForTimeout(400);
  try { await c.selectOption('#circ', 'West Bengal'); } catch (_) {}
  await c.fill('#amt', '299'); await c.dispatchEvent('#amt', 'input'); await c.waitForTimeout(300);
  await c.click('#next'); await c.waitForSelector('#pc'); await c.fill('#pc', 'diwali20'); await c.click('#pcgo'); await c.waitForSelector('.promook'); await c.waitForTimeout(700);
  await c.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); document.querySelector('.promook').scrollIntoView({ block: 'center' }); }); await c.waitForTimeout(300);
};
await flow(); facts.cb = await c.textContent('.cb'); facts.parts = await c.textContent('.cbparts').catch(() => null); facts.note = await c.textContent('.promoonly');
await c.screenshot({ path: OUT + '/bpay-promo-only.png' });
await c.fill('#utr', String(Date.now()).slice(-9) + '123'); await c.click('#sub'); await c.waitForURL(/#\/done/); await c.waitForTimeout(500);
r = await cc.request.post(BASE + '/api/lang', { data: { lang: 'bn' }, headers: H }); facts.lang = r.status();
await c.evaluate(() => localStorage.setItem('bp_lang', 'bn')); await c.goto(BASE + '/#/'); await c.waitForTimeout(800);
await flow(); facts.note_bn = await c.textContent('.promoonly'); await c.screenshot({ path: '/tmp/bpay-promo-only-bn.png' });
await c.fill('#utr', String(Date.now()).slice(-9) + '456'); await c.click('#sub'); await c.waitForURL(/#\/done/); await c.waitForTimeout(500);
// admin request view
await a.goto(BASE + '/admin#/pending'); await a.waitForTimeout(1500); facts.admin_card = (await a.textContent('#q')).replace(/\s+/g, ' ').slice(0, 400);
await a.screenshot({ path: '/tmp/bpay-admin-promo-only.png', fullPage: true });
console.log(JSON.stringify({ facts, errors }, null, 1)); await browser.close();
