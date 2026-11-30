// v20: AI Team. Owner only, the Gemini key + Meta token are write-only, a daily call cap, Support never sends, agents never change
// business data. Gemini and the Graph API are mocked (there is no real key here).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const W = mod._internals;
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-20', alg: 'RS256', use: 'sig' };
const PROJECT = 'bagbul-pay-test';
const FBCFG = { firebase_api_key: 'AIzaFAKE-test-key-not-real-0000000000', firebase_auth_domain: 'bagbul-pay-test.firebaseapp.com', firebase_project_id: PROJECT, firebase_app_id: '1:123456789012:web:abcdef123456' };
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function tok(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'test-kid-20', typ: 'JWT' });
  const p = b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: 'uid-' + Math.random(), auth_time: now - 5, iat: now - 5, exp: now + 3600,
    email_verified: true, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims });
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
}
const KEY = 'AIzaSyTEST-gemini-key-SECRET-0000ABCD';
const FBTOKEN = 'EAAGtestPageAccessToken-SECRET-xyz9876';
const PAGE = '102938475610293', IG = '17841400000000099';
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;
function r2() {
  const m = new Map();
  return { m, async put(k, body, o = {}) { const b = Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body); m.set(k, { b, type: o.httpMetadata && o.httpMetadata.contentType }); },
    async get(k) { const o = m.get(k); return o ? { size: o.b.length, body: o.b, text: async () => o.b.toString() } : null; },
    async list({ prefix = '' } = {}) { return { truncated: false, objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: m.get(key).b.length, uploaded: new Date(), customMetadata: {} })) }; },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); } };
}
// Gemini mock: records every call; answers per agent with JSON (or text)
function geminiMock(calls, { status = 200, error = null } = {}) {
  return async (u, init) => {
    const body = JSON.parse(init.body); const prompt = body.contents[0].parts[0].text;
    calls.push({ url: String(u), key: init.headers['x-goog-api-key'], prompt });
    if (status !== 200) return new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });
    let text = 'OK';
    if (/CEO/.test(prompt)) text = JSON.stringify({ summary: 'MOCK CEO summary.', actions: ['Do A', 'Do B', 'Do C'], warnings: ['Watch pending'] });
    else if (/end-of-day report/.test(prompt)) text = 'MOCK report text';
    else if (/reminder/.test(prompt)) text = 'MOCK reminder';
    else if (/support tickets/.test(prompt)) { const ids = [...prompt.matchAll(/"id":(\d+)/g)].map((m) => Number(m[1])); text = JSON.stringify({ replies: ids.map((id) => ({ id, reply: 'MOCK reply for ' + id })) }); }
    else if (/Facebook\/Instagram post/.test(prompt)) text = JSON.stringify({ caption: 'MOCK caption 🔥', hashtags: ['BPay', '#Recharge'], headline: 'Big Offer', sub: 'Cashback today', cta: 'Recharge now' });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
async function seeded() {
  const { env, DB } = await freshEnv(); env.BACKUPS = r2(); W.resetSnapshotMemo();
  W.setJwksFetcher(async () => ({ keys: [jwk], ttl: 3600e3 }));
  const admin = await adminLogin(env); assert.equal((await admin.post('/admin/api/security', FBCFG)).status, 200);
  const A = await signup(env, '9000020101', 'Bina Secretname');
  const utr = nextUtr();
  const r = await A.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876520001', amount: '199', utr }); assert.equal(r.status, 200, r.text);
  const r2_ = await A.post('/api/requests', { service: 'mobile', operator: 'AIRTEL', circle: 'West Bengal', account: '9876520002', amount: '99', utr: nextUtr() }); assert.equal(r2_.status, 200);
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, r2_.json.request.ref)}/done`, {})).status, 200);
  DB.raw.prepare(`UPDATE requests SET created_at=? WHERE ref=?`).run(new Date(Date.now() - 25 * 60e3).toISOString(), r.json.request.ref); // pending 25 min
  const tk = await A.post('/api/tickets', { request_ref: r.json.request.ref, category: 'not_received', message: `Recharge hoyni, UTR ${utr}, call me 9734012345` }); assert.equal(tk.status, 200, tk.text);
  return { env, DB, admin, A, utr, ref: r.json.request.ref };
}
const ROUTES = [['GET', '/admin/api/ai/settings'], ['GET', '/admin/api/ai/team'], ['POST', '/admin/api/ai/settings'], ['POST', '/admin/api/ai/test'], ['POST', '/admin/api/ai/meta'],
  ['POST', '/admin/api/ai/run'], ['POST', '/admin/api/ai/social/fb'], ['POST', '/admin/api/ai/social/ig'], ['POST', '/admin/api/ai/social/ig-publish']];

test('v20 AI routes need the owner: no session = 404, a customer = 404, staff and manager = 403 (nothing leaks)', async () => {
  const { env, admin, A } = await seeded();
  assert.equal((await admin.post('/admin/api/ai/settings', { key: KEY })).status, 200);
  const anon = new Client(env, '10.20.0.1');
  for (const [m, p] of ROUTES) {
    const a = m === 'GET' ? await anon.get(p) : await anon.post(p, { agent: 'ceo' }); assert.equal(a.status, 404, 'no session ' + p); assert.ok(!a.text.includes('key_saved'));
    const c = m === 'GET' ? await A.get(p) : await A.post(p, { agent: 'ceo' }); assert.ok([401, 404].includes(c.status), 'customer ' + p + ' ' + c.status);
  }
  const up = await anon.req('POST', '/admin/api/ai/media', 'x', { 'content-type': 'image/jpeg' }); assert.equal(up.status, 404);
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  let n = 1;
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const s = new Client(env, '10.20.1.' + (n++)); await s.post('/api/auth/firebase', { idToken: tok({ email }) });
    assert.equal((await s.get('/admin/api/me')).status, 200, 'signed in as ' + email);
    for (const [m, p] of ROUTES) { const r = m === 'GET' ? await s.get(p) : await s.post(p, { agent: 'ceo' }); assert.equal(r.status, 403, email + ' ' + p); assert.ok(!r.text.includes('key_saved')); }
    assert.equal((await s.req('POST', '/admin/api/ai/media', 'x', { 'content-type': 'image/jpeg' })).status, 403);
  }
});

test('v20 the Gemini key and the Meta token never appear in any response, backup, Excel, audit or prompt; restore keeps them', async () => {
  const { env, DB, admin, A, utr } = await seeded();
  const calls = []; W.setAiFetch(geminiMock(calls));
  try {
    const texts = [];
    let r = await admin.post('/admin/api/ai/settings', { key: KEY, model: 'gemini-3.6-flash', cap: 20 }); assert.equal(r.status, 200, r.text); texts.push(r.text);
    assert.equal(r.json.ai.key_saved, true); assert.equal(r.json.ai.key_last4, 'ABCD'); assert.equal(r.json.ai.model, 'gemini-3.6-flash');
    r = await admin.post('/admin/api/ai/meta', { page_id: PAGE, token: FBTOKEN, ig_id: IG, enabled: true }); assert.equal(r.status, 200, r.text); texts.push(r.text);
    assert.equal(r.json.ai.meta.enabled, true); assert.equal(r.json.ai.meta.token_last4, FBTOKEN.slice(-4));
    r = await admin.post('/admin/api/ai/test', {}); assert.equal(r.json.result, 'ok'); texts.push(r.text);
    for (const a of ['ceo', 'report', 'pending', 'support', 'marketing']) { const x = await admin.post('/admin/api/ai/run', { agent: a, lang: 'en' }); assert.equal(x.status, 200, x.text); assert.equal(x.json.gemini, 'ok', a); texts.push(x.text); }
    for (const p of ['/admin/api/ai/settings', '/admin/api/ai/team', '/admin/api/settings', '/admin/api/me', '/admin/api/audit', '/admin/api/backup/full', '/admin/api/dashboard']) texts.push((await admin.get(p)).text);
    for (const w of ['audit', 'cashbook', 'closeday', 'customers', 'income', 'requests', 'staff', 'templates', 'tickets', 'topups', 'wallet']) texts.push((await admin.get('/admin/api/backup/csv/' + w)).text);
    texts.push(JSON.stringify(await W.makeBackup(env.DB)), (await A.get('/api/config')).text, JSON.stringify(DB.raw.prepare(`SELECT * FROM audit`).all()), JSON.stringify(DB.raw.prepare(`SELECT * FROM ai_runs`).all()));
    for (const x of texts) for (const secret of [KEY, KEY.slice(0, -4), FBTOKEN, FBTOKEN.slice(0, -4), PAGE, IG]) assert.ok(!x.includes(secret), 'secret leaked: ' + x.slice(0, 120));
    const bk = await W.makeBackup(env.DB); assert.ok(!bk.tables.settings.some((s) => /^(ai_|meta_)/.test(s.k)), 'no ai_/meta_ settings in a backup');
    // Gemini got the key only in its header; the prompts carry no customer name, mobile number, UTR or token
    assert.ok(calls.length >= 6); for (const c of calls) {
      assert.equal(c.key, KEY); assert.ok(!c.url.includes(KEY), 'key not in URL'); assert.match(c.url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.6-flash:generateContent$/);
      for (const bad of [utr, '9734012345', '9000020101', '9876520001', 'Secretname', FBTOKEN, 'correct horse']) assert.ok(!c.prompt.includes(bad), 'prompt carries ' + bad);
    }
    assert.ok(calls.some((c) => c.prompt.includes('97xxxxxx45')), 'phone in ticket text masked as 97xxxxxx45');
    // restore keeps the saved key/token and ignores ai_/meta_ values inside a file
    bk.tables.settings.push({ k: 'ai_gemini_key', v: 'AIzaINJECTED-from-file-000000000000' }, { k: 'meta_fb_token', v: 'INJECTED-token-from-file-0000000000' });
    const rs = await admin.post('/admin/api/restore', { backup: bk, confirm: 'RESTORE' }); assert.equal(rs.status, 200, rs.text);
    assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='ai_gemini_key'`).get().v, KEY);
    assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='meta_fb_token'`).get().v, FBTOKEN);
    assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM audit WHERE action IN ('ai.settings','ai.meta.save','ai.test','ai.run')`).get().n >= 8);
  } finally { W.setAiFetch(null); }
});

test('v20 daily call cap: stops calling Gemini at the cap and falls back to built-in text; 429 = "free limit", bad key = invalid', async () => {
  const { DB, admin } = await seeded();
  const calls = []; W.setAiFetch(geminiMock(calls));
  try {
    assert.equal((await admin.post('/admin/api/ai/settings', { key: KEY, cap: 2 })).status, 200);
    const out = []; for (let i = 0; i < 4; i++) out.push((await admin.post('/admin/api/ai/run', { agent: 'report', lang: 'en' })).json);
    assert.deepEqual(out.map((o) => o.gemini), ['ok', 'ok', 'cap', 'cap']); assert.equal(calls.length, 2, 'Gemini called exactly cap times');
    assert.match(out[2].run.output.text, /Recharges done/); assert.equal(out[2].run.ai, false); assert.equal(out[3].ai.used_today, 2);
    assert.match(out[2].note, /limit/i);
    // a 429 from Google: "free limit reached", built-in text, no crash
    DB.raw.prepare(`DELETE FROM rate WHERE k LIKE 'ai:day:%'`).run(); assert.equal((await admin.post('/admin/api/ai/settings', { cap: 50 })).status, 200);
    W.setAiFetch(geminiMock(calls, { status: 429, error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }));
    const q = (await admin.post('/admin/api/ai/run', { agent: 'ceo', lang: 'bn' })).json; assert.equal(q.gemini, 'quota'); assert.match(q.note, /Free limit reached, try later/);
    assert.match(q.run.output.summary, /আজ/); assert.ok(q.run.output.actions.length >= 1);
    const t = (await admin.post('/admin/api/ai/test', {})).json; assert.equal(t.result, 'quota');
    W.setAiFetch(geminiMock(calls, { status: 400, error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }));
    assert.equal((await admin.post('/admin/api/ai/test', {})).json.result, 'invalid');
    // no key at all: agents still answer, and Gemini is never called
    assert.equal((await admin.post('/admin/api/ai/settings', { remove_key: true })).status, 200); const before = calls.length;
    const nk = (await admin.post('/admin/api/ai/run', { agent: 'marketing', lang: 'hi', amount: 199, operator: 'Jio' })).json; assert.equal(nk.gemini, 'nokey'); assert.equal(calls.length, before);
    assert.match(nk.run.output.headline, /₹199/); assert.ok(nk.run.output.hashtags.includes('#BPay'));
    assert.equal((await admin.post('/admin/api/ai/settings', { cap: 0 })).status, 400);
  } finally { W.setAiFetch(null); }
});

test('v20 Support never sends by itself: drafts only, the ticket and its messages are untouched', async () => {
  const { DB, admin } = await seeded();
  const calls = []; W.setAiFetch(geminiMock(calls));
  try {
    const t0 = DB.raw.prepare(`SELECT * FROM tickets`).all(); const m0 = DB.raw.prepare(`SELECT * FROM ticket_msgs`).all();
    await admin.post('/admin/api/ai/settings', { key: KEY });
    const r = await admin.post('/admin/api/ai/run', { agent: 'support', lang: 'en' }); assert.equal(r.status, 200, r.text);
    const d = r.json.run.output.drafts; assert.equal(d.length, 1); assert.equal(d[0].ticket_id, t0[0].id); assert.match(d[0].reply, /^MOCK reply/); assert.equal(r.json.run.output.sent, false);
    // without a key: a built-in draft, still nothing sent
    await admin.post('/admin/api/ai/settings', { remove_key: true });
    const r2_ = await admin.post('/admin/api/ai/run', { agent: 'support', lang: 'en' }); assert.match(r2_.json.run.output.drafts[0].reply, /checking your request/);
    assert.deepEqual(DB.raw.prepare(`SELECT * FROM tickets`).all(), t0, 'tickets unchanged'); assert.deepEqual(DB.raw.prepare(`SELECT * FROM ticket_msgs`).all(), m0, 'no message added');
    assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM ticket_msgs WHERE sender='admin'`).get().n, 0);
    // the server code of the Support agent has no path to the reply endpoint or WhatsApp
    const src = read('src/worker.js'); const body = src.slice(src.indexOf("} else if (agent === 'support')"), src.indexOf("} else if (agent === 'marketing')"));
    assert.ok(!/INSERT INTO ticket_msgs|UPDATE tickets|whatsapp|sendPush/i.test(body));
    // and the screen fills the existing reply box instead of sending
    const adm = read('src/admin/ai.js'); const use = adm.slice(adm.indexOf('ACTS.aiuse'), adm.indexOf('ACTS.aiuse') + 600);
    assert.match(use, /querySelector\('#tr'\)/); assert.ok(!/api\(`?['"`]\/tickets\/.*reply/.test(use), 'no send call');
  } finally { W.setAiFetch(null); }
});

test('v20 AI agents are read-only on business data: running every agent changes no business table', async () => {
  const { DB, admin } = await seeded();
  const tables = ['customers', 'requests', 'utrs', 'topups', 'wallet_tx', 'saved_numbers', 'cashbook', 'services', 'operators', 'plans', 'offers', 'settings', 'tickets', 'ticket_msgs', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff', 'admins'];
  const calls = []; W.setAiFetch(geminiMock(calls));
  try {
    await admin.post('/admin/api/ai/settings', { key: KEY, auto: true });
    const snap = () => Object.fromEntries(tables.map((t) => [t, JSON.stringify(DB.raw.prepare(`SELECT * FROM ${t}`).all())]));
    const before = snap();
    for (const a of ['ceo', 'report', 'pending', 'support', 'marketing', 'ceo']) assert.equal((await admin.post('/admin/api/ai/run', { agent: a, lang: 'en', brief: 'Diwali 5% cashback' })).json.gemini, 'ok');
    await admin.get('/admin/api/ai/team'); await admin.get('/admin/api/me');
    const after = snap(); for (const t of tables) assert.equal(after[t], before[t], 'changed: ' + t);
    assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM ai_runs`).get().n >= 6);
    const team = (await admin.get('/admin/api/ai/team')).json; assert.equal(team.agents.ceo.output.summary, 'MOCK CEO summary.'); assert.equal(team.agents.ceo.output.actions.length, 3);
    assert.equal(team.agents.pending.output.items.length, 1); assert.ok(team.agents.pending.output.items[0].minutes >= 24);
    assert.equal(team.agents.marketing.output.caption, 'MOCK caption 🔥'); assert.deepEqual(team.agents.marketing.output.hashtags, ['#BPay', '#Recharge']);
  } finally { W.setAiFetch(null); }
});

test('v20 media for auto-post: owner upload to R2 under a random key, public /m/<key>; Facebook + Instagram via the Graph API (mocked)', async () => {
  const { env, admin } = await seeded();
  const graph = []; W.setMetaFetch(async (u, init) => { graph.push({ u: String(u), body: init.body || '' });
    const p = String(u); if (p.includes('/photos')) return Response.json({ id: '1', post_id: PAGE + '_55' }); if (p.endsWith('/media')) return Response.json({ id: '9001' }); if (p.endsWith('/media_publish')) return Response.json({ id: '9002' });
    if (p.includes('status_code')) return Response.json({ status_code: 'FINISHED' }); return Response.json({ error: { message: 'x', code: 1 } }, { status: 400 }); });
  try {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    let r = await admin.req('POST', '/admin/api/ai/media', jpg.toString('latin1'), { 'content-type': 'image/jpeg' });
    // (the test client sends strings; the server stores the raw bytes)
    assert.equal(r.status, 200, r.text); const k = r.json.key; assert.match(k, /^[0-9a-f]{32}\.jpg$/);
    const anon = new Client(env, '10.20.9.9'); const g = await anon.get('/m/' + k); assert.equal(g.status, 200); assert.equal(g.headers.get('content-type'), 'image/jpeg');
    assert.equal((await anon.get('/m/' + '0'.repeat(32) + '.jpg')).status, 404); assert.equal((await anon.get('/m/../weekly/x.json')).status, 404);
    assert.equal((await admin.post('/admin/api/ai/social/fb', { media_key: k, caption: 'hi' })).status, 400, 'OFF by default');
    await admin.post('/admin/api/ai/meta', { page_id: PAGE, token: FBTOKEN, ig_id: IG, enabled: true });
    r = await admin.post('/admin/api/ai/social/fb', { media_key: k, caption: 'Offer!' }); assert.equal(r.status, 200, r.text); assert.equal(r.json.posted, true);
    r = await admin.post('/admin/api/ai/social/ig', { media_key: k, caption: 'Offer!' }); assert.equal(r.status, 200, r.text); assert.equal(r.json.posted, true);
    assert.ok(graph.every((c) => !c.u.includes(FBTOKEN)), 'token never in a URL'); assert.ok(graph[0].u.endsWith(PAGE + '/photos'));
    assert.ok(graph[0].body.includes(encodeURIComponent('https://bpay.sites.tab.bot/m/' + k)));
    assert.ok(!(await admin.get('/admin/api/audit')).text.includes(FBTOKEN));
  } finally { W.setMetaFetch(null); }
});

test('v20 AI Team screen: owner-only views, More + Home entry, data-act buttons on the v17 tap scheme, labels in en/bn/hi, default model from Google docs', () => {
  const a = read('src/admin/admin.js') + read('src/admin/ai.js'); // v21: the AI screens live in ai.js (loaded on demand)
  assert.match(a, /\['ai', 'bot', '🤖 AI Team'/); assert.ok(a.indexOf("['ai', 'bot'") < a.indexOf("['requests', 'list'"), 'near the top of More');
  assert.match(a, /href="#\/ai" data-go="#\/ai"/); assert.ok(!/const NAV = \[[^\n]*\['ai', 'bot'/.test(a), 'v21: AI left the bottom bar (big card on Home)'); assert.match(a, /aiHomeCard\(\)/);
  for (const k of ['ai', 'aimkt', 'aisupport', 'aiset']) assert.match(a, new RegExp(`\\['${k}', '`), 'AI section tab ' + k); assert.match(a, /VIEWS = \{ ai: viewAi, aichat: viewAiChat, aimkt: viewAiMkt/);
  assert.match(a, /closest\('\[data-go\],\[data-act\]'\)/); assert.match(a, /data-act="airun"/); assert.match(a, /data-act="aiuse"/);
  assert.match(a, /MediaRecorder/); assert.match(a, /navigator\.share\(\{ files/); assert.match(a, /captureStream\(30\)/);
  assert.match(a, /Free Gemini plan: Google may see the text sent to AI \(totals and ticket text\)\./);
  assert.ok(!/ROLE_VIEWS = \{[^}]*'ai'/.test(a), 'staff and managers cannot see it');
  assert.equal(W.AI_DEFAULT_MODEL, 'gemini-3.8-flash'); assert.ok(W.AI_MODELS.includes('gemini-flash-latest'));
  const T = {}; const ctx = { window: {} };
  for (const f of ['src/public/i18n.js', 'src/admin/i18n-admin.js']) new Function('window', read(f))(ctx.window);
  Object.assign(T, ctx.window.BP_I18N.T);
  const NEW = ['🤖 AI Team', 'AI Team', 'Run now', 'Use this reply', 'Free Gemini plan: Google may see the text sent to AI (totals and ticket text).', '🤖 AI brain (Gemini)', 'Gemini API key',
    'Download image', 'Download video', 'Copy caption', 'Share', '🎬 Make video', '✨ Write post', 'Post image to Facebook Page', 'Today {0} / {1} AI calls', 'Free limit reached, try later. Built-in text used.',
    'Daily briefing: what happened, 3 actions, warnings', 'CEO, reports, support replies, posts and videos', 'Facebook / Instagram auto-post', 'How to get a free Gemini key'];
  for (const k of NEW) { assert.ok(Array.isArray(T[k]) && T[k][0] && T[k][1], 'bn + hi for: ' + k); assert.ok(/[\u0980-\u09FF]/.test(T[k][0]) || /^[\w\s✨🤖]+$/.test(k), 'bn script: ' + k); }
  assert.ok(ctx.window.BP_AI_HELP.gemini.bn.includes('aistudio.google.com') && ctx.window.BP_AI_HELP.gemini.hi.includes('Create API key'));
  // masking helper: a phone keeps 2+2 digits, a UTR is removed
  assert.equal(W.aiMask('call 9876543210 now'), 'call 98xxxxxx10 now'); assert.equal(W.aiMask('UTR 412345678901'), 'UTR [number]');
});
