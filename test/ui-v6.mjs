import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT] = process.argv.slice(2);
const browser = await chromium.launch(); const errors = []; const facts = {};
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Kolkata', locale: 'en-IN' }); const p = await ctx.newPage();
p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await p.goto(BASE + '/staff-login');
const r = await p.request.post(BASE + '/api/staff/login', { data: { password: process.env.ADMIN_PW }, headers: { origin: BASE } });
facts.login = r.status();
const api = (path, data) => p.request.post(BASE + '/admin/api' + path, { data, headers: { origin: BASE } });
facts.set = (await api('/provider/set', { balance: '5000', note: 'local test' })).status();
await p.goto(BASE + '/admin#/provider'); await p.waitForSelector('#lapu', { timeout: 15000 });
facts.rows = await p.$$eval('#lapu .lapurow', (rs) => rs.map((r) => r.dataset.code + ' ' + r.querySelector('[data-v]').value + ' ' + r.querySelector('[data-t]').value));
// type the rates as Bagbul would, then Save
const vals = { JIO: '3', AIRTEL: '2.5', VI: '3.5', BSNL: '4' };
for (const [c, v] of Object.entries(vals)) { if (await p.$('#lc-' + c)) await p.fill('#lc-' + c, v); }
await p.click('#lapusave'); await p.waitForTimeout(800);
facts.saved_err = await p.$eval('#lapuer', (e) => e.textContent);
// bad value shows the server's error
await p.fill('#lc-JIO', '150'); await p.click('#lapusave'); await p.waitForTimeout(600);
facts.bad_err = await p.$eval('#lapuer', (e) => e.textContent);
await p.fill('#lc-JIO', '3'); await p.click('#lapusave'); await p.waitForTimeout(600);
await p.reload(); await p.waitForSelector('#lapu');
facts.after_reload = await p.$$eval('#lapu .lapurow', (rs) => rs.map((r) => r.dataset.code + ' ' + r.querySelector('[data-v]').value + ' ' + r.querySelector('[data-t]').value));
facts.example = await p.$eval('#lapuex', (e) => e.textContent);
facts.overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); });
await p.$eval('#lapu', (e) => e.scrollIntoView({ block: 'start' })); await p.evaluate(() => window.scrollBy(0, -170)); await p.waitForTimeout(400);
await p.screenshot({ path: OUT + '/lapu.png' });
await p.screenshot({ path: OUT + '/lapu-full.png', fullPage: true });
facts.errors = errors; console.log(JSON.stringify(facts, null, 1)); await browser.close();
