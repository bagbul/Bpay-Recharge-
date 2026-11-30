// v5 phone UI check (390 px): Admin > Backup (weekly backups) and Admin > Login & security (backup key for Tab).
// usage: ADMIN_PW=... (local) | MAINT_KEY=... (live) node test/ui-v5.mjs BASE OUTDIR [--make] [--newkey]
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, OUT] = process.argv.slice(2); const MAKE = process.argv.includes('--make'); const NEWKEY = process.argv.includes('--newkey');
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(); const errors = []; const facts = {};
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Kolkata', locale: 'en-IN' }); const p = await ctx.newPage();
p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
p.on('dialog', (d) => d.accept());
await p.goto(BASE + '/staff-login');
const r = process.env.MAINT_KEY ? await p.request.post(BASE + '/api/staff/maint', { data: { key: process.env.MAINT_KEY }, headers: { origin: BASE } })
  : await p.request.post(BASE + '/api/staff/login', { data: { password: process.env.ADMIN_PW }, headers: { origin: BASE } });
facts.login = r.status(); if (r.status() !== 200) { console.log('login failed', r.status(), await r.text()); process.exit(1); }
await p.goto(BASE + '/admin#/backup'); await p.waitForSelector('#snaplist', { timeout: 15000 });
if (MAKE) { await p.click('#snapnow'); await p.waitForFunction(() => document.querySelectorAll('#snaplist .row').length > 0, null, { timeout: 20000 }); await p.waitForTimeout(800); }
facts.rows = await p.$$eval('#snaplist .row', (rs) => rs.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
facts.overflow_backup = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); window.scrollTo(0, 0); }); await p.waitForTimeout(400);
await p.screenshot({ path: OUT + '/backup.png' });
await p.screenshot({ path: OUT + '/backup-full.png', fullPage: true });
await p.goto(BASE + '/admin#/security'); await p.waitForSelector('#bkeybox #bknew', { timeout: 15000 });
if (NEWKEY) { await p.click('#bknew'); await p.waitForSelector('#bkcopy', { timeout: 10000 }); }
facts.keybox = (await p.$eval('#bkeybox', (e) => e.innerText)).replace(/bpk_[A-Za-z0-9_-]+/g, 'bpk_[redacted]').slice(0, 600);
facts.overflow_security = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
await p.$eval('#bkeybox', (e) => e.scrollIntoView({ block: 'start' })); await p.evaluate(() => window.scrollBy(0, -70)); await p.waitForTimeout(400);
if (!NEWKEY || !process.env.MAINT_KEY) await p.screenshot({ path: OUT + '/security-key.png' });
facts.errors = errors; fs.writeFileSync(OUT + '/ui-v5.json', JSON.stringify(facts, null, 1)); console.log(JSON.stringify(facts, null, 1));
await browser.close();
