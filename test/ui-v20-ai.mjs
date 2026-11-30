// v20 AI Team in Android-like emulation (360x800, touch), on a local copy with fake data and AI_MOCK=1 (mocked Gemini).
// usage: node test/ui-v20-ai.mjs <base> <admin-pw> <team.png> <marketing.png> <video-out-without-ext>
import { chromium, request } from '/home/user/devtools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const [BASE, PW, SHOT1, SHOT2, VOUT] = process.argv.slice(2);
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
// fake data through the public APIs
const custs = [];
for (const [mob, name] of [['9000030101', 'Bina Das'], ['9000030102', 'Rafiq Ali'], ['9000030103', 'Mou Sen']]) {
  const c = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-test-ip': '10.3.0.' + mob.slice(-1) } });
  const r = await c.post('/api/auth/signup', { data: { name, mobile: mob, dob: '1992-03-04', password: 'cust-pass-123' } }); if (!r.ok()) console.log(await r.text()); custs.push(c);
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.tap('#go'); await p.waitForURL(/\/admin/);
await p.waitForSelector('.stats .stat'); await p.waitForTimeout(500);
const A = (path, body) => p.evaluate(async ([path, body]) => { const r = await fetch('/admin/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return r.json(); }, [path, body]);
await A('/provider/commission', { rates: [{ code: 'JIO', commission: '3', comm_type: 'pct' }, { code: 'AIRTEL', commission: '3', comm_type: 'pct' }] }).catch(() => {});
const refs = []; let u = 412300000100;
for (let i = 0; i < 9; i++) { const c = custs[i % 3]; const r = await c.post('/api/requests', { data: { service: 'mobile', operator: i % 2 ? 'AIRTEL' : 'JIO', circle: 'West Bengal', account: '98765300' + String(10 + i), amount: String([199, 299, 155, 239, 99, 349, 179, 666, 19][i]), utr: String(u++) } }); const j = await r.json(); if (j.request) refs.push(j.request.ref); else console.log(JSON.stringify(j)); }
const q = await A('/queue'); const ids = (q.requests || []).map((r) => r.id).sort((a, b) => a - b);
for (const id of ids.slice(0, 6)) await A(`/requests/${id}/done`, {});
{ const tr = await custs[1].post('/api/tickets', { data: { request_ref: refs[7], category: 'not_received', message: 'রিচার্জ এখনও হয়নি, টাকা কেটে গেছে। 9734012345 এ ফোন করুন' } }); console.log('ticket', tr.status(), (await tr.text()).slice(0, 120)); }
const tReq = Date.now();
await A('/ai/settings', { key: 'AIzaLOCAL-fake-key-for-screens-0000WXYZ', cap: 50, auto: true, pending_min: 1 });
// bottom bar: AI third (owner)
const order = await p.$$eval('.bnav a', (as) => as.map((a) => a.dataset.v)); ok(order.join() === 'home,pending,ai,income,support,customers,more', 'bottom bar ' + order);
await p.locator('.bnav a[data-v="ai"]').tap(); await p.waitForSelector('.aiwrap'); ok(/#\/ai$/.test(p.url()) && (await p.$eval('.bnav a.on', (a) => a.dataset.v)) === 'ai', 'AI tab opens the AI Team');
const tabs = await p.$$eval('.aitabs a', (as) => as.map((a) => a.getAttribute('href'))); ok(tabs.join() === '#/ai,#/aimkt,#/aisupport,#/aiset', 'AI sub-tabs ' + tabs);
await p.locator('.aitabs a[href="#/aiset"]').tap(); await p.waitForSelector('#setai #aikey'); ok((await p.$eval('.bnav a.on', (a) => a.dataset.v)) === 'ai', 'AI settings inside the AI section');
// More menu + Home card
await p.locator('.bnav a[data-v="more"]').tap(); await p.waitForSelector('.menu a'); await p.waitForTimeout(300);
const items = await p.$$eval('.menu a', (as) => as.map((a) => a.getAttribute('href'))); ok(items.indexOf('#/ai') === 1, 'More: AI Team is item 2 ' + items.slice(0, 3).join(','));
await p.locator('.menu a[href="#/ai"]').tap(); await p.waitForSelector('.aiwrap .aiceo'); ok(/#\/ai$/.test(p.url()), 'More → AI Team');
ok((await p.textContent('#htitle')) === 'AI Team', 'title');
// run CEO and the others with finger taps (wait until the pending requests are over 1 min old)
await p.waitForTimeout(Math.max(0, 62000 - (Date.now() - tReq)));
for (const k of ['pending', 'report', 'support', 'ceo']) {
  await p.locator(`#ai-${k} [data-act="airun"]`).scrollIntoViewIfNeeded(); await p.locator(`#ai-${k} [data-act="airun"]`).tap();
  await p.waitForFunction((k) => { const s = document.querySelector('#ai-' + k + ' .aist'); return s && /Done/.test(s.textContent); }, k, { timeout: 15000 }); await p.waitForTimeout(300);
}
ok(/18 recharges/.test(await p.textContent('#ai-ceo')), 'CEO briefing shown');
ok((await p.$$('.aigrid .aicard')).length === 4, '4 agent cards in the grid');
const st = await p.$$eval('.aist', (s) => s.map((x) => x.textContent)); ok(st.every((x) => /Done|Idle/.test(x)), 'status chips ' + st.join(' | '));
await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(2800); // toast gone
if (SHOT1) { await p.setViewportSize({ width: 360, height: 1560 }); await p.waitForTimeout(400); await p.screenshot({ path: SHOT1 }); await p.setViewportSize({ width: 360, height: 800 }); await p.waitForTimeout(300); }
// Support: View → Use this reply fills the ticket box, nothing is sent
const before = await A('/tickets?status=all');
await p.locator('#ai-support [data-act="aiopen"]').tap(); await p.waitForSelector('#sheet [data-act="aiuse"]');
await p.locator('#sheet [data-act="aiuse"]').first().tap(); await p.waitForSelector('#sheet #tr'); await p.waitForTimeout(500);
const filled = await p.inputValue('#sheet #tr'); ok(/রিচার্জটা আমরা দেখছি/.test(filled), 'reply box filled: ' + filled.slice(0, 30));
const after = await A('/tickets?status=all'); const tid = before.tickets[0].id; const msgs = (await A('/tickets/' + tid)).messages;
// opening a ticket marks it read (as before v20); what matters: same status, no new message, no shop reply
ok(after.tickets.length === before.tickets.length && after.tickets[0].status === before.tickets[0].status && msgs.length === 1 && msgs.every((m) => m.sender !== 'admin'), 'nothing sent (status ' + after.tickets[0].status + ', ' + msgs.length + ' message, none from the shop)');
await p.locator('#sheet [data-close]').last().tap().catch(() => {}); await p.waitForTimeout(300);
// Home card
await p.goto(BASE + '/admin#/home'); await p.waitForSelector('.ailink'); await p.locator('.ailink').scrollIntoViewIfNeeded(); await p.locator('.ailink').tap(); await p.waitForSelector('.aiwrap'); ok(/#\/ai$/.test(p.url()), 'Home → AI Team');
// Marketing
await p.locator('#ai-marketing a[data-go="#/aimkt"]').scrollIntoViewIfNeeded(); await p.locator('#ai-marketing a[data-go="#/aimkt"]').tap(); await p.waitForSelector('#mkbrief');
await p.fill('#mkbrief', 'Diwali offer: 5% cashback on every Jio recharge'); await p.selectOption('#mklang', 'bn');
await p.locator('[data-act="mkrun"]').tap(); await p.waitForSelector('#mkcv'); await p.waitForTimeout(1200);
const cap = await p.inputValue('#mkcap'); ok(/দীপাবলি/.test(cap) && /#BPay/.test(cap), 'caption + hashtags');
const px = await p.evaluate(() => { const c = document.getElementById('mkcv'); const d = c.getContext('2d').getImageData(540, 100, 1, 1).data; return [c.width, c.height, d[0], d[1], d[2]]; });
ok(px[0] === 1080 && px[1] === 1080, 'square image 1080x1080 ' + px.join(','));
ok(await p.evaluate(() => !!window.__bpMk.MK.img && window.__bpMk.MK.img.size > 20000), 'JPEG made');
await p.evaluate(() => { const c = document.getElementById('mkcv').closest('.card'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 64); }); await p.waitForTimeout(400);
if (SHOT2) await p.screenshot({ path: SHOT2 });
const fs2 = await p.evaluate(() => fetch('/logo.png').then((r) => r.status)); ok(fs2 === 200, 'logo loads');
// Video (vertical), recorded in the browser
await p.locator('[data-act="mkfmt"][data-f="vertical"]').tap();
await p.locator('[data-act="mkvid"]').scrollIntoViewIfNeeded(); await p.locator('[data-act="mkvid"]').tap();
await p.waitForSelector('video.mkvid', { timeout: 30000 }); await p.waitForTimeout(500);
const vid = await p.evaluate(async () => { const b = window.__bpMk.MK.vid; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768)); return { type: b.type, b64: btoa(s) }; });
const ext = vid.type.includes('mp4') ? 'mp4' : 'webm'; const out = VOUT + '.' + ext; fs.writeFileSync(out, Buffer.from(vid.b64, 'base64')); console.log('video', out, vid.type, fs.statSync(out).size);
ok(fs.statSync(out).size > 50000, 'video has content');
// Share button exists; the Facebook/Instagram note shows while auto-post is OFF
ok(await p.isVisible('[data-act="mkvidshare"]') && /Posting straight to your Facebook Page/.test(await p.textContent('#mkout')), 'share + auto-post OFF note');
// Settings card
await p.goto(BASE + '/admin#/settings'); await p.waitForSelector('#setailink'); await p.locator('#setailink').tap(); await p.waitForSelector('#setai #aikey'); ok(/#\/aiset$/.test(p.url()), 'Settings → AI settings'); await p.waitForTimeout(400);
ok(/saved · …WXYZ/.test(await p.textContent('#setai')), 'key shows saved · …last4 only'); ok(!(await p.content()).includes('AIzaLOCAL-fake'), 'key never in the page');
// Bengali
await p.goto(BASE + '/admin#/more'); await p.waitForSelector('[data-setlang="bn"]'); await p.locator('[data-setlang="bn"]').tap(); await p.waitForTimeout(1000);
await p.goto(BASE + '/admin#/ai'); await p.waitForSelector('.aiwrap'); await p.waitForTimeout(800);
const bn = await p.textContent('.aiwrap'); ok(/AI টিম/.test(bn) && /ফ্রি Gemini প্ল্যান/.test(bn) && /আপনার টিম/.test(bn), 'bn labels');
if (process.env.SHOT_BN) await p.screenshot({ path: process.env.SHOT_BN, fullPage: true });
await p.goto(BASE + '/admin#/more'); await p.waitForSelector('[data-setlang="en"]'); await p.locator('[data-setlang="en"]').tap(); await p.waitForTimeout(600);
ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
await browser.close(); console.log(fails ? fails + ' FAILED' : 'ALL OK'); process.exit(fails ? 1 : 0);
