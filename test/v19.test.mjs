// v19: "My Lapu commission" is a top-level screen (#/lapu) the owner reaches from More (first item), Settings (top) and Home;
// it uses the same card and the same owner-only API as Provider balance; every new label is in en/bn/hi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('v19 My Lapu commission: first More item, own screen, shortcuts on Settings + Home, owner only, same API', () => {
  const a = read('src/admin/admin.js');
  assert.match(a, /const MORE = \[\['lapu', 'coin', '💰 My Lapu commission',/);
  assert.match(a, /lapu: viewLapu,/); assert.match(a, /lapu: 'My Lapu commission',/);
  const ROLE_VIEWS = JSON.parse(/const ROLE_VIEWS = (\{.*\});/.exec(a)[1].replace(/'/g, '"').replace(/(\w+):/g, '"$1":'));
  for (const r of Object.values(ROLE_VIEWS)) assert.ok(!r.includes('lapu') && !r.includes('provider'), 'staff/manager never see it');
  const view = a.slice(a.indexOf('async function viewLapu'), a.indexOf('function lapuCard'));
  assert.match(view, /api\('\/provider'\)/); assert.match(view, /lapuCard\(d\)/); assert.match(view, /lapuWire\(v, d\)/);
  const set = a.slice(a.indexOf('async function viewSettings'), a.indexOf('async function viewSettings') + 900);
  assert.match(set, /isOwner\(\) \? `<a class="card tap lapulink" id="setlapu" href="#\/lapu" data-go="#\/lapu"/);
  const home = a.slice(a.indexOf('async function viewHome'), a.indexOf('// v17: the detail behind'));
  assert.match(home, /href="#\/lapu" data-go="#\/lapu"/);
  assert.match(a, /href="#\/provider" data-go="#\/provider"/); // Income → Provider balance tile uses the robust tap
  const card = a.slice(a.indexOf('function lapuCard'), a.indexOf('function lapuWire'));
  assert.match(card, /Lapu theke ami koto % commission pai/); assert.match(card, /id="lapusave"/);
  assert.equal((a.match(/\/provider\/commission/g) || []).length, 1, 'save still goes through the one existing API');
});

test('v19 new labels exist in en/bn/hi and the server route is unchanged (owner only)', () => {
  const i = read('src/admin/i18n-admin.js');
  for (const k of ['💰 My Lapu commission', 'My Lapu commission', '💰 My Lapu commission (what I get)', 'How much % you get from Lapu, per operator',
    'How much % commission do I get from Lapu? (Lapu theke ami koto % commission pai)', '← More']) {
    const m = new RegExp(JSON.stringify(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': \\["([^"]+)", "([^"]+)"\\]').exec(i);
    assert.ok(m, 'missing: ' + k); assert.ok(/[\u0980-\u09FF]/.test(m[1]), 'bn script: ' + k); assert.ok(/[\u0900-\u097F]/.test(m[2]), 'hi script: ' + k);
  }
  const w = read('src/worker.js');
  assert.match(w, /path === '\/provider\/commission' && m === 'POST'/);
});
