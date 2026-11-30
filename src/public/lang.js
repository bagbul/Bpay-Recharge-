// B Pay language engine (v15): English (default) / বাংলা / हिंदी for every screen.
// English is the source text in the code. BP_I18N.T maps each English text to [Bengali, Hindi]; BP_I18N.P holds patterns for
// texts with names in them. Texts with numbers are looked up with the numbers replaced by {0}, {1}… (numbers, ₹ amounts,
// UTRs and times are never translated). Every text node, placeholder, title and aria-label is swapped as it appears.
// The choice is kept per device (localStorage bp_lang) and, when logged in, per account on the server. First visit = English.
(function () {
'use strict';
const I = window.BP_I18N || (window.BP_I18N = { T: {}, P: [] });
const LANGS = ['en', 'bn', 'hi'];
const COL = { bn: 0, hi: 1 };
const LABEL = { en: 'English', bn: 'বাংলা', hi: 'हिंदी' };
const SHORT = { en: 'EN', bn: 'বাংলা', hi: 'हिंदी' };
const valid = (l) => LANGS.includes(l);
let LANG = 'en';
let picked = false; // true once the person chose a language on this page
// v21: the app is English only (Bagbul's choice). A saved bn/hi choice is ignored; the bn/hi tables are no longer shipped.
const listeners = [];
// numbers, ₹ amounts, dates, times, percentages and long digit runs (UTR, refs) stay exactly as they are
const MON = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const TIME = '\\d{1,2}:\\d{2}(?::\\d{2})?\\s?(?:am|pm|AM|PM)';
const NUM = new RegExp('(?<![A-Za-z\\d])(?:\\d{1,2} ' + MON + '(?:,? \\d{4})?(?:,? (?:· )?\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s?(?:am|pm|AM|PM))?)?|' + TIME + '|₹\\s?\\d[\\d,]*(?:\\.\\d+)?|\\d+(?:[.,:\\/-]\\d+)*)(?![A-Za-z\\d])', 'g');
function look(k) {
  const row = I.T[k]; if (row) return row[COL[LANG]];
  return undefined;
}
function fill(tpl, vals) { return tpl.replace(/\{(\d+)\}/g, (m, i) => (vals[+i] !== undefined ? vals[+i] : m)); }
function trExact(k) { if (LANG === 'en') return k; const v = look(k); return v === undefined ? k : v; }
function tr(s) {
  if (LANG === 'en' || !s) return s;
  const k = String(s).trim().replace(/\s+/g, ' ');
  if (!k || !/[A-Za-z]/.test(k)) return s;
  let v = look(k);
  if (v === undefined) {
    const vals = []; const kk = k.replace(NUM, (m) => { vals.push(m); return '{' + (vals.length - 1) + '}'; });
    if (vals.length) { const t = look(kk); if (t !== undefined) v = fill(t, vals); }
  }
  if (v === undefined) for (const p of I.P) {
    const m = p[0].exec(k); if (!m) continue;
    const out = p[1 + COL[LANG]];
    v = out.replace(/\$(\d)/g, (_, i) => { const g = m[+i] || ''; return trExact(g); });
    break;
  }
  // "A · B · C": each part on its own (service · time, number · DOB · joined …)
  if (v === undefined && k.includes(' · ')) {
    const parts = k.split(' · '); const tp = parts.map((p) => tr(p));
    if (tp.some((t, i) => t !== parts[i])) v = tp.join(' · ');
  }
  if (v === undefined) return s;
  const lead = String(s).match(/^\s*/)[0], trail = String(s).match(/\s*$/)[0];
  return lead + v + trail;
}
const SKIP = 'script,style,svg,textarea,[data-noi18n]';
const ATTRS = ['placeholder', 'aria-label', 'title'];
function trNode(root) {
  if (LANG === 'en' || !root) return;
  if (root.nodeType === 3) { const pe = root.parentElement; if (pe && !pe.closest(SKIP)) { const t = tr(root.nodeValue); if (t !== root.nodeValue) root.nodeValue = t; } return; }
  if (root.nodeType !== 1 || root.closest(SKIP)) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const list = []; while (tw.nextNode()) list.push(tw.currentNode);
  for (const n of list) { if (n.parentElement && n.parentElement.closest(SKIP)) continue; const t = tr(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }
  const els = [root, ...root.querySelectorAll('[placeholder],[aria-label],[title],input[type=button],input[type=submit]')];
  for (const el of els) {
    if (el.closest('[data-noi18n]')) continue;
    for (const a of ATTRS) if (el.hasAttribute && el.hasAttribute(a)) { const v = el.getAttribute(a), t = tr(v); if (t !== v) el.setAttribute(a, t); }
    if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) { const t = tr(el.value); if (t !== el.value) el.value = t; }
  }
}
function setDocLang() { try { document.documentElement.lang = LANG; document.documentElement.classList.toggle('lang-ind', LANG !== 'en'); } catch (_) {} }
function start() {
  setDocLang();
  const sw = document.getElementById('langsw'); if (sw) sw.textContent = '🌐 ' + SHORT[LANG]; // static pages (staff sign-in)
  trNode(document.body);
  new MutationObserver((muts) => {
    if (LANG === 'en') return;
    for (const m of muts) {
      if (m.type === 'characterData') trNode(m.target);
      else if (m.type === 'attributes') { if (ATTRS.includes(m.attributeName)) { const el = m.target; if (el.closest && el.closest('[data-noi18n]')) continue; const v = el.getAttribute(m.attributeName); if (v) { const t = tr(v); if (t !== v) el.setAttribute(m.attributeName, t); } } }
      else m.addedNodes.forEach(trNode);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
// native dialogs carry translated text too
const oc = window.confirm.bind(window), oa = window.alert.bind(window), op = window.prompt.bind(window);
window.confirm = (m) => oc(tr(m)); window.alert = (m) => oa(tr(m)); window.prompt = (m, d) => op(tr(m), d);
// the switcher: a small "🌐 EN" button that opens English / বাংলা / हिंदी
function switcher() { return ''; } // v21: no language switcher (English only)
function switcher0(extraClass) {
  return `<span class="bplang ${extraClass || ''}" data-noi18n><button type="button" class="langbtn" data-langopen aria-haspopup="true" aria-label="Language / ভাষা / भाषा">🌐 ${SHORT[LANG]}</button></span>`;
}
// v16: the menu must open on a real Android phone (TWA), not only in a desktop test. So:
// - the open/choose handlers run in the CAPTURE phase on window (nothing on the page can stopPropagation them),
// - a finger tap acts on pointerup/touchend as well as on click (some phones lose the click after a touch), and the
//   click that follows the same tap is ignored, so one tap never opens and closes the menu in the same moment,
// - the menu carries its own inline position/z-index/colours, so it shows even if a stale stylesheet is on the phone,
// - it is placed inside the screen (under the button, or above it when there is no room) and
//   lives on <html>, outside any header with transform/filter.
let menuAt = 0; // when the menu was last opened (ms)
let lastTouchAct = 0, lastTouchX = -99, lastTouchY = -99; // when/where a finger tap last opened/chose something
function closeMenu() { const m = document.getElementById('bplangmenu'); if (m) m.remove(); }
function menuOpen() { return !!document.getElementById('bplangmenu'); }
const MENU_CSS = 'position:fixed;z-index:2147483600;background:#fff;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 10px 30px rgba(15,23,42,.25);padding:6px;display:flex;flex-direction:column;min-width:150px;visibility:visible;opacity:1;pointer-events:auto;transform:none;margin:0;box-sizing:border-box;touch-action:manipulation;';
const ITEM_CSS = 'display:block;width:100%;border:0;text-align:left;padding:11px 12px;font-size:15px;font-weight:600;line-height:1.2;font-family:inherit;border-radius:8px;cursor:pointer;min-height:44px;touch-action:manipulation;-webkit-tap-highlight-color:rgba(79,70,229,.15);';
function openMenu(btn) {
  closeMenu();
  const m = document.createElement('div'); m.id = 'bplangmenu'; m.setAttribute('data-noi18n', ''); m.setAttribute('role', 'menu');
  m.style.cssText = MENU_CSS + 'top:0;left:0;';
  m.innerHTML = LANGS.map((l) => `<button type="button" role="menuitemradio" aria-checked="${l === LANG}" data-setlang="${l}" lang="${l}">${l === LANG ? '✓ ' : ''}${LABEL[l]}</button>`).join('');
  m.querySelectorAll('button').forEach((b) => { b.style.cssText = ITEM_CSS + (b.getAttribute('aria-checked') === 'true' ? 'background:#eef0ff;color:#4338ca;' : 'background:transparent;color:#0f172a;'); });
  (document.body || document.documentElement).appendChild(m);
  const vw = window.innerWidth || document.documentElement.clientWidth || 360, vh = window.innerHeight || document.documentElement.clientHeight || 640;
  let r = btn && btn.getBoundingClientRect ? btn.getBoundingClientRect() : null;
  if (!r || (!r.width && !r.height)) r = { top: 8, bottom: 48, left: vw - 60, right: vw - 8 };
  const w = m.offsetWidth || 160, h = m.offsetHeight || 150;
  let top = Math.round(r.bottom + 6); if (top + h > vh - 8) top = Math.max(8, Math.round(r.top - h - 6));
  top = Math.max(8, Math.min(top, vh - h - 8));
  const left = Math.max(8, Math.min(vw - w - 8, Math.round(r.right - w)));
  m.style.top = top + 'px'; m.style.left = left + 'px';
  menuAt = Date.now();
}
function segment() { return ''; } // v21: English only
function segment0() { return `<div class="seg3" data-noi18n>${LANGS.map((l) => `<button type="button" data-setlang="${l}" lang="${l}" class="${l === LANG ? 'on' : ''}">${LABEL[l]}</button>`).join('')}</div>`; }
async function set(l) {
  if (l !== 'en') return; // v21: English only
  if (!valid(l)) return;
  const changed = l !== LANG; LANG = l; picked = true; try { localStorage.setItem('bp_lang', l); localStorage.setItem('bp_lang_at', String(Date.now())); } catch (_) {}
  setDocLang(); closeMenu();
  for (const f of listeners) { try { await f(l, changed); } catch (_) {} }
}
function elOf(e) { let t = e.target; if (t && t.nodeType === 3) t = t.parentElement; return t && t.closest ? t : null; }
// one place that acts on a tap/click. kind = 'touch' (pointerup/touchend of a finger) or 'click'
function act(e, kind) {
  const t = elOf(e); if (!t) return;
  const now = Date.now();
  // the browser's own click for a tap we already handled on lift: swallow it (it may land on what was under the menu)
  if (kind === 'click' && now - lastTouchAct < 700 && Math.abs((e.clientX || 0) - lastTouchX) < 40 && Math.abs((e.clientY || 0) - lastTouchY) < 40) { e.preventDefault(); e.stopPropagation(); return; }
  const o = t.closest('[data-langopen]');
  if (o) {
    if (kind === 'touch') { lastTouchAct = now; lastTouchX = e.clientX || 0; lastTouchY = e.clientY || 0; }
    e.preventDefault(); e.stopPropagation();
    if (menuAt && now - menuAt < 400) return; // a second event of the same tap
    if (menuOpen()) closeMenu(); else openMenu(o);
    return;
  }
  const s = t.closest('[data-setlang]');
  if (s) {
    if (kind === 'touch') { if (s.closest('#bplangmenu') && now - menuAt < 350) return; lastTouchAct = now; lastTouchX = e.clientX || 0; lastTouchY = e.clientY || 0; }
    e.preventDefault(); e.stopPropagation();
    set(s.getAttribute('data-setlang'));
    return;
  }
  if (kind === 'click' && menuOpen() && !t.closest('#bplangmenu') && now - menuAt > 400) closeMenu();
}
// listeners live on window (capture phase); document only where window has none
const on = (type, fn, opt) => { const tg = (typeof window.addEventListener === 'function') ? window : document; tg.addEventListener(type, fn, opt); };
// a finger tap: act on lift unless the finger moved (a scroll)
let down = null;
function startTap(x, y, target) { down = { x, y, target, at: Date.now() }; }
function endTap(e, x, y) {
  const d = down; down = null; if (!d) return;
  if (Math.abs(x - d.x) > 12 || Math.abs(y - d.y) > 12 || Date.now() - d.at > 1500) return;
  const t = elOf(e); const k = t && (t.closest('[data-langopen]') || t.closest('[data-setlang]'));
  if (!k || !(d.target && d.target.closest && (d.target.closest('[data-langopen]') === k || d.target.closest('[data-setlang]') === k))) return;
  act(e, 'touch');
}
if (window.PointerEvent) {
  on('pointerdown', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') startTap(e.clientX, e.clientY, elOf(e)); }, true);
  on('pointerup', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') endTap(e, e.clientX, e.clientY); }, true);
  on('pointercancel', () => { down = null; }, true);
} else {
  on('touchstart', (e) => { const p = e.changedTouches && e.changedTouches[0]; if (p) startTap(p.clientX, p.clientY, elOf(e)); }, { capture: true, passive: true });
  on('touchend', (e) => { const p = e.changedTouches && e.changedTouches[0]; if (p) endTap(e, p.clientX, p.clientY); }, true);
}
on('click', (e) => act(e, 'click'), true);
on('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
window.BPL = { LANGS, LABEL, get lang() { return LANG; }, get picked() { if (picked) return true; try { return Date.now() - Number(localStorage.getItem('bp_lang_at') || 0) < 15 * 60e3; } catch (_) { return false; } }, valid, tr, trNode, set, switcher, segment, onChange: (f) => listeners.push(f),
  // adopt the language saved on the account (server) without calling listeners that save it back
  adopt(l) { if (l === 'en' && l !== LANG) { LANG = l; try { localStorage.setItem('bp_lang', l); } catch (_) {} setDocLang(); return true; } return false; } };
})();
