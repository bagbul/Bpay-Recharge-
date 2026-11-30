// v16 tests: the language menu works on a real Android phone (TWA). The switcher listens on window in the capture phase
// (so no page code can stop it), acts on a finger lift as well as on click, carries its own inline menu styles, and the
// service-worker cache name changed so the installed app drops any old cached files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function load() {
  const winL = [], docL = [], appended = [];
  const mkEl = (tag) => { const el = { tagName: tag.toUpperCase(), attrs: {}, style: {}, children: [], id: '', innerHTML: '',
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, querySelectorAll() { return []; }, remove() { const i = appended.indexOf(this); if (i >= 0) appended.splice(i, 1); },
    get offsetWidth() { return 150; }, get offsetHeight() { return 146; } }; return el; };
  const body = { appendChild(el) { appended.push(el); } };
  const document = { body: null, documentElement: { classList: { toggle() {} }, clientWidth: 360, clientHeight: 800 }, addEventListener(t, f, o) { docL.push([t, o]); },
    getElementById: (id) => appended.find((e) => e.id === id) || null, createElement: mkEl };
  const ctx = { console, navigator: { language: 'en' }, localStorage: { getItem: () => null, setItem() {} }, document, innerWidth: 360, innerHeight: 800, PointerEvent: function () {},
    addEventListener(t, f, o) { winL.push([t, f, o]); } };
  ctx.window = ctx; ctx.confirm = () => true; ctx.alert = () => {}; ctx.prompt = () => '';
  vm.createContext(ctx);
  for (const f of ['src/public/i18n.js', 'src/public/lang.js']) vm.runInContext(read(f), ctx);
  document.body = body;
  return { ctx, winL, docL, appended };
}
const cap = (o) => o === true || (o && o.capture === true);
const fakeTarget = (sel) => { const hit = { getAttribute: () => 'bn', getBoundingClientRect: () => ({ top: 12, bottom: 44, left: 232, right: 292, width: 60, height: 32 }), closest: () => null };
  return { nodeType: 1, closest: (s) => (s === sel ? hit : null) }; };

test('language switcher listens on window in the capture phase, for click and for a finger lift', () => {
  const { winL } = load();
  for (const t of ['click', 'pointerdown', 'pointerup']) assert.ok(winL.some(([tt, , o]) => tt === t && cap(o)), t + ' capture listener on window');
});

test('one finger tap opens the menu once (the click that follows the same tap does not close it), inside the screen, with inline styles', () => {
  const { winL, appended } = load();
  const h = (t) => winL.find(([tt]) => tt === t)[1];
  const tgt = fakeTarget('[data-langopen]');
  const ev = (extra) => ({ target: tgt, clientX: 262, clientY: 28, pointerType: 'touch', preventDefault() {}, stopPropagation() {}, ...extra });
  h('pointerdown')(ev()); h('pointerup')(ev());
  assert.equal(appended.length, 1, 'menu opened on finger lift');
  const m = appended[0];
  assert.equal(m.id, 'bplangmenu');
  assert.match(m.style.cssText, /position:fixed/); assert.match(m.style.cssText, /z-index:2147483600/);
  assert.ok(parseInt(m.style.top) >= 8 && parseInt(m.style.top) + 146 <= 800, 'top inside the screen: ' + m.style.top);
  assert.ok(parseInt(m.style.left) >= 8 && parseInt(m.style.left) + 150 <= 352, 'left inside the screen: ' + m.style.left);
  h('click')(ev({ pointerType: undefined }));
  assert.equal(appended.length, 1, 'the click of the same tap left the menu open');
});

test('a plain click (mouse or a phone that sends only click) opens the menu', () => {
  const { winL, appended } = load();
  const click = winL.find(([tt]) => tt === 'click')[1];
  click({ target: fakeTarget('[data-langopen]'), clientX: 5, clientY: 5, preventDefault() {}, stopPropagation() {} });
  assert.equal(appended.length, 1);
});

test('service worker cache name changed (v21: versioned app files, cache first) and the engine is in the build', () => {
  assert.match(read('src/public/sw.js'), /const CACHE = 'bpay-static-v21-__BUILD__'/);
  const w = read('site/_worker.js');
  assert.match(w, /bpay-static-v21-[0-9a-f]{12}/);
  assert.match(w, /\/app\.js\?v=[0-9a-f]{16}/, 'pages link the app with its content hash');
});
