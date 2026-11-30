// v12: real Web Push (VAPID + RFC 8291 aes128gcm) for the owner and staff phones, even when the app is closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshEnv, Client, signup, adminLogin, nextUtr, mod } from './helpers.mjs';

const W = mod._internals;
const subtle = crypto.webcrypto.subtle;
const b64u = (b) => Buffer.from(b).toString('base64url');
const unb = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
let epN = 0;
// a phone's push subscription: P-256 key pair + 16-byte auth secret, like Chrome makes
async function phone(host = 'https://fcm.googleapis.com/fcm/send/') {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const auth = crypto.randomBytes(16);
  return { kp, pub, auth, sub: { endpoint: host + 'dev' + (++epN) + '-' + crypto.randomBytes(8).toString('hex'), keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}
// independent decryptor (node:crypto HKDF + AES-GCM, not the Worker's code path)
async function decrypt(ph, body) {
  body = new Uint8Array(body);
  const salt = body.slice(0, 16); const rs = Buffer.from(body.slice(16, 20)).readUInt32BE(0); const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen); const ct = body.slice(21 + idlen);
  assert.equal(rs, 4096); assert.equal(idlen, 65);
  const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = Buffer.from(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ph.kp.privateKey, 256));
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, ph.auth, Buffer.concat([Buffer.from('WebPush: info\0'), ph.pub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(Buffer.from(ct.slice(-16)));
  let pt = Buffer.concat([d.update(Buffer.from(ct.slice(0, -16))), d.final()]);
  let i = pt.length - 1; while (i >= 0 && pt[i] === 0) i--; assert.equal(pt[i], 2, 'last-record padding delimiter'); pt = pt.slice(0, i);
  return pt.toString('utf8');
}
function mockPush(status = () => 201) {
  const calls = [];
  W.setPushFetch(async (url, init) => { calls.push({ url, init }); return new Response(null, { status: status(url) }); });
  return calls;
}
async function setup() {
  const { env, DB } = await freshEnv(); env.__pushJobs = [];
  const admin = await adminLogin(env);
  return { env, DB, admin, flush: async () => { while (env.__pushJobs.length) await env.__pushJobs.shift(); } };
}
const submit = (c, extra = {}) => c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876541234', amount: '299', utr: nextUtr(), ...extra });
const audits = (DB, a) => DB.raw.prepare(`SELECT * FROM audit WHERE action=?`).all(a);

test('v12 subscribe needs an admin session: logged out and customers get 404, admin gets 200 and an audit row', async () => {
  const { env, DB, admin } = await setup();
  const ph = await phone();
  assert.equal((await new Client(env, '10.12.0.1').post('/admin/api/push/subscribe', ph.sub)).status, 404);
  const cust = await signup(env, '9000012001', 'Cust');
  assert.equal((await cust.post('/admin/api/push/subscribe', ph.sub)).status, 404);
  assert.equal((await cust.get('/admin/api/push/key')).status, 404);
  assert.equal((await cust.post('/api/push/subscribe', ph.sub)).status, 404);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 0);
  const k = await admin.get('/admin/api/push/key');
  assert.equal(k.status, 200); assert.match(k.json.public_key, /^[A-Za-z0-9_-]{87}$/); assert.equal(unb(k.json.public_key)[0], 4);
  assert.equal(k.json.subscribed_here, false); assert.ok(!('priv' in k.json) && !/"d"/.test(k.text));
  const r = await admin.post('/admin/api/push/subscribe', ph.sub); assert.equal(r.status, 200, r.text);
  const row = DB.raw.prepare('SELECT * FROM push_subs').get();
  assert.equal(row.endpoint, ph.sub.endpoint); assert.equal(row.p256dh, ph.sub.keys.p256dh); assert.equal(row.auth, ph.sub.keys.auth);
  assert.equal(row.user_key, 'owner'); assert.ok(row.created_at); assert.equal(row.last_ok_at, null);
  assert.equal(audits(DB, 'push.subscribe').length, 1);
  assert.equal((await admin.get('/admin/api/push/key')).json.subscribed_here, true);
  // upsert, no duplicates; a non-push-service URL is refused (no requests to arbitrary hosts)
  assert.equal((await admin.post('/admin/api/push/subscribe', ph.sub)).status, 200);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 1);
  assert.equal((await admin.post('/admin/api/push/subscribe', { ...ph.sub, endpoint: 'https://evil.example.com/x' })).status, 400);
  assert.equal((await admin.post('/admin/api/push/subscribe', { ...ph.sub, endpoint: 'http://fcm.googleapis.com/fcm/send/x' })).status, 400);
  // the private key is never in any admin answer, backup or Excel export
  for (const p of ['/admin/api/settings', '/admin/api/backup/full', '/admin/api/me']) { const x = await admin.get(p); assert.ok(!x.text.includes('push_keys') && !x.text.includes(DB.raw.prepare(`SELECT priv FROM push_keys`).get().priv.slice(10, 40)), p); }
  // bell OFF: unsubscribe removes it (audited)
  const u = await admin.post('/admin/api/push/unsubscribe', { endpoint: ph.sub.endpoint }); assert.equal(u.status, 200); assert.equal(u.json.removed, 1);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 0); assert.equal(audits(DB, 'push.unsubscribe').length, 1);
});

test('v12 a new request (and an add-money UTR) pushes an encrypted alert to the stored subscriptions; payload decrypts with the phone keys', async () => {
  const { env, DB, admin, flush } = await setup();
  const calls = mockPush();
  const p1 = await phone(), p2 = await phone('https://updates.push.services.mozilla.com/wpush/v2/');
  await admin.post('/admin/api/push/subscribe', p1.sub);
  const admin2 = await adminLogin(env, undefined, '10.9.9.10'); await admin2.post('/admin/api/push/subscribe', p2.sub);
  const cust = await signup(env, '9000012002', 'Rina');
  const r = await submit(cust); assert.equal(r.status, 200, r.text);
  await flush();
  assert.equal(calls.length, 2);
  const vk = DB.raw.prepare(`SELECT pub FROM push_keys`).get().pub;
  for (const c of calls) {
    const ph = c.url === p1.sub.endpoint ? p1 : p2;
    const h = c.init.headers;
    assert.equal(h.ttl, '3600'); assert.equal(h.urgency, 'high'); assert.equal(h['content-encoding'], 'aes128gcm');
    assert.match(h.authorization, new RegExp(`^vapid t=[^,]+, k=${vk}$`));
    const msg = JSON.parse(await decrypt(ph, c.init.body));
    assert.equal(msg.title, 'B Pay: New request');
    assert.equal(msg.body, '₹299 Jio · xxxxxx1234'); // number masked to the last 4 digits, no name, no UTR
    assert.equal(msg.tag, 'req-' + r.json.request.ref); assert.equal(msg.url, '/admin#/pending'); // v18: the app opens on Home, so a new-request alert links straight to Pending
    assert.ok(!JSON.stringify(msg).includes('Rina') && !JSON.stringify(msg).includes('987654'));
  }
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_subs WHERE last_ok_at IS NOT NULL').get().n, 2);
  // add money (UTR) -> owner phones get an alert too
  await admin.post('/admin/api/settings', { add_money_enabled: '1' });
  calls.length = 0;
  const t = await cust.post('/api/wallet/topup', { amount: '500', utr: nextUtr() });
  assert.equal(t.status, 200, t.text); { await flush(); assert.equal(calls.length, 2); assert.equal(JSON.parse(await decrypt(p1, calls[0].url === p1.sub.endpoint ? calls[0].init.body : calls[1].init.body)).title, 'B Pay: New add-money UTR'); }
  W.setPushFetch(null);
});

test('v12 the request never waits for or fails because of push (push service down / throwing)', async () => {
  const { env, admin, flush } = await setup();
  W.setPushFetch(async () => { throw new Error('network down'); });
  await admin.post('/admin/api/push/subscribe', (await phone()).sub);
  const cust = await signup(env, '9000012003', 'Mita');
  const r = await submit(cust); assert.equal(r.status, 200, r.text);
  await flush(); W.setPushFetch(null);
});

test('v12 a 410 / 404 from the push service deletes that subscription; others stay', async () => {
  const { env, DB, admin, flush } = await setup();
  const gone = await phone(), alive = await phone(), nf = await phone();
  mockPush((u) => u === gone.sub.endpoint ? 410 : u === nf.sub.endpoint ? 404 : 201);
  const a2 = await adminLogin(env, undefined, '10.9.9.11'), a3 = await adminLogin(env, undefined, '10.9.9.12');
  await admin.post('/admin/api/push/subscribe', gone.sub); await a2.post('/admin/api/push/subscribe', alive.sub); await a3.post('/admin/api/push/subscribe', nf.sub);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 3);
  const r = await submit(await signup(env, '9000012004')); assert.equal(r.status, 200); await flush();
  assert.deepEqual(DB.raw.prepare('SELECT endpoint FROM push_subs').all().map((x) => x.endpoint), [alive.sub.endpoint]);
  W.setPushFetch(null);
});

test('v12 VAPID JWT: ES256, aud = push service origin, exp within 24 h, sub set; signature verifies with the public key', async () => {
  const { DB, admin } = await setup();
  await admin.get('/admin/api/push/key');
  const vk = await W.vapidKeys(DB);
  const now = Date.now();
  const jwt = await W.vapidJwt(vk, 'https://fcm.googleapis.com/fcm/send/abc123', 'https://bpay.sites.tab.bot', now);
  const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const c = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(c.aud, 'https://fcm.googleapis.com'); assert.equal(c.sub, 'https://bpay.sites.tab.bot');
  assert.ok(c.exp > now / 1000 + 3600 && c.exp <= now / 1000 + 24 * 3600);
  const pub = await subtle.importKey('raw', unb(vk.pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.equal(unb(s).length, 64);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb(s), new TextEncoder().encode(h + '.' + p)));
  // the key pair is made once and kept
  const again = await W.vapidKeys(DB); assert.equal(again.pub, vk.pub); assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_keys').get().n, 1);
});

test('v12 encryption round-trips with an independent decryptor, and matches the RFC 8291 Appendix A example', async () => {
  const ph = await phone();
  const body = await W.encryptPush(ph.sub.keys.p256dh, ph.sub.keys.auth, 'hello ₹299');
  assert.equal(await decrypt(ph, body), 'hello ₹299');
  // RFC 8291 Appendix A
  const asPub = unb('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const asPriv = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', x: b64u(asPub.slice(1, 33)), y: b64u(asPub.slice(33)) }, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPubKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const out = await W.encryptPush('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    'When I grow up, I want to be a watermelon', { asKeys: { privateKey: asPriv, publicKey: asPubKey }, salt: unb('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('v12 logout / log out all devices / staff off+removed delete push subscriptions; test alert is owner-only, audited, reaches only owner phones', async () => {
  const { env, DB, admin } = await setup();
  const calls = mockPush();
  const pA = await phone(), pB = await phone();
  await admin.post('/admin/api/push/subscribe', pA.sub);
  const other = await adminLogin(env, undefined, '10.9.9.13'); await other.post('/admin/api/push/subscribe', pB.sub);
  // a staff phone (row inserted as the subscribe route would for a staff session)
  const ts = new Date().toISOString();
  DB.raw.prepare(`INSERT INTO staff (email,name,role,active,created_at,updated_at) VALUES ('s1@gmail.com','S','staff',1,?,?)`).run(ts, ts);
  const sid = DB.raw.prepare(`SELECT id FROM staff WHERE email='s1@gmail.com'`).get().id;
  const sh = DB.raw.prepare(`SELECT id_hash FROM sess WHERE kind='admin' LIMIT 1`).get().id_hash;
  DB.raw.prepare(`INSERT INTO push_subs (endpoint,p256dh,auth,user_key,role,sess_hash,created_at) VALUES ('https://fcm.googleapis.com/fcm/send/staff1',?,?,?,'staff',?,?)`).run(pA.sub.keys.p256dh, pA.sub.keys.auth, 'staff:' + sid, sh, ts);
  // test alert: owner phones only (2), not the staff phone
  const t = await admin.post('/admin/api/push/test', {}); assert.equal(t.status, 200, t.text);
  assert.equal(t.json.devices, 2); assert.equal(t.json.sent, 2); assert.equal(calls.length, 2); assert.ok(!calls.some((c) => c.url.endsWith('staff1')));
  assert.equal(audits(DB, 'push.test').length, 1);
  // staff disabled -> their push rows are gone
  assert.equal((await admin.post(`/admin/api/staff/${sid}`, { active: false })).status, 200);
  assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM push_subs WHERE user_key=?`).get('staff:' + sid).n, 0);
  // log out all devices -> other sessions' phones removed, this phone kept
  assert.equal((await admin.post('/admin/api/sessions/logout-all', {})).status, 200);
  assert.deepEqual(DB.raw.prepare('SELECT endpoint FROM push_subs').all().map((x) => x.endpoint), [pA.sub.endpoint]);
  // logout -> this phone removed
  assert.equal((await admin.post('/admin/api/logout', {})).status, 200);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 0);
  W.setPushFetch(null);
});
