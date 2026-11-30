// v18: admin nav order is Home, Pending, ... ; the owner opens on Home; staff (no Home) still open on Pending;
// a new-request alert (server push and in-page notification) links to Pending, and an already-open app is sent there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('v18 admin nav: Home first, Pending second, the rest in the old order', () => {
  const a = read('src/admin/admin.js');
  const m = /const NAV = (\[.*\]);/.exec(a); assert.ok(m);
  const nav = JSON.parse(m[1].replace(/'/g, '"')).map((x) => x[0]);
  assert.deepEqual(nav, ['home', 'pending', 'income', 'support', 'more']); // v21: at most 5 big items; AI is a card on Home, Customers is in More
  assert.deepEqual(JSON.parse(/const ROLE_VIEWS = (\{.*\});/.exec(a)[1].replace(/'/g, '"').replace(/(\w+):/g, '"$1":')).staff, ['pending', 'requests', 'more']);
});

test('v18 default screen: Home when the role can see it, else Pending; deep links unchanged', () => {
  const a = read('src/admin/admin.js');
  assert.match(a, /const defaultView = \(\) => canView\('home'\) \? 'home' : 'pending';/);
  assert.match(a, /\(location\.hash\.replace\(\/\^#\\\/\?\/, ''\) \|\| defaultView\(\)\)/);
  assert.match(a, /A\.view = VIEWS\[k\] && canView\(k\) \? k : defaultView\(\);/);
  // the pure rule, evaluated for each role
  const canViewFor = (role) => (k) => role === 'owner' || ({ staff: ['pending', 'requests', 'more'], manager: ['pending', 'requests', 'customers', 'plans', 'more'] }[role] || []).includes(k);
  const dv = (role) => canViewFor(role)('home') ? 'home' : 'pending';
  assert.equal(dv('owner'), 'home'); assert.equal(dv('staff'), 'pending'); assert.equal(dv('manager'), 'pending');
});

test('v18 alert taps still land on Pending', () => {
  assert.match(read('src/worker.js'), /tag: 'req-' \+ ref, url: '\/admin#\/pending' \}/);
  assert.match(read('src/admin/admin.js'), /url: isRequest \? '\/admin#\/pending' : '\/admin'/);
  const sw = read('src/public/sw.js');
  assert.match(sw, /postMessage\(\{ type: 'bp-nav', hash: url\.slice\(h\) \}\)/);
  assert.match(read('src/admin/admin.js'), /d\.type === 'bp-nav'/);
});
