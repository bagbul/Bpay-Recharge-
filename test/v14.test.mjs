// v14 tests: the "Fix alert settings" card shows on Pending only when something is wrong; the full card and the
// "Send test alert" button live in Admin > Settings > Alerts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const src = fs.readFileSync(path.join(root, 'src/admin/admin.js'), 'utf8');

test('v14 alertsNeedFix: hidden when everything is OK, shown for blocked/unasked permission, browser, or bell ON without push', () => {
  const fn = src.match(/function alertsNeedFix\(s\) \{[^\n]*\}/)[0];
  const need = (s) => vm.runInNewContext(fn + '; alertsNeedFix(s)', { s });
  const ok = { perm: 'granted', canFlow: true, sound: true, push: 'on' };
  assert.equal(need(ok), false, 'all fine -> nothing on Pending');
  assert.equal(need({ ...ok, sound: false, push: 'off' }), false, 'bell off is not an error');
  assert.equal(need({ ...ok, push: undefined }), false, 'still checking at open -> no flash');
  assert.equal(need({ ...ok, perm: 'denied' }), true);
  assert.equal(need({ ...ok, perm: 'default' }), true);
  assert.equal(need({ ...ok, perm: 'unsupported' }), true);
  assert.equal(need({ ...ok, canFlow: false }), true, 'browser / old app / home-screen icon');
  for (const p of ['error', 'unsupported', 'off']) assert.equal(need({ ...ok, push: p }), true, 'bell ON, push ' + p);
});

test('v14 Pending has no test button and a hidden card; Settings has the Alerts section with the full card and the test button', () => {
  const pend = src.match(/async function viewPending\(v\) \{[\s\S]*?\n\}/)[0];
  assert.ok(!pend.includes('id="ptest"'), 'no Send test alert on Pending');
  assert.match(pend, /<div class="card fixal" id="fixal" hidden><\/div>/);
  assert.match(pend, /id="pushok"/, 'the green alerts line stays');
  const set = src.match(/async function viewSettings\(v\) \{[\s\S]*?\n\}/)[0];
  assert.match(set, /<b>Alerts\b/);
  assert.match(set, /id="fixal" data-always="1"/);
  assert.match(set, /id="ptest"[^`]*Send test alert/);
  assert.match(set, /testPush\(pt\)/);
  assert.match(src, /c\.dataset\.always === '1' \|\| alertsNeedFix\(/);
  assert.ok(fs.readFileSync(path.join(root, 'site/_worker.js'), 'utf8').includes('function alertsNeedFix(s)'), 'built bundle carries it');
});
