// Speed check (v21): time from navigation to Home visible, for the owner (/admin, Home tiles) and a logged-in customer (/ services
// grid), plus the owner's Pending. Chrome at 360x800 with DevTools "Fast 3G" (562.5 ms RTT, ~1.44 Mbps down, ~675 kbps up).
// cold = a fresh browser profile (empty cache, no service worker); warm = the second open in the same profile.
// The local server gzips like the live host (GZIP=1). usage: node test/perf-fast3g.mjs <base> <admin-pw> [label]
import { chromium, request } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW, LABEL = ''] = process.argv.slice(2);
const FAST3G = { offline: false, latency: 562.5, downloadThroughput: (1.6 * 1024 * 1024 / 8) * 0.9, uploadThroughput: (750 * 1024 / 8) * 0.9 };
const browser = await chromium.launch();
const OPTS = { viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' };
async function once(p, url, sel) {
  const t0 = Date.now(); await p.goto(url, { waitUntil: 'commit' }); await p.waitForSelector(sel, { state: 'visible', timeout: 120000 });
  const ms = Date.now() - t0; await p.waitForTimeout(2500); await p.goto('about:blank'); return ms;
}
async function scenario(state, url, sel) {
  const ctx = await browser.newContext({ ...OPTS, storageState: state });
  const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', FAST3G);
  let bytes = 0; cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength || 0; });
  const cold = await once(p, url, sel); const coldKb = Math.round(bytes / 1024); bytes = 0;
  const warm = await once(p, url, sel); const warmKb = Math.round(bytes / 1024);
  await ctx.close(); return { cold, warm, coldKb, warmKb };
}
// sessions (made without throttling)
const oc = await browser.newContext(OPTS); const op = await oc.newPage();
await op.goto(BASE + '/staff-login'); await op.waitForSelector('#f:not([hidden])'); await op.fill('#pw', PW); await op.tap('#go'); await op.waitForURL(/\/admin/); await op.waitForSelector('.stats .stat');
const ownerState = await oc.storageState(); await oc.close();
const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-test-ip': '10.77.0.' + Math.floor(Math.random() * 200) } });
const mob = '90007' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0');
await api.post('/api/auth/signup', { data: { name: 'Perf Test', mobile: mob, dob: '1990-01-01', password: 'cust-pass-123' } });
const custState = await api.storageState();
const res = { label: LABEL, owner_home: [], owner_pending: [], customer_home: [] };
for (let i = 0; i < 2; i++) {
  res.owner_home.push(await scenario(ownerState, BASE + '/admin', '.stats .stat'));
  res.owner_pending.push(await scenario(ownerState, BASE + '/admin#/pending', '#q'));
  res.customer_home.push(await scenario(custState, BASE + '/', '.grid .svc'));
}
const avg = (k, f) => Math.round(res[k].reduce((a, x) => a + x[f], 0) / res[k].length);
console.log(JSON.stringify(res));
console.log(`${LABEL}: owner Home cold ${avg('owner_home', 'cold')} ms / warm ${avg('owner_home', 'warm')} ms (${avg('owner_home', 'coldKb')} KB / ${avg('owner_home', 'warmKb')} KB); ` +
  `owner Pending cold ${avg('owner_pending', 'cold')} / warm ${avg('owner_pending', 'warm')} ms; customer home cold ${avg('customer_home', 'cold')} ms / warm ${avg('customer_home', 'warm')} ms (${avg('customer_home', 'coldKb')} KB / ${avg('customer_home', 'warmKb')} KB)`);
await browser.close();
