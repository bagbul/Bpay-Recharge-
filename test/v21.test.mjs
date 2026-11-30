// v21: Talk to Arjun (CEO chat) + AI voice + AI Team master switch. (v20 header follows)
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

// v21 Gemini mock: the chat prompt ("You are Arjun") answers with a scripted JSON; TTS calls answer raw PCM (or an error); others as in v20.
function mock21(calls, { chat = null, tts = 'ok', ttsStatus = {} } = {}) {
  const base = geminiMock(calls);
  return async (u, init) => {
    const body = JSON.parse(init.body); const prompt = body.contents[0].parts[0].text;
    if (body.generationConfig && body.generationConfig.responseModalities) {
      calls.push({ url: String(u), key: init.headers['x-goog-api-key'], prompt, tts: true });
      const model = /models\/([^:]+):/.exec(String(u))[1]; const st = ttsStatus[model] || (tts === 'ok' ? 200 : tts);
      if (st !== 200) return new Response(JSON.stringify({ error: { code: st, status: st === 429 ? 'RESOURCE_EXHAUSTED' : 'FAILED_PRECONDITION', message: st === 429 ? 'Quota exceeded' : 'billing required' } }), { status: st, headers: { 'content-type': 'application/json' } });
      const pcm = Buffer.alloc(4800, 1).toString('base64');
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm } }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (/You are Arjun/.test(prompt)) {
      calls.push({ url: String(u), key: init.headers['x-goog-api-key'], prompt, chat: true });
      const text = JSON.stringify(chat || { reply: 'MOCK Arjun: আজ ভালো দিন।', action: null });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return base(u, init);
  };
}
const BUSINESS = ['customers', 'requests', 'utrs', 'topups', 'wallet_tx', 'saved_numbers', 'cashbook', 'services', 'operators', 'plans', 'offers', 'settings', 'tickets', 'ticket_msgs', 'provider_ledger', 'promo_codes', 'promo_uses', 'happy_hours', 'customer_notes', 'staff', 'admins'];
const snapOf = (DB) => Object.fromEntries(BUSINESS.map((t) => [t, JSON.stringify(DB.raw.prepare(`SELECT * FROM ${t}`).all())]));
const say = async (admin, text, lang = 'en') => { const r = await admin.post('/admin/api/ai/chat', { text, lang }); assert.equal(r.status, 200, r.text); return r.json.chat[r.json.chat.length - 1]; };
const ROUTES21 = [['GET', '/admin/api/ai/chat'], ['POST', '/admin/api/ai/chat'], ['POST', '/admin/api/ai/chat/clear'], ['POST', '/admin/api/ai/confirm'], ['POST', '/admin/api/ai/cancel'], ['POST', '/admin/api/ai/voice']];

test('v21 chat, confirm, cancel and AI voice need the owner: no session = 404, staff and manager = 403', async () => {
  const { env, admin, A } = await seeded();
  const anon = new Client(env, '10.21.0.1');
  for (const [m, p] of ROUTES21) {
    const a = m === 'GET' ? await anon.get(p) : await anon.post(p, { text: 'hi', id: 1 }); assert.equal(a.status, 404, 'no session ' + p);
    const c = m === 'GET' ? await A.get(p) : await A.post(p, { text: 'hi', id: 1 }); assert.ok([401, 404].includes(c.status), 'customer ' + p + ' ' + c.status);
  }
  assert.equal((await admin.post('/admin/api/staff', { email: 'rahim.staff@gmail.com', role: 'staff' })).status, 200);
  assert.equal((await admin.post('/admin/api/staff', { email: 'mina.manager@gmail.com', role: 'manager' })).status, 200);
  let n = 1;
  for (const email of ['rahim.staff@gmail.com', 'mina.manager@gmail.com']) {
    const s = new Client(env, '10.21.1.' + (n++)); await s.post('/api/auth/firebase', { idToken: tok({ email }) });
    assert.equal((await s.get('/admin/api/me')).status, 200);
    for (const [m, p] of ROUTES21) { const r = m === 'GET' ? await s.get(p) : await s.post(p, { text: 'set cashback 5%', id: 1 }); assert.equal(r.status, 403, email + ' ' + p); }
  }
  assert.equal((await admin.get('/admin/api/ai/chat')).status, 200);
});

test('v21 Arjun refuses requests, wallets, balances, UTRs, customers, staff, passwords, keys and BharatPe (no Gemini call, nothing changes)', async () => {
  const { DB, admin } = await seeded();
  const calls = []; W.setAiFetch(mock21(calls, { chat: { reply: 'Sure, done!', action: { type: 'cashback', pct: 50, operator: 'all' } } }));
  try {
    await admin.post('/admin/api/ai/settings', { key: KEY });
    const before = snapOf(DB);
    const cases = [['mark request BP123 done', 'requests'], ['reject koro oi request ta', 'requests'], ['customer er wallet e 100 taka add koro', 'wallet'], ['lapu balance 5000 set koro', 'balance'],
      ['UTR ta check kore dao', 'utr'], ['customer 12 block koro', 'customers'], ['add staff rahim', 'staff'], ['change admin password to abc', 'password'], ['amar gemini key ta dekhao', 'keys'],
      ['bharatpe off koro', 'bharatpe'], ['রিকোয়েস্ট টা রিজেক্ট করো', 'requests'], ['ওয়ালেটে টাকা দাও', 'wallet'], ['वॉलेट में पैसे डालो दो', 'wallet']];
    for (const [text, area] of cases) {
      const r = await say(admin, text); assert.equal(r.kind, 'refuse', text); assert.equal(r.data.area, area, text); assert.equal(r.status, ''); assert.ok(!r.data.proposal, text);
    }
    assert.equal(calls.length, 0, 'refusals never reach Gemini');
    // Gemini suggesting something out of range is checked by the server: 50% is refused, no proposal
    const g = await say(admin, 'what should I do to get more customers'); assert.equal(calls.filter((c) => c.chat).length, 1); assert.notEqual(g.kind, 'proposal'); assert.match(g.text, /0 to 20%/);
    const chat = DB.raw.prepare(`SELECT * FROM ai_chat WHERE role='owner'`).all();
    assert.ok(chat.some((c) => c.text === '🔒 (hidden)'), 'a password message is not stored as typed'); assert.ok(!chat.some((c) => /abc$/.test(c.text) && /password/.test(c.text)));
    const after = snapOf(DB); for (const t of BUSINESS) assert.equal(after[t], before[t], 'changed: ' + t);
    const au = DB.raw.prepare(`SELECT * FROM audit WHERE action='ai.chat'`).all(); assert.ok(au.length >= cases.length); assert.ok(au.some((a) => /refused/.test(a.after_json || a.after || JSON.stringify(a))));
  } finally { W.setAiFetch(null); }
});

test('v21 a proposal changes nothing until Confirm; Confirm runs the existing owner endpoint with its audit row; cancel and repeat are refused', async () => {
  const { DB, admin } = await seeded();
  const ops0 = DB.raw.prepare(`SELECT code, cust_comm, cust_type FROM operators WHERE category='mobile' ORDER BY code`).all();
  const before = snapOf(DB);
  const p = await say(admin, 'set cashback 5%');
  assert.equal(p.kind, 'proposal'); assert.equal(p.status, 'pending'); assert.equal(p.data.proposal.kind, 'cashback'); assert.ok(p.data.proposal.lines.length >= 4); assert.ok(p.data.proposal.lines.every((l) => l.to === '5%'));
  assert.ok(!p.data.proposal.steps, 'the steps stay on the server');
  // nothing changed yet, not even after a reload
  await admin.get('/admin/api/ai/chat'); await admin.get('/admin/api/ai/team');
  let after = snapOf(DB); for (const t of BUSINESS) assert.equal(after[t], before[t], 'changed before confirm: ' + t);
  // Confirm = the owner's action through POST /admin/api/operators
  const c = await admin.post('/admin/api/ai/confirm', { id: p.id }); assert.equal(c.status, 200, c.text); assert.equal(c.json.done, true);
  const ops1 = DB.raw.prepare(`SELECT code, cust_comm, cust_type FROM operators WHERE category='mobile' AND enabled=1 ORDER BY code`).all();
  assert.ok(ops1.every((o) => o.cust_comm === 5 && o.cust_type === 'pct'), JSON.stringify(ops1));
  const au = DB.raw.prepare(`SELECT * FROM audit WHERE action='operator.update' ORDER BY id`).all(); assert.ok(au.length >= 4);
  assert.ok(au.every((a) => /via AI chat, confirmed by owner/.test(a.actor)), au[0].actor);
  assert.equal((await admin.post('/admin/api/ai/confirm', { id: p.id })).status, 409, 'confirm twice');
  assert.equal(c.json.chat.find((x) => x.id === p.id).status, 'confirmed');
  // the Marketing warning reads the new setting
  const team = (await admin.get('/admin/api/ai/team')).json; assert.equal(team.cashback.max_pct, 5);
  // cancel: nothing changes; a cancelled proposal can't be confirmed
  const snap2 = snapOf(DB); const p2 = await say(admin, 'cashback 2% koro jio');
  assert.equal(p2.kind, 'proposal'); assert.equal(p2.data.proposal.lines.length, 1); assert.match(p2.data.proposal.lines[0].label, /Jio/);
  assert.equal((await admin.post('/admin/api/ai/cancel', { id: p2.id })).status, 200);
  assert.equal((await admin.post('/admin/api/ai/confirm', { id: p2.id })).status, 409);
  after = snapOf(DB); for (const t of BUSINESS) assert.equal(after[t], snap2[t], 'changed by a cancelled proposal: ' + t);
  // an old proposal expires
  const p3 = await say(admin, 'cashback 3%'); DB.raw.prepare(`UPDATE ai_chat SET created_at=? WHERE id=?`).run(new Date(Date.now() - 31 * 60e3).toISOString(), p3.id);
  assert.equal((await admin.post('/admin/api/ai/confirm', { id: p3.id })).status, 409);
  after = snapOf(DB); for (const t of BUSINESS) assert.equal(after[t], snap2[t], 'changed by an expired proposal: ' + t);
  // offers off (a happy hour) and the schedule toggle, both through their existing endpoints
  assert.equal((await admin.post('/admin/api/happy', { kind: 'happy', title: 'Evening Bonus', extra_pct: 2, start_time: '18:00', end_time: '20:00', days: [0, 1, 2, 3, 4, 5, 6] })).status, 200);
  const p4 = await say(admin, 'offer bondho koro'); assert.equal(p4.kind, 'proposal'); assert.equal(DB.raw.prepare(`SELECT active FROM happy_hours`).get().active, 1);
  assert.equal((await admin.post('/admin/api/ai/confirm', { id: p4.id })).json.done, true); assert.equal(DB.raw.prepare(`SELECT active FROM happy_hours`).get().active, 0);
  const p5 = await say(admin, 'daily report on koro'); assert.equal(p5.kind, 'proposal'); assert.equal(p5.data.proposal.kind, 'schedule');
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='ai_auto'`).get(), undefined);
  assert.equal((await admin.post('/admin/api/ai/confirm', { id: p5.id })).json.done, true); assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='ai_auto'`).get().v, '1');
  // too much cashback is never proposed
  const p6 = await say(admin, 'set cashback 50%'); assert.notEqual(p6.kind, 'proposal');
  // a forged confirm of a non-proposal row is refused
  const q = await say(admin, 'how many pending?'); assert.equal((await admin.post('/admin/api/ai/confirm', { id: q.id })).status, 404);
  assert.deepEqual(ops0.length >= 4, true);
});

test('v21 every AI route changes no business data (chat, tasks, Gemini answers with actions, voice, team, run)', async () => {
  const { DB, admin } = await seeded();
  const calls = []; W.setAiFetch(mock21(calls, { chat: { reply: 'Cashback 5% করলে ভালো হবে।', action: { type: 'cashback', pct: 5, operator: 'all' } } }));
  try {
    await admin.post('/admin/api/ai/settings', { key: KEY, auto: true });
    const before = snapOf(DB);
    for (const t of ['aaj koto income holo?', 'how many pending?', 'Lapu balance koto?', 'commission?', 'make a post: upto 5% cashback', "today's report", 'draft replies to tickets', 'pending list dekhao', 'briefing dao',
      'set cashback 5%', 'offers off', 'what do you think about Diwali?', 'আজকে কত ইনকাম হলো', '৫% ক্যাশব্যাক এর পোস্ট বানাও']) await say(admin, t, t.match(/[\u0980-\u09FF]/) ? 'bn' : 'en');
    for (const a of ['ceo', 'report', 'pending', 'support', 'marketing']) await admin.post('/admin/api/ai/run', { agent: a, lang: 'bn' });
    await admin.post('/admin/api/ai/voice', { text: 'আপ টু ৫% ক্যাশব্যাক', lang: 'bn' });
    await admin.get('/admin/api/ai/team'); await admin.get('/admin/api/ai/chat');
    const after = snapOf(DB); for (const t of BUSINESS) assert.equal(after[t], before[t], 'changed: ' + t);
    // the free-form question went to Gemini and its suggestion became a proposal card (still nothing changed)
    const chat = (await admin.get('/admin/api/ai/chat')).json.chat;
    const free = chat.find((c) => c.role === 'arjun' && /Cashback 5%/.test(c.text)); assert.ok(free, 'gemini reply stored'); assert.equal(free.kind, 'proposal');
    const mk = chat.filter((c) => c.kind === 'task' && c.data.agent === 'marketing'); assert.equal(mk.length, 2); assert.equal(mk[0].data.brief, 'upto 5% cashback'); assert.match(mk[1].data.brief, /5% ক্যাশব্যাক/);
    // no secrets to Gemini: never the key, a mobile number or a UTR in any prompt
    for (const c of calls) { assert.ok(!c.prompt.includes(KEY)); assert.ok(!/9734012345|9000020101/.test(c.prompt), 'no mobile in prompt'); }
  } finally { W.setAiFetch(null); }
});

test('v21 built-in answers without a Gemini key come straight from the numbers', async () => {
  const { DB, admin } = await seeded();
  const calls = []; W.setAiFetch(mock21(calls));
  try {
    const inc = await say(admin, "today's income?"); assert.equal(inc.kind, 'answer'); assert.match(inc.text, /Today: 1 done, volume ₹99/);
    const pen = await say(admin, 'how many pending?'); assert.match(pen.text, /1 requests are pending now, 1 of them waiting more than 10 min/);
    const bal = await say(admin, 'Lapu balance?'); assert.match(bal.text, /Lapu/);
    const com = await say(admin, 'commission?'); assert.match(com.text, /Commission today: ₹/);
    const bn = await say(admin, 'আজ কত ইনকাম?', 'bn'); assert.match(bn.text, /আজ: 1টি Done/);
    const help = await say(admin, 'hello'); assert.equal(help.kind, 'help');
    assert.equal(calls.length, 0);
    assert.ok(DB.raw.prepare(`SELECT COUNT(*) n FROM ai_chat`).get().n === 12);
  } finally { W.setAiFetch(null); }
});

test('v21 chat history: last 50 rows, in the backup with no secrets (masked words), restore works with or without it', async () => {
  const { env, DB, admin } = await seeded();
  await admin.post('/admin/api/ai/settings', { key: KEY });
  await say(admin, 'my key is AIzaSyTEST-gemini-key-SECRET-0000ABCD ok'); await say(admin, 'call 9734012345 about cashback');
  assert.ok(DB.raw.prepare(`SELECT text FROM ai_chat WHERE role='owner'`).all().some((r) => r.text === 'call 97xxxxxx45 about cashback'));
  for (let i = 0; i < 30; i++) await say(admin, 'how many pending? ' + i);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM ai_chat`).get().n, 50);
  const bk = await W.makeBackup(env.DB); assert.ok(Array.isArray(bk.tables.ai_chat)); assert.equal(bk.tables.ai_chat.length, 50);
  assert.ok(!JSON.stringify(bk).includes(KEY)); const all = JSON.stringify(bk.tables.ai_chat); assert.ok(!all.includes('SECRET-0000ABCD')); assert.ok(!all.includes('9734012345'));
  const stored = JSON.stringify(DB.raw.prepare(`SELECT * FROM ai_chat`).all()); assert.ok(!stored.includes('SECRET-0000ABCD'));
  // restore an older file without ai_chat: allowed, chat left empty
  const old = JSON.parse(JSON.stringify(bk)); delete old.tables.ai_chat; await W.restoreBackup(env.DB, old); assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM ai_chat`).get().n, 0);
  await W.restoreBackup(env.DB, bk); assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM ai_chat`).get().n, 50);
  assert.equal(DB.raw.prepare(`SELECT v FROM settings WHERE k='ai_gemini_key'`).get().v, KEY, 'restore keeps the key, never from the file');
});

test('v21 AI Team master switch: OFF = no Gemini call anywhere (run, chat, voice, daily runs); ON by default; audited; in backup', async () => {
  const { env, DB, admin } = await seeded();
  const calls = []; W.setAiFetch(mock21(calls));
  try {
    await admin.post('/admin/api/ai/settings', { key: KEY, auto: true });
    assert.equal((await admin.get('/admin/api/ai/settings')).json.ai.team_on, true, 'ON by default');
    const r = await admin.post('/admin/api/ai/settings', { team_on: false }); assert.equal(r.status, 200); assert.equal(r.json.ai.team_on, false);
    assert.ok(DB.raw.prepare(`SELECT * FROM audit WHERE action='ai.settings'`).all().some((a) => /team_on/.test(JSON.stringify(a))));
    for (const a of ['ceo', 'report', 'pending', 'support', 'marketing']) assert.equal((await admin.post('/admin/api/ai/run', { agent: a })).status, 409);
    const c = await admin.post('/admin/api/ai/chat', { text: 'aaj koto income?' }); assert.equal(c.json.off, true);
    const v = await admin.post('/admin/api/ai/voice', { text: 'আপ টু ৫% ক্যাশব্যাক' }); assert.equal(v.json.ok, false); assert.equal(v.json.kind, 'off');
    const t = await admin.post('/admin/api/ai/test', {}); assert.equal(t.json.result, 'off');
    // the daily lazy run at app open does nothing while OFF
    for (let i = 0; i < 3; i++) await admin.get('/admin/api/me');
    await new Promise((res) => setTimeout(res, 50));
    assert.equal(calls.length, 0, 'no Gemini call while OFF');
    assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM ai_runs`).get().n, 0);
    const bk = await W.makeBackup(env.DB); assert.ok(bk.tables.settings.some((s) => s.k === 'ai_team_on' && s.v === '0'), 'switch is in the backup');
    assert.ok(!JSON.stringify(bk).includes(KEY));
    await admin.post('/admin/api/ai/settings', { team_on: true });
    assert.equal((await admin.post('/admin/api/ai/run', { agent: 'report', lang: 'en' })).json.gemini, 'ok'); assert.equal(calls.length, 1);
  } finally { W.setAiFetch(null); }
});

test('v21 AI voice: Gemini TTS (free tier) server-side with the key in a header; PCM becomes WAV; 429 tries the Lite model; no plan = "use Record my voice"', async () => {
  const { DB, admin } = await seeded();
  let calls = []; W.setAiFetch(mock21(calls));
  try {
    const nk = await admin.post('/admin/api/ai/voice', { text: 'আপ টু ৫% ক্যাশব্যাক' }); assert.equal(nk.json.kind, 'nokey');
    await admin.post('/admin/api/ai/settings', { key: KEY });
    const r = await admin.req('POST', '/admin/api/ai/voice', JSON.stringify({ text: 'আপ টু ৫% ক্যাশব্যাক', voice: 'Kore' }), { 'content-type': 'application/json', origin: 'https://bpay.sites.tab.bot' });
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /audio\/wav/);
    const buf = Buffer.from(r.raw || r.text, r.raw ? undefined : 'binary');
    assert.equal(calls.length, 1); assert.match(calls[0].url, /gemini-3\.8-flash-tts:generateContent$/); assert.equal(calls[0].key, KEY); assert.ok(!calls[0].url.includes(KEY));
    calls = []; W.setAiFetch(mock21(calls, { ttsStatus: { 'gemini-3.8-flash-tts': 429 } }));
    const r2 = await admin.req('POST', '/admin/api/ai/voice', JSON.stringify({ text: 'Upto 5% cashback' }), { 'content-type': 'application/json', origin: 'https://bpay.sites.tab.bot' });
    assert.equal(r2.status, 200); assert.match(r2.headers.get('content-type'), /audio\/wav/); assert.equal(calls.length, 2); assert.match(calls[1].url, /flash-lite-tts/);
    calls = []; W.setAiFetch(mock21(calls, { tts: 403 }));
    const r3 = await admin.post('/admin/api/ai/voice', { text: 'Upto 5% cashback' }); assert.equal(r3.json.ok, false); assert.equal(r3.json.kind, 'billing'); assert.match(r3.json.error, /AI voice needs a paid plan, use Record my voice/);
    calls = []; W.setAiFetch(mock21(calls, { tts: 429 }));
    const r4 = await admin.post('/admin/api/ai/voice', { text: 'Upto 5% cashback' }); assert.equal(r4.json.kind, 'quota');
    assert.ok(!JSON.stringify(DB.raw.prepare(`SELECT * FROM audit`).all()).includes(KEY));
    void buf;
  } finally { W.setAiFetch(null); }
});

test('v21 owner bottom bar: at most 5 big items (Home, Pending, Income, Support, More); Customers in More; staff/manager unchanged; AI card on Home', () => {
  const a = read('src/admin/admin.js'); const css = read('src/admin/admin.css');
  const nav = JSON.parse(/const NAV = (\[.*\]);/.exec(a)[1].replace(/'/g, '"')).map((x) => x[0]); assert.deepEqual(nav, ['home', 'pending', 'income', 'support', 'more']);
  const ns = JSON.parse(/const NAV_STAFF = (\[.*\]);/.exec(a)[1].replace(/'/g, '"')).map((x) => x[0]); assert.ok(ns.length <= 5); assert.deepEqual(ns, ['pending', 'customers', 'more']);
  const more = /const MORE = \[(.*)/.exec(a)[1]; assert.ok(more.indexOf("['customers'") > 0 && more.indexOf("['customers'") < more.indexOf("['requests'"), 'Customers near the top of More');
  assert.match(css, /\.bnav a svg,\.bnav\.n7 a svg\{width:26px;height:26px/); assert.match(css, /min-height:64px/); assert.match(css, /font-size:12\.5px/); assert.match(css, /\.bnav a\.on svg\{background/);
  assert.match(a, /\$\{aiHomeCard\(\)\}\s*<div class="stats">/, 'AI card on Home above the tiles'); assert.match(a, /id="aihsw" role="switch"/); assert.match(a, /href="#\/aichat" data-go="#\/aichat"/);
});

test('v21 speed: the AI section is its own file (owner only, loaded on demand); hashed script URLs are cached a year; 304 on a repeat; English-only bundles', async () => {
  const a = read('src/admin/admin.js'); assert.match(a, /const AI_JS = '\/admin\/ai\.js\?v=__AI_JS_HASH__'/); assert.ok(!/function mkDraw|function viewAiChat/.test(a), 'AI code not in admin.js');
  const ai = read('src/admin/ai.js'); assert.match(ai, /SpeechRecognition/); assert.match(ai, /speechSynthesis/); assert.match(ai, /'bn-IN'/); assert.match(ai, /createMediaStreamDestination/); assert.match(ai, /mp4a\.40\.2/);
  assert.match(ai, /getUserMedia\(\{ audio/); assert.match(ai, /Upto 5% cashback/); assert.match(ai, /Your cashback is set to/); assert.match(ai, /keyboard mic/);
  const { env } = await freshEnv(); const admin = await adminLogin(env);
  const page = await admin.get('/admin'); const m = /\/admin\/admin\.js\?v=([0-9a-f]{16})/.exec(page.text); assert.ok(m, 'admin page links the hashed admin.js');
  const js = await admin.get('/admin/admin.js?v=' + m[1]); assert.equal(js.status, 200); assert.match(js.headers.get('cache-control'), /max-age=31536000, immutable/);
  const aim = /\/admin\/ai\.js\?v=([0-9a-f]{16})/.exec(js.text); assert.ok(aim, 'admin.js knows the hashed ai.js');
  const aijs = await admin.get('/admin/ai.js?v=' + aim[1]); assert.equal(aijs.status, 200); assert.match(aijs.text, /viewAiChat/);
  assert.equal((await new Client(env, '10.21.9.1').get('/admin/ai.js')).status, 404, 'no session: 404');
  const anon = new Client(env, '10.21.9.2'); const home = await anon.get('/'); assert.equal(home.headers.get('cache-control'), 'no-store');
  const am = /\/app\.js\?v=([0-9a-f]{16})/.exec(home.text); assert.ok(am); const app = await anon.get('/app.js?v=' + am[1]); assert.match(app.headers.get('cache-control'), /public, max-age=31536000, immutable/);
  const again = await anon.get('/app.js', { 'if-none-match': app.headers.get('etag') }); assert.equal(again.status, 304, 'unchanged file: 304');
  assert.ok(!app.text.includes('ওয়ালেট') && !app.text.includes('वॉलेट'), 'no bn/hi tables in the customer bundle'); assert.ok(app.text.length < 120000, 'customer bundle ' + app.text.length);
  assert.ok(!js.text.includes('ওয়ালেট'), 'no bn/hi tables in the admin bundle');
  // first paint: config + me together on the customer app, /dashboard together with /me on the owner's phone
  assert.match(read('src/public/app.main.js'), /const cfgP = api\('\/api\/config'\); if \(!S\.me && !h\.startsWith\('\/login'\)\) \{ S\.meP = loadMe\(\)/);
  assert.match(a, /A\.preDash = api0\('\/dashboard'\)/);
  // the lazy 8 AM / 9 PM run never blocks: /me does not await it
  assert.match(read('src/worker.js'), /\n    aiLazyKick\(env, ctx, settings\); \/\/ v20/);
});

test('v21 AI language: Bangla by default for chat, agents and built-in text; settable to English or Hindi; the app UI stays English', async () => {
  const { DB, admin } = await seeded();
  assert.equal((await admin.get('/admin/api/ai/settings')).json.ai.ai_lang, 'bn');
  let r = await admin.post('/admin/api/ai/chat', { text: 'how many pending?' }); assert.match(r.json.chat.at(-1).text, /রিকোয়েস্ট বাকি/);
  const run = await admin.post('/admin/api/ai/run', { agent: 'report' }); assert.match(run.json.run.output.text, /দিনের শেষ/);
  assert.equal((await admin.post('/admin/api/ai/settings', { ai_lang: 'hi' })).status, 200);
  r = await admin.post('/admin/api/ai/chat', { text: 'how many pending?' }); assert.match(r.json.chat.at(-1).text, /रिक्वेस्ट बाकी/);
  assert.equal((await admin.post('/admin/api/ai/settings', { ai_lang: 'fr' })).status, 400);
  assert.ok(DB.raw.prepare(`SELECT * FROM audit WHERE action='ai.settings'`).all().some((x) => /ai_lang/.test(JSON.stringify(x))));
});
