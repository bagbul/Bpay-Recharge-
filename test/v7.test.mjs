// v7: public Android app download at /download/B-Pay.apk (static file through ASSETS, no login, no database).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { freshEnv, worker } from './helpers.mjs';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const apk = fs.readFileSync(path.join(root, 'site/apk/B-Pay-v1.1.apk'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ASSETS = { async fetch(rq) { const p = new URL(rq.url).pathname; if (p !== '/apk/B-Pay-v1.1.apk') return new Response('nf', { status: 404 });
  return new Response(rq.method === 'HEAD' ? null : apk, { headers: { 'content-length': String(apk.length) } }); } };

test('APK download: 200, Android type, attachment name, byte-identical to src, no login', async () => {
  assert.equal(sha(apk), sha(fs.readFileSync(path.join(root, 'src/download/B-Pay.apk'))));
  const { env } = await freshEnv();
  const r = await worker.fetch(new Request('https://x.test/download/B-Pay.apk'), { ...env, ASSETS }, { waitUntil() {} });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.equal(r.headers.get('content-disposition'), 'attachment; filename="B-Pay.apk"');
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(sha(Buffer.from(await r.arrayBuffer())), sha(apk));
  const h = await worker.fetch(new Request('https://x.test/download/B-Pay.apk', { method: 'HEAD' }), { ...env, ASSETS }, { waitUntil() {} });
  assert.equal(h.status, 200);
});

test('APK download: POST and other paths are not served; no ASSETS binding gives 404', async () => {
  const { env } = await freshEnv();
  const p = await worker.fetch(new Request('https://x.test/download/B-Pay.apk', { method: 'POST', body: '{}' }), { ...env, ASSETS }, { waitUntil() {} });
  assert.notEqual(p.status, 200);
  const o = await worker.fetch(new Request('https://x.test/download/other.apk'), { ...env, ASSETS }, { waitUntil() {} });
  assert.equal(o.status, 404);
  const n = await worker.fetch(new Request('https://x.test/download/B-Pay.apk'), env, { waitUntil() {} });
  assert.equal(n.status, 404);
});
