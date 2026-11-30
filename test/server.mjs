// Local dev server: runs the built Worker (site/_worker.js) with a node:sqlite D1. usage: DB_FILE=/tmp/x.db PORT=8788 node test/server.mjs
import http from 'node:http';
import zlib from 'node:zlib';
import path from 'node:path';
import { makeD1 } from './d1shim.mjs';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const wmod = await import(path.join(root, 'site/_worker.js')); const worker = wmod.default;
// AI_MOCK=1: answer Gemini calls with fixed sample text (local screenshots only; there is no real key here)
if (process.env.AI_MOCK) wmod._internals.setAiFetch(async (u, init) => {
  const B = JSON.parse(init.body); const p = B.contents[0].parts[0].text; const bn = /Bengali/.test(p); let t = 'OK';
  // v21 AI voice (TTS): AI_MOCK_TTS_PCM = a 24 kHz mono 16-bit PCM file made locally for the demo (Gemini answers the same shape)
  if (B.generationConfig && B.generationConfig.responseModalities) {
    if (!process.env.AI_MOCK_TTS_PCM) return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), { status: 429, headers: { 'content-type': 'application/json' } });
    const pcm = fs.readFileSync(process.env.AI_MOCK_TTS_PCM).toString('base64');
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm } }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  // v21 Talk to Arjun: a Bangla answer from the numbers in the prompt
  if (/You are Arjun/.test(p)) {
    let n = {}; try { n = JSON.parse(/Shop numbers now \(rupees\): (\{.*\})/.exec(p)[1]); } catch (_) {}
    const td = n.today || {}; const txt = bn ? `আজ এখন পর্যন্ত ${td.done_requests || 0}টি রিচার্জ হয়েছে, মোট ₹${td.volume_rs || 0}। কমিশন ₹${td.commission_rs || 0}, লাভ ₹${td.profit_rs || 0}। ${n.pending_now || 0}টি রিকোয়েস্ট বাকি আছে, আগে ওগুলো শেষ করুন। 👍`
      : `Today so far: ${td.done_requests || 0} recharges, volume ₹${td.volume_rs || 0}, commission ₹${td.commission_rs || 0}, profit ₹${td.profit_rs || 0}. ${n.pending_now || 0} requests are pending.`;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: txt, action: null }) }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (/CEO/.test(p)) t = JSON.stringify({ summary: 'Good day: 18 recharges done, ₹4,312 volume and ₹96 profit, better than your 7-day average. 2 requests are waiting and Lapu balance is getting low.', actions: ['Top up Lapu by ₹2,000 before the evening rush.', 'Finish the 2 waiting requests now (oldest 24 min).', 'Post the Jio cashback offer on Facebook and WhatsApp Status.'], warnings: ['Lapu balance low: ₹640', '2 requests waiting more than 10 min'] });
  else if (/end-of-day report/.test(p)) t = 'Today: 18 recharges, volume ₹4,312\nCommission ₹121, cashback ₹25, profit ₹96\n1 rejected, 2 pending, 3 new customers\n7-day average profit ₹74: today is 30% better.\nTip: top up Lapu before 6 PM tomorrow.';
  else if (/reminder/.test(p)) t = '2 recharges have been waiting over 10 minutes (oldest 24 min). Please finish them now.';
  else if (/support tickets/.test(p)) { const ids = [...p.matchAll(/"id":(\d+)/g)].map((m) => Number(m[1])); t = JSON.stringify({ replies: ids.map((id) => ({ id, reply: 'দুঃখিত! আপনার রিচার্জটা আমরা দেখছি। 10 মিনিটের মধ্যে হয়ে যাবে, না হলে টাকা ফেরত দেব। 🙏' })) }); }
  else if (/Facebook\/Instagram post/.test(p)) t = JSON.stringify(bn ? { caption: '🔥 দীপাবলি অফার! Jio রিচার্জে 5% ক্যাশব্যাক 💸\n⚡ মুহূর্তে রিচার্জ, সম্পূর্ণ নিরাপদ।\n📲 আজই B Pay অ্যাপ খুলে রিচার্জ করুন!', hashtags: ['BPay', 'JioRecharge', 'Cashback', 'DiwaliOffer', 'WestBengal', 'MobileRecharge'], headline: 'দীপাবলি অফার', sub: 'Jio রিচার্জে 5% ক্যাশব্যাক', cta: 'এখনই রিচার্জ' }
    : { caption: '🔥 Diwali offer! 5% cashback on every Jio recharge 💸\n⚡ Instant & safe.\n📲 Recharge in the B Pay app today!', hashtags: ['BPay', 'JioRecharge', 'Cashback', 'DiwaliOffer'], headline: 'Diwali Offer', sub: '5% cashback on Jio recharge', cta: 'Recharge now' });
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
});
const DB = makeD1(process.env.DB_FILE || ':memory:');
const port = Number(process.env.PORT || 8788);
// local stand-in for the R2 file storage binding BACKUPS (files in R2_DIR; default: a temp folder)
import fs from 'node:fs'; import os from 'node:os';
const R2_DIR = process.env.R2_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'bpay-r2-'));
const fk = (k) => path.join(R2_DIR, encodeURIComponent(k));
const BACKUPS = {
  async put(k, body, o = {}) { fs.writeFileSync(fk(k), body instanceof ArrayBuffer ? Buffer.from(new Uint8Array(body)) : body); fs.writeFileSync(fk(k) + '.meta', JSON.stringify(o.customMetadata || {})); },
  async get(k) { if (!fs.existsSync(fk(k))) return null; const raw = fs.readFileSync(fk(k)); const b = raw.toString('utf8'); return { size: raw.length, body: raw, text: async () => b }; },
  async list({ prefix = '' } = {}) { return { truncated: false, objects: fs.readdirSync(R2_DIR).filter((f) => !f.endsWith('.meta')).map(decodeURIComponent).filter((k) => k.startsWith(prefix))
    .map((k) => ({ key: k, size: fs.statSync(fk(k)).size, uploaded: fs.statSync(fk(k)).mtime, customMetadata: JSON.parse(fs.readFileSync(fk(k) + '.meta', 'utf8')) })) }; },
  async delete(keys) { for (const k of [].concat(keys)) { fs.rmSync(fk(k), { force: true }); fs.rmSync(fk(k) + '.meta', { force: true }); } },
};
// local stand-in for the static-file binding ASSETS (files under site/ other than the Worker itself)
const ASSETS = { async fetch(rq) { const p = new URL(rq.url).pathname; const f = path.join(root, 'site', decodeURIComponent(p));
  if (!f.startsWith(path.join(root, 'site') + path.sep) || p.endsWith('.js') || !fs.existsSync(f) || !fs.statSync(f).isFile()) return new Response('Not found', { status: 404 });
  const buf = fs.readFileSync(f); return new Response(rq.method === 'HEAD' ? null : buf, { status: 200, headers: { 'content-length': String(buf.length), 'content-type': 'application/octet-stream' } }); } };
http.createServer(async (req, res) => { try {
  const chunks = []; for await (const c of req) chunks.push(c);
  const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  headers.set('cf-connecting-ip', req.headers['x-test-ip'] || req.socket.remoteAddress || '127.0.0.1');
  if (headers.get('cookie')) headers.set('cookie', headers.get('cookie').replace(/(^|;\s*)(bp[acn])=/g, '$1__Host-$2='));
  const r = new Request('http://localhost:' + port + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const out = await worker.fetch(r, { DB, BACKUPS, ASSETS }, { waitUntil: (p) => p.catch((e) => console.error(e)), passThroughOnException() {} });
  const h = {}; out.headers.forEach((v, k) => { if (k === 'set-cookie') return; h[k] = v; });
  const cookies = out.headers.getSetCookie ? out.headers.getSetCookie() : [];
  // local http: drop Secure/__Host- so a browser on http://localhost keeps the cookie
  if (cookies.length) h['set-cookie'] = cookies.map((c) => process.env.KEEP_SECURE ? c : c.replace(/; Secure/g, '').replace(/__Host-/g, ''));
  let body = Buffer.from(await out.arrayBuffer());
  // GZIP=1: compress text like the live host does (used by the speed check)
  if (process.env.GZIP && /gzip/.test(req.headers['accept-encoding'] || '') && /text|javascript|json|svg/.test(h['content-type'] || '') && body.length > 1024) { body = zlib.gzipSync(body); h['content-encoding'] = 'gzip'; h['content-length'] = String(body.length); }
  res.writeHead(out.status, h);
  res.end(body);
} catch (e) { console.error(e); res.writeHead(500); res.end(String(e)); } }).listen(port, () => console.log('listening ' + port));
