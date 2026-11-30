// v21 phone check (local copy, fake data, mocked Gemini): the 5-item nav at 360x800 and 412x915, the Home AI card + switch,
// Talk to Arjun (Bangla Q&A + a confirm card), Marketing (chip, cashback warning, AI voice, video with sound).
// usage: AI_MOCK=1 AI_MOCK_TTS_PCM=<pcm> node test/server.mjs ; node test/ui-v21.mjs <base> <admin-pw> <outdir>
import { chromium, request } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, PW, OUT] = process.argv.slice(2);
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const custs = [];
for (const [mob, name] of [['9000040101', 'Bina Das'], ['9000040102', 'Rafiq Ali'], ['9000040103', 'Mou Sen']]) {
  const c = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-test-ip': '10.4.0.' + mob.slice(-1) } });
  await c.post('/api/auth/signup', { data: { name, mobile: mob, dob: '1992-03-04', password: 'cust-pass-123' } }); custs.push(c);
}
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const mk = (w, h) => browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
const ctx = await mk(360, 800);
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/);
await p.waitForSelector('.stats .stat');
const A = (path, body) => p.evaluate(async ([path, body]) => { const r = await fetch('/admin/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return r.json(); }, [path, body]);
await A('/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '3', comm_type: 'pct' }] }).catch(() => {});
let u = 412400000100;
for (let i = 0; i < 8; i++) { const c = custs[i % 3]; await c.post('/api/requests', { data: { service: 'mobile', operator: i % 2 ? 'AIRTEL' : 'JIO', circle: 'West Bengal', account: '98765400' + String(10 + i), amount: String([199, 299, 155, 239, 99, 349, 179, 666][i]), utr: String(u++) } }); }
const q = await A('/queue'); const ids = (q.requests || []).map((r) => r.id).sort((a, b) => a - b);
for (const id of ids.slice(0, 6)) await A(`/requests/${id}/done`, {});
await A('/ai/settings', { key: 'AIzaLOCAL-fake-key-for-screens-0000WXYZ', cap: 50 });
await p.reload(); await p.waitForSelector('.stats .stat'); await p.waitForTimeout(600);
// nav: 5 items, big, not cut off
const navCheck = async (pg, label) => {
  const r = await pg.$$eval('.bnav a', (as) => as.map((a) => { const s = a.querySelector('span:not(.badge)'); const svg = a.querySelector('svg'); const rc = a.getBoundingClientRect();
    return { v: a.dataset.v, h: rc.height, w: rc.width, icon: svg.getBoundingClientRect().height, font: parseFloat(getComputedStyle(s).fontSize), cut: s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().right > rc.right + 1 }; }));
  ok(r.map((x) => x.v).join() === 'home,pending,income,support,more', label + ' bar ' + r.map((x) => x.v));
  ok(r.every((x) => x.h >= 60 && x.w >= 48), label + ' tap targets ' + r.map((x) => Math.round(x.w) + 'x' + Math.round(x.h)).join(' '));
  ok(r.every((x) => x.font >= 12 && x.font <= 13 && !x.cut), label + ' labels 12-13px, not cut');
  ok(r.every((x) => x.icon >= 25), label + ' icons ~26px (with highlight pill) ' + r[0].icon);
};
await navCheck(p, '360x800');
ok(await p.$eval('.bnav a.on', (a) => a.dataset.v) === 'home', 'Home highlighted');
ok(await p.isVisible('#aihome'), 'Home AI card'); ok(await p.$eval('#aihsw', (e) => e.checked), 'AI switch ON by default');
const cardTop = await p.$eval('#aihome', (e) => e.getBoundingClientRect().top); ok(cardTop < 400, 'AI card near the top (' + Math.round(cardTop) + 'px)');
await p.screenshot({ path: OUT + '/bpay-nav-v21.png' });
const c2 = await mk(412, 915); const p2 = await c2.newPage(); await c2.addCookies(await ctx.cookies()); await p2.goto(BASE + '/admin'); await p2.waitForSelector('.stats .stat'); await navCheck(p2, '412x915');
await p2.screenshot({ path: OUT + '/nav-412.png' }); await c2.close();
// switch OFF / ON from Home
await p.locator('#aihsw').evaluate((e) => e.click()); await p.waitForTimeout(700);
ok((await A('/ai/settings')).ai.team_on === false, 'Home switch turned the AI Team OFF (server)'); ok(await p.$eval('#aihome', (e) => e.classList.contains('off')), 'card shows OFF');
await p.locator('#aihsw').evaluate((e) => e.click()); await p.waitForTimeout(700); ok((await A('/ai/settings')).ai.team_on === true, 'and back ON');
// More: Customers near the top
await p.locator('.bnav a[data-v="more"]').tap(); await p.waitForSelector('.menu a');
const items = await p.$$eval('.menu a', (as) => as.map((a) => a.getAttribute('href'))); ok(items.slice(0, 3).includes('#/customers'), 'More: Customers near the top ' + items.slice(0, 3));
// Talk to Arjun (Bangla)
await p.locator('.bnav a[data-v="home"]').tap(); await p.waitForSelector('#aihome');
await p.locator('#aihome a[href="#/aichat"]').tap(); await p.waitForSelector('#chin'); ok(/#\/aichat$/.test(p.url()), 'Home card → Talk to Arjun');
ok(await p.evaluate(() => !!window.__bpAi), 'AI section file loaded on demand');
ok(!!(await p.$('#chmic')) || !!(await p.$('.chnosr')), 'mic or keyboard-mic note');
await p.fill('#chin', 'আজ কত ইনকাম হলো?'); await p.locator('.chsend').tap(); await p.waitForSelector('.chm.ai .bub >> nth=0'); await p.waitForTimeout(500);
await p.fill('#chin', 'ক্যাশব্যাক 5% করো'); await p.locator('.chsend').tap(); await p.waitForSelector('.chprop button[data-act="chconfirm"]'); await p.waitForTimeout(500);
const txt = await p.textContent('#chlist'); ok(/আজ এখন পর্যন্ত/.test(txt), 'Bangla answer'); ok(/Confirm/.test(txt) && /5%/.test(txt), 'confirm card with the exact change');
const ops0 = await A('/catalog').catch(() => null);
await p.waitForFunction(() => !document.getElementById('toast').classList.contains('show') || !document.getElementById('toast').textContent, null, { timeout: 8000 }).catch(() => {});
await p.waitForTimeout(2600);
await p.evaluate(() => { const q = document.querySelector('.chm.me'); const y = q.getBoundingClientRect().top + window.scrollY - 62; window.scrollTo(0, y); });
await p.waitForTimeout(300); await p.screenshot({ path: OUT + '/bpay-ceo-chat.png' });
// forbidden
await p.fill('#chin', 'request done koro'); await p.locator('.chsend').tap(); await p.waitForTimeout(1200);
ok(/নিজে করুন|do it yourself/.test(await p.textContent('#chlist')), 'refuses Done/Reject');
// confirm: cashback becomes 5%
await p.locator('.chprop button[data-act="chconfirm"]').first().tap(); await p.waitForTimeout(1500);
const team = await A('/ai/team'); ok(team.cashback.max_pct === 5, 'confirmed: cashback 5% (' + team.cashback.max_pct + ')');
// Marketing: chip + warning (set cashback back to 2% to see the warning), voice
await A('/operators', { code: 'JIO', cust_comm: 2, cust_type: 'pct' }); for (const c of ['AIRTEL', 'VI', 'BSNL']) await A('/operators', { code: c, cust_comm: 2, cust_type: 'pct' });
await p.evaluate(() => { location.hash = '#/aimkt'; }); await p.waitForSelector('#mkbrief'); await p.waitForTimeout(400);
await p.locator('button[data-act="mkchip"]').tap(); await p.waitForTimeout(300);
ok(/Your cashback is set to 2%/.test(await p.textContent('#mkwarn')), 'warning: cashback below the post');
await p.screenshot({ path: OUT + '/mkt-warn.png' });
await p.locator('button[data-act="mkrun"]').tap(); await p.waitForSelector('#mkcv'); await p.waitForTimeout(800);
await p.locator('#mkfmt button[data-f="vertical"]').tap();
await p.locator('#mkvm button[data-m="ai"]').tap(); await p.waitForSelector('#mkvtext');
const vt = await p.inputValue('#mkvtext'); ok(/আপ টু ৫% ক্যাশব্যাক/.test(vt), 'voice text: Upto 5% cashback in Bangla: ' + vt);
await p.locator('button[data-act="mkai"]').tap(); await p.waitForSelector('#mkvpanel .okbox', { timeout: 20000 }); ok(true, 'AI voice ready');
await p.screenshot({ path: OUT + '/mkt-voice.png' });
await p.locator('#mkvidbtn').tap(); await p.waitForSelector('video.mkvid', { timeout: 60000 });
const info = await p.evaluate(async () => { const M = window.__bpAi.MK; const b = M.vid; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768)); return { type: b.type, size: b.size, audio: M.vidAudio, b64: btoa(s) }; });
fs.writeFileSync(OUT + '/sample-raw.' + (info.type.includes('mp4') ? 'mp4' : 'webm'), Buffer.from(info.b64, 'base64'));
ok(info.audio, 'video recorded with sound (' + info.type + ', ' + info.size + ' bytes)');
ok(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
console.log(fails ? fails + ' FAILED' : 'ALL OK'); await browser.close(); process.exit(fails ? 1 : 0);
