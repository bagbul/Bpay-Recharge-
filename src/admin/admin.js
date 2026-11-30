// Bagbul Pay admin panel. This file is only ever served to a valid admin session; every action is re-checked on the server.
(() => {
'use strict';
const $shell = document.getElementById('shell'), $sheet = document.getElementById('sheet');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (p) => (Number(p) < 0 ? '−' : '') + '₹' + (Math.abs(Number(p || 0)) / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const rv = (p) => (Number(p || 0) / 100).toFixed(2).replace(/\.00$/, '');
// the bell choice survives closing the app (it was saved but never read back before)
function soundPref() { try { return localStorage.getItem('bp_sound') === '1'; } catch (_) { return false; } }
const A = { me: null, view: 'pending', catalog: null, queueMax: 0, sound: soundPref(), pollT: null, lastQueueIds: new Set(), first: true };
const ICON = {
  inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/>', home: '<path d="M3 11 12 3.5 21 11"/><path d="M5.5 9.5V20h13V9.5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>', bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  belloff: '<path d="M6 16V11a6 6 0 0 1 9-5.2M18 11v5l1.5 2H8"/><path d="M3 3l18 18"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.4"/>', layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>', gift: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8S10.5 3.5 8 4.5 9 8 12 8zm0 0s1.5-4.5 4-3.5S15 8 12 8z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 6.2l2.1 2.1M17.7 15.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 17.8l2.1-2.1M17.7 8.3l2.1-2.1"/>',
  shield: '<path d="M12 2.5 4.5 5.5v6c0 5 3.5 8.5 7.5 10 4-1.5 7.5-5 7.5-10v-6z"/><path d="m9 12 2 2 4-4"/>', log: '<path d="M6 2.5h9l4 4v15H6z"/><path d="M9 11h7M9 15h7M9 7h3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/>', upload: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 19h16"/>', logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
  rupee: '<path d="M7 4h10M7 8.5h10M13 4c3 0 3 9-1.5 9H7l7 7"/>', up: '<path d="M7 17 17 7M9 7h8v8"/>', down: '<path d="M17 7 7 17M15 17H7V9"/>', coin: '<circle cx="12" cy="12" r="9"/><path d="M9 9.5h5a2 2 0 0 1 0 4H9.5M9 9.5V7.5M14 13.5l-4 3"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>', phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>', wallet: '<rect x="2.5" y="5.5" width="19" height="14" rx="3"/><path d="M16 12.5h2.5"/><path d="M2.5 9h19"/>',
  receipt: '<path d="M6 2.5h12v19l-3-2-3 2-3-2-3 2z"/><path d="M9 7.5h6M9 11h6M9 14.5h4"/>', dish: '<path d="M4 15a8 8 0 0 1 8-8"/><path d="M4 11a12 12 0 0 1 12-6"/><circle cx="17" cy="17" r="3"/><path d="M5 21l5-5"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1M15 13v1M9.5 17h5"/><circle cx="12" cy="3.5" r="1"/>',
  bolt: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>', wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.2" r="1.1"/>', flame: '<path d="M12 2.5s6 5 6 11a6 6 0 0 1-12 0c0-3 2-5 2-5s0 3 2 3c0-4 2-9 2-9z"/>',
  drop: '<path d="M12 2.5s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 9.5 12 2.5 12 2.5z"/>', car: '<path d="M4 16.5V12l2-5h12l2 5v4.5"/><path d="M3 16.5h18v2H3z"/>', star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/>', card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>', whatsapp: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.8z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1c-1-.4-1.6-1-2-2l1-1-1-2z"/>',
  print: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="9" rx="2"/><path d="M7 14h10v7H7z"/>', bank: '<path d="M3 9.5 12 4l9 5.5"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', refresh: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>',
};
const ic = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n] || ICON.star}</svg>`;
// ---- loading: the splash in the HTML hides as soon as real content is on screen (CSS hides it anyway after 8 s);
// a thin top bar shows when a screen change or data load takes longer than 300 ms (background polls stay quiet).
function hideSplash() { const s = document.getElementById('splash'); if (!s || s.classList.contains('hide')) return; s.classList.add('hide'); setTimeout(() => s.remove(), 300); }
setTimeout(hideSplash, 8000);
const BUSY = { n: 0, t: null };
function busy(on) {
  BUSY.n = Math.max(0, BUSY.n + (on ? 1 : -1)); const b = document.getElementById('busy'); if (!b) return;
  if (BUSY.n > 0) { if (!BUSY.t && !b.classList.contains('on')) BUSY.t = setTimeout(() => { BUSY.t = null; if (BUSY.n > 0) b.classList.add('on'); }, 300); }
  else { clearTimeout(BUSY.t); BUSY.t = null; b.classList.remove('on'); }
}
async function api(path, opts = {}) {
  if (opts.quiet) return api0(path, opts);
  busy(true); try { return await api0(path, opts); } finally { busy(false); }
}
async function api0(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin', cache: 'no-store' };
  if (opts.body !== undefined) { init.method = 'POST'; init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let res; try { res = await fetch('/admin/api' + path, init); } catch (_) { throw new Error('No internet. Will retry.'); }
  if (res.status === 404 && !res.headers.get('content-type')?.includes('json')) { location.replace('/staff-login'); throw new Error('Signed out'); }
  let data = {}; try { data = await res.json(); } catch (_) {}
  if (data.must_change) { location.replace('/admin'); throw new Error('Please set a new password'); }
  if (!res.ok || data.ok === false) throw new Error(data.error || 'Something went wrong');
  return data;
}
let toastT; function toast(m) { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
async function copy(text, label) { try { await navigator.clipboard.writeText(text); } catch (_) { const i = document.createElement('input'); i.value = text; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); } toast((label || 'Copied') + ' ✓'); }
const ago = (iso) => { if (!iso) return ''; const s = (Date.now() - Date.parse(iso)) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return Math.floor(s / 86400) + ' d ago'; };
const when = (iso) => iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
const chip = (st) => `<span class="chip st-${esc(st)}">${esc({ pending: 'Pending', success: 'Done', rejected: 'Rejected', approved: 'Approved', active: 'Active', blocked: 'Blocked' }[st] || st)}</span>`;
const istToday = () => new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
const svcIcon = (r) => ({ mobile: 'phone', postpaid: 'receipt', dth: 'dish', electricity: 'bolt', broadband: 'wifi', gas: 'flame', water: 'drop', fastag: 'car', giftcard: 'gift' }[r.category] || 'receipt');

function sheet(html, onMount) {
  $sheet.innerHTML = `<div class="bg"><div class="sh" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  const bg = $sheet.querySelector('.bg'); bg.onclick = (e) => { if (e.target === bg) closeSheet(); };
  $sheet.querySelectorAll('[data-close]').forEach((b) => b.onclick = closeSheet);
  if (onMount) onMount($sheet.querySelector('.sh'));
}
function closeSheet() { $sheet.innerHTML = ''; }

// ---------------------------------------------------------------- shell
// v18: Home first, Pending second (Bagbul's order); the owner opens on Home, staff/manager (no Home) still open on Pending
// v21: the owner's bar has at most 5 big items (Bagbul: 7 was too small). AI is a big card on Home; Customers is in More.
const NAV = [['home', 'home', 'Home'], ['pending', 'inbox', 'Pending'], ['income', 'chart', 'Income'], ['support', 'chat', 'Support'], ['more', 'more', 'More']];
// staff and managers keep their bar as it was (Pending, Customers for a manager, More)
const NAV_STAFF = [['pending', 'inbox', 'Pending'], ['customers', 'users', 'Customers'], ['more', 'more', 'More']];
const MORE = [['lapu', 'coin', '💰 My Lapu commission', 'How much % you get from Lapu, per operator'], ['promo', 'gift', '🎟️ Promo report', 'Promo hisab: uses, cost, profit per code'], ['ai', 'bot', '🤖 AI Team', 'CEO, reports, support replies, posts and videos'], ['customers', 'users', 'Customers', 'Search, wallets, block, notes'], ['deletes', 'users', '🗑️ Delete requests', 'Customers asking to delete their account'], ['requests', 'list', 'All requests', 'Search every request'], ['rates', 'tag', 'Services & rates', 'Commission and cashback per operator'], ['plans', 'layers', 'Plans', 'Plans customers can pick'],
  ['offers', 'gift', 'Offers', 'Promo codes, happy hours, offer cards'], ['settings', 'gear', 'Settings', 'UPI, QR, shop, wallet, amounts'], ['security', 'shield', 'Login & security', 'Google sign-in, password, switches'],
  ['audit', 'log', 'Audit log', 'Every admin action'], ['backup', 'download', 'Backup', 'Weekly backups, Excel, full backup, restore']];
// Staff roles: the server enforces every permission; the screens just hide what a role cannot open.
const ROLE_VIEWS = { staff: ['pending', 'requests', 'more'], manager: ['pending', 'requests', 'customers', 'plans', 'more'] };
const isOwner = () => !A.me || !A.me.role || A.me.role === 'owner';
const canView = (k) => isOwner() || (ROLE_VIEWS[A.me.role] || []).includes(k);
const defaultView = () => canView('home') ? 'home' : 'pending';
const navFor = () => (isOwner() ? NAV : NAV_STAFF).filter(([k]) => canView(k));
const moreFor = () => MORE.filter(([k]) => canView(k));
function shell() {
  const p = A.me ? A.me.pending + A.me.pending_topups : 0;
  const side0 = navFor().filter(([k]) => k !== 'more'); const side = [...side0, ...moreFor().filter(([k]) => !side0.some((x) => x[0] === k)).map(([k, i, t]) => [k, i, t])]; const tu = A.me ? A.me.tickets_unread || 0 : 0;
  $shell.innerHTML = `<div class="layout">
    <aside class="side"><div class="brand"><img class="logo" src="/logo.png" alt="" width="34" height="34"><b>${esc(A.me.app_name || 'B Pay')}</b></div>
      ${side.map(([k, i, t]) => `<a href="#/${k}" data-v="${k}">${ic(i)}${esc(t)}${k === 'pending' ? `<span class="badge" id="sbadge" ${p ? '' : 'hidden'}>${p}</span>` : ''}${k === 'support' ? `<span class="badge" id="stk" ${tu ? '' : 'hidden'}>${tu}</span>` : ''}</a>`).join('')}
      ${isOwner() ? '' : `<div class="small muted" style="margin-top:auto;padding:8px 12px">Signed in as ${esc(A.me.admin.email)} (${esc(A.me.role)})</div>`}<a href="#" id="lo2" style="${isOwner() ? 'margin-top:auto' : ''}">${ic('logout')}Log out</a></aside>
    <div><header class="hdr"><img class="logo" src="/logo.png" alt="" width="34" height="34"><h1 id="htitle">${esc(TITLES[defaultView()])}</h1>
      <span class="pc ${p ? 'pulse' : 'zero'}" id="pc" title="Pending">${ic('inbox').replace('<svg', '<svg width="15" height="15"')}<span id="pcn">${p}</span></span>
      ${BPL.switcher('hdrlang')}<button class="hbtn ${A.sound ? 'on' : ''}" id="snd" aria-label="Sound for new requests">${ic(A.sound ? 'bell' : 'belloff')}</button></header>
      <main class="content" id="view"></main></div></div>
    <nav class="bnav n${navFor().length}">${navFor().map(([k, i, t]) => `<a href="#/${k}" data-v="${k}">${ic(i)}<span>${t}</span>${k === 'pending' ? `<span class="badge" id="bbadge" ${p ? '' : 'hidden'}>${p}</span>` : ''}${k === 'support' ? `<span class="badge" id="btk" ${tu ? '' : 'hidden'}>${tu}</span>` : ''}</a>`).join('')}</nav>`;
  document.getElementById('snd').onclick = toggleSound;
  document.getElementById('lo2').onclick = (e) => { e.preventDefault(); logout(); };
}
function setPending(n) {
  for (const id of ['sbadge', 'bbadge']) { const b = document.getElementById(id); if (b) { b.textContent = n; b.hidden = !n; } }
  const pc = document.getElementById('pc'); if (pc) { document.getElementById('pcn').textContent = n; pc.className = 'pc ' + (n ? 'pulse' : 'zero'); }
  document.title = (n ? `(${n}) ` : '') + 'B Pay Admin';
}
function setTickets(n) {
  const prev = A.me ? A.me.tickets_unread || 0 : 0; if (A.me) A.me.tickets_unread = n;
  for (const id of ['stk', 'btk']) { const b = document.getElementById(id); if (b) { b.textContent = n; b.hidden = !n; } }
  if (!A.first && n > prev) { beep(); toast('New support message'); notify('New support message'); }
}
async function logout() { try { await api('/logout', { body: {} }); } catch (_) {} location.replace('/staff-login'); }

// sound + notifications for new requests. The choice is kept on this phone (localStorage 'bp_sound') and read back at
// every open, so ON stays ON after the app is closed. Browsers allow audio only after a tap, so when the choice is ON the
// first tap anywhere unlocks the sound again (no need to touch the bell).
let actx = null;
const NOTIF_DENIED_HINT = 'Allow notifications for B Pay in phone Settings';
const notifPerm = () => { try { return 'Notification' in window ? Notification.permission : 'unsupported'; } catch (_) { return 'unsupported'; } };
function unlockAudio() { if (!A.sound) return; try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state !== 'running') actx.resume(); } catch (_) {} }
async function askNotif() { try { if (notifPerm() === 'default') await Notification.requestPermission(); } catch (_) {} if (notifPerm() === 'denied') toast(NOTIF_DENIED_HINT); paintBell(); if (notifPerm() === 'granted') ensurePush(); }
function paintBell() {
  const b = document.getElementById('snd'); if (b) { b.className = 'hbtn ' + (A.sound ? 'on' : ''); b.innerHTML = ic(A.sound ? 'bell' : 'belloff'); }
  const h = document.getElementById('nhint'); if (h) h.hidden = !(A.sound && notifPerm() === 'denied');
  const so = document.getElementById('sndon'); if (so && A.sound) so.remove(); // the bell was turned on from the header
  const p = document.getElementById('pushok');
  if (p) {
    const st = A.sound && notifPerm() === 'granted' ? A.push : 'off';
    p.hidden = !['on', 'error', 'unsupported'].includes(st);
    p.className = 'small ' + (st === 'on' ? 'pushok' : 'warnbox');
    p.textContent = st === 'on' ? 'Alerts on this phone even when app is closed ✓' : st === 'unsupported' ? 'This browser cannot get alerts when the app is closed. Use Chrome or the B Pay app.' : st === 'error' ? `Alerts when closed could not start (${A.pushErr || 'error'}). Turn the bell OFF and ON again.` : '';
  }
  const t = document.getElementById('ptest'); if (t) t.hidden = !isOwner();
  const fp = document.getElementById('fixal'); if (fp && typeof paintFixCard === 'function') { const g = document.getElementById('fixguide'); const open = g && !g.hidden; paintFixCard(); if (open) { const g2 = document.getElementById('fixguide'); if (g2) { g2.innerHTML = fixGuideHtml(); g2.hidden = false; } } }
}
// ---- phone alerts when the app is closed (Web Push). Bell ON + permission granted -> this phone is subscribed on the server;
// checked silently at every open (re-subscribed if missing or changed). Bell OFF -> unsubscribed and removed from the server.
const pb64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const punb64u = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(t + '==='.slice((t.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function swReady() {
  if (!('serviceWorker' in navigator)) throw new Error('no service worker');
  if (!(await navigator.serviceWorker.getRegistration('/'))) await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return await Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('service worker not ready')), 15000))]);
}
let pushBusy = null;
function ensurePush() { if (!pushBusy) pushBusy = ensurePush1().finally(() => { pushBusy = null; }); return pushBusy; }
async function ensurePush1() {
  if (!A.sound || notifPerm() !== 'granted') { paintBell(); return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { A.push = 'unsupported'; paintBell(); return; }
  try {
    const reg = await swReady(); const k = await api('/push/key');
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options && sub.options.applicationServerKey && pb64u(sub.options.applicationServerKey) !== k.public_key) { try { await sub.unsubscribe(); } catch (_) {} sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: punb64u(k.public_key) });
    const j = sub.toJSON(); const sig = j.endpoint + '|' + (j.keys && j.keys.p256dh);
    let old = null; try { old = localStorage.getItem('bp_push_sig'); } catch (_) {}
    if (!k.subscribed_here || old !== sig) { await api('/push/subscribe', { body: { endpoint: j.endpoint, keys: j.keys } }); try { localStorage.setItem('bp_push_sig', sig); } catch (_) {} }
    A.push = 'on'; A.pushErr = '';
  } catch (e) { A.push = 'error'; A.pushErr = String(e && e.message || e).slice(0, 80); }
  paintBell();
}
async function disablePush() {
  let ep = '';
  try { const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration('/'); const sub = reg && reg.pushManager && await reg.pushManager.getSubscription(); if (sub) { ep = sub.endpoint; await sub.unsubscribe(); } } catch (_) {}
  try { await api('/push/unsubscribe', { body: { endpoint: ep } }); } catch (_) {}
  try { localStorage.removeItem('bp_push_sig'); } catch (_) {}
  A.push = 'off'; paintBell();
}
async function testPush(btn) {
  btn.disabled = true;
  try { const r = await api('/push/test', { body: {} }); toast(r.sent ? `Test alert sent to ${r.sent} phone${r.sent === 1 ? '' : 's'}` : r.devices ? 'Could not reach this phone. Turn the bell OFF and ON again.' : 'No phone has alerts on yet. Turn the bell OFF and ON.'); }
  catch (e) { toast(e.message); } finally { btn.disabled = false; }
}
if (A.sound) { const once = () => { unlockAudio(); if (notifPerm() === 'default') askNotif(); document.removeEventListener('pointerdown', once, true); document.removeEventListener('keydown', once, true); }; document.addEventListener('pointerdown', once, true); document.addEventListener('keydown', once, true); }
function toggleSound() {
  A.sound = !A.sound; try { localStorage.setItem('bp_sound', A.sound ? '1' : '0'); } catch (_) {}
  if (A.sound) { unlockAudio(); beep(); toast('Sound on for new requests 🔔'); askNotif(); } else { toast('Sound off'); disablePush(); }
  paintBell();
}
// a phone notification next to the sound, when the phone allows it (shown through the app's service worker when there is one)
async function notify(text, isRequest) {
  if (!A.sound || notifPerm() !== 'granted') return;
  if (isRequest && A.push === 'on') return; // the server's push alert already shows it (no double notification)
  try { const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration('/'); if (reg && reg.showNotification) return void reg.showNotification('B Pay', { body: text, icon: '/icon-192.png', tag: 'bpay-admin', renotify: true, data: { url: isRequest ? '/admin#/pending' : '/admin' } }); } catch (_) {}
  try { new Notification('B Pay', { body: text, icon: '/icon-192.png', tag: 'bpay-admin' }); } catch (_) {}
}
function beep() {
  if (!A.sound || !actx) return;
  const t = actx.currentTime;
  [[880, 0], [1320, 0.16], [1760, 0.32]].forEach(([f, d]) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.35, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.28); o.connect(g); g.connect(actx.destination); o.start(t + d); o.stop(t + d + 0.3); });
  if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
}

// ---- "Fix alert settings" card (Pending). Inside the B Pay app v1.1+ one button opens the app's own native flow
// (notification permission -> battery "don't optimise" -> alert sound), through the bpay://settings intent link.
// In a browser or the old Chrome home-screen icon it shows a short guide and the app download instead.
const APP_PKG = 'com.bagbulshops.bpay', APK_URL = '/download/B-Pay.apk';
try { const av = new URLSearchParams(location.search).get('bpay_app'); if (av && /^\d{1,3}$/.test(av)) { sessionStorage.setItem('bp_inapp', '1'); sessionStorage.setItem('bp_appv', av); } } catch (_) {}
try { if (document.referrer.indexOf('android-app://' + APP_PKG) === 0) sessionStorage.setItem('bp_inapp', '1'); } catch (_) {}
function appInfo() {
  let inApp = false, v = 0;
  try { inApp = sessionStorage.getItem('bp_inapp') === '1'; v = Number(sessionStorage.getItem('bp_appv') || 0); } catch (_) {}
  if (!inApp && document.referrer.indexOf('android-app://' + APP_PKG) === 0) inApp = true;
  let standalone = false; try { standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (_) {}
  const android = /Android/i.test(navigator.userAgent || '');
  return { inApp, v, standalone, android, canFlow: inApp && v >= 2 };
}
// Pending shows the card ONLY when something is wrong; Admin > Settings > Alerts always shows it (data-always).
// Wrong = notifications not allowed, OR not running in the B Pay app (v1.1+), OR bell ON but this phone has no working push subscription.
// push undefined = still being checked at open (no flash of the card).
function alertsNeedFix(s) { return s.perm !== 'granted' || !s.canFlow || (!!s.sound && s.push !== undefined && s.push !== 'on'); }
function fixCardHtml() {
  const ai = appInfo(), perm = notifPerm();
  const permTxt = perm === 'granted' ? '<b class="pos">Allowed ✓</b>' : perm === 'denied' ? '<b class="negc">Blocked</b>' : perm === 'default' ? '<b>Not asked yet</b>' : '<b>Not supported</b>';
  const where = ai.canFlow ? 'B Pay app ✓' : ai.inApp ? 'B Pay app (old version 1.0)' : ai.standalone ? 'Chrome home-screen icon (not the B Pay app)' : 'Browser';
  const needApp = !ai.canFlow;
  return `<b>Fix alert settings</b>
    <div class="small" style="margin:6px 0 2px">Notifications: ${permTxt}</div>
    <div class="small" style="margin-bottom:10px">Running in: <b>${esc(where)}</b></div>
    <button class="btn ok" id="fixgo">${ic('bell')}Allow alerts, sound &amp; battery</button>
    <div class="small muted" style="margin-top:6px">${ai.canFlow ? 'Tap, then allow each phone prompt.' : ''}</div>
    <div id="fixguide" hidden></div>
    ${needApp && ai.android ? `<div class="warnbox small" id="fixinst"><span>${ai.inApp ? 'Update the B Pay app for reliable alerts' : 'Install/update the B Pay app for reliable alerts'}</span> — <a href="${APK_URL}" id="fixdl" download>Download B Pay app</a></div>` : ''}`;
}
function fixGuideHtml() {
  return `<div class="small" style="margin-top:10px"><b>In phone Settings:</b><ol style="margin:6px 0 0;padding-left:18px">
    <li>Apps → Chrome → Notifications → Allow, Sound ON</li>
    <li>Apps → Chrome → Battery → Unrestricted</li>
    <li>Then turn the bell OFF and ON here.</li></ol>
    <div class="muted" style="margin-top:6px">The B Pay app does all of this with one tap.</div></div>`;
}
function openAppAlertFlow() {
  const fb = encodeURIComponent(location.origin + APK_URL);
  location.href = `intent://settings?from=web#Intent;scheme=bpay;package=${APP_PKG};S.browser_fallback_url=${fb};end`;
}
function paintFixCard() {
  const c = document.getElementById('fixal'); if (!c) return;
  const show = c.dataset.always === '1' || alertsNeedFix({ perm: notifPerm(), canFlow: appInfo().canFlow, sound: A.sound, push: A.push });
  c.hidden = !show; if (!show) { c.innerHTML = ''; return; }
  c.innerHTML = fixCardHtml();
  const go = document.getElementById('fixgo');
  if (go) go.onclick = () => {
    const ai = appInfo();
    if (ai.inApp) return openAppAlertFlow(); // v1.0 has no handler: Chrome then opens the fallback (the v1.1 download)
    const g = document.getElementById('fixguide'); if (g) { g.innerHTML = fixGuideHtml(); g.hidden = false; }
    if (notifPerm() === 'default') askNotif();
  };
}

// ---------------------------------------------------------------- pending queue (live)
// A request with a promo code gets ONLY the promo cashback (the server enforces it at Done; this just shows the same figure).
const expCb = (r) => r.promo_code ? Math.max(0, Math.min(Number(r.promo_cashback) || 0, Number(r.exp_cashback) || 0)) : r.exp_cashback;
// v13: BharatPe auto-check badge ('verified' = the payment was found in BharatPe; recharge Done stays manual)
const bpBadge = (bp) => bp === 'verified' ? '<span class="chip bp-ok">✓ BharatPe</span>' : bp === 'not_found' ? '<span class="chip bp-nf">BharatPe: not found yet</span>' : '';
const flagBadges = (flags) => flags && flags.length ? `<div class="flags">${flags.map((f) => `<div class="flag f-${esc(f.code)}">${ic('alert').replace('<svg', '<svg width="14" height="14"')}<span>${esc(f.text)}</span></div>`).join('')}</div>` : '';
function qCard(r, isNew) {
  const profit = r.exp_earned - expCb(r);
  return `<article class="qcard ${isNew ? 'new' : ''} ${r.flags && r.flags.length ? 'flagged' : ''}" data-id="${r.id}">${flagBadges(r.flags)}
    <div class="qh"><div class="ic">${ic(svcIcon(r))}</div><div class="mid"><b>${esc(r.operator_name)}${r.circle ? ' · ' + esc(r.circle) : ''}</b><span class="small muted">${esc(r.service_name)} · ${ago(r.created_at)}</span></div><div class="amt">${rs(r.amount)}</div></div>
    ${r.bp === 'verified' ? '<div class="bpline"><span class="chip bp-ok">✓ BharatPe</span> Payment verified ✓ auto (BharatPe) <span class="small">— still press Done after the recharge</span></div>' : r.bp ? `<div class="bpwrap">${bpBadge(r.bp)}</div>` : ''}
    <div class="num"><b class="mono">${esc(r.account)}</b><button class="mini" data-copy="${esc(r.account)}" data-l="Number copied">${ic('copy')}Copy</button></div>
    <div class="meta"><div><span>Customer</span><br><b>${esc(r.customer_name || '#' + r.customer_id)}</b> ${r.customer_mobile ? `<span class="muted">${esc(r.customer_mobile)}</span>` : ''}</div>
      <div><span>UTR</span><br>${r.utr ? `<b class="mono">${esc(r.utr)}</b> <button class="mini" data-copy="${esc(r.utr)}" data-l="UTR copied">${ic('copy')}</button>` : '<b>— (wallet)</b>'}</div>
      <div><span>Paid by UPI</span><br><b>${rs(r.pay_amount)}</b></div><div><span>From wallet</span><br><b>${rs(r.wallet_used)}</b></div>
      ${r.plan_desc ? `<div style="grid-column:1/-1"><span>Plan</span><br>${esc(r.plan_desc)}</div>` : ''}</div>
    ${r.exp_earned === undefined ? `<div class="money"><div>Customer cashback<b>${rs(expCb(r))}</b></div></div>` : `<div class="money"><div>You earn<b class="pos">${rs(r.exp_earned)}</b></div><div>Cashback<b>${rs(expCb(r))}</b></div><div>Profit<b class="${profit >= 0 ? 'pos' : 'negc'}">${rs(profit)}</b></div></div>`}
    ${r.promo_code ? `<p class="small muted" style="margin:6px 0 0"><span class="pc">Promo only</span> Cashback = promo ${esc(r.promo_code)} ${rs(Math.min(r.promo_cashback, expCb(r)))} only (operator & offer cashback not added)</p>` : r.offer_cashback > 0 || r.promo_cashback > 0 ? `<p class="small muted" style="margin:6px 0 0">Cashback = normal ${rs(r.base_cashback)}${r.offer_cashback > 0 ? ` + ${esc(r.offer_title || 'offer')} ${rs(r.offer_cashback)}` : ''}${r.promo_cashback > 0 ? ` + promo ${esc(r.promo_code)} ${rs(r.promo_cashback)}` : ''}${r.base_cashback + r.offer_cashback + r.promo_cashback > expCb(r) ? ' (limit applied)' : ''}</p>` : ''}
    <div class="acts"><button class="btn bad big" data-rej="${r.id}">${ic('x')}Reject</button><button class="btn ok big" data-done="${r.id}">${ic('check')}Done</button></div></article>`;
}
async function viewPending(v) {
  v.innerHTML = `<div id="bk"></div><h2 class="t">Pending <span class="small muted" id="upd"></span></h2>${A.sound ? '' : `<button class="btn ghost" id="sndon" style="margin-bottom:12px">${ic('bell')}Tap to turn on sound for new requests</button>`}<div class="warnbox small" id="nhint" style="margin-bottom:12px" ${A.sound && notifPerm() === 'denied' ? '' : 'hidden'}>${NOTIF_DENIED_HINT}</div><div id="pushok" class="small pushok" style="margin-bottom:8px" hidden></div><div class="card fixal" id="fixal" hidden></div><div id="q"></div>`;
  const s = document.getElementById('sndon'); if (s) s.onclick = () => { toggleSound(); s.remove(); };
  paintBell(); paintFixCard();
  if (A.me.provider) document.getElementById('bk').insertAdjacentHTML('beforeend', provWarn(A.me.provider));
  await refreshQueue(true);
}
async function refreshQueue(full) {
  const pq = A.preQ; A.preQ = null;
  let d; try { d = (pq && await pq) || await api('/queue', { quiet: !full }); } catch (e) { const u = document.getElementById('upd'); if (u) u.textContent = e.message; return; }
  const ids = new Set(d.requests.map((r) => r.id).concat(d.topups.map((t) => 't' + t.id)));
  const fresh = [...ids].filter((id) => !A.lastQueueIds.has(id));
  const bpSig = d.requests.map((r) => r.id + ':' + (r.bp || '')).concat(d.topups.map((t) => 't' + t.id + ':' + (t.bp || ''))).join(','); const bpChanged = bpSig !== A.bpSig; A.bpSig = bpSig;
  if (!A.first && fresh.length && d.max_id > A.queueMax) { beep(); toast(fresh.length === 1 ? 'New request!' : fresh.length + ' new requests!'); notify(fresh.length === 1 ? 'New request!' : fresh.length + ' new requests!', true); }
  A.first = false; A.queueMax = Math.max(A.queueMax, d.max_id); const prev = A.lastQueueIds; A.lastQueueIds = ids;
  const n = d.requests.length + d.topups.length; setPending(n); setTickets(d.tickets_unread || 0); if (A.me) { A.me.pending = d.requests.length; A.me.pending_topups = d.topups.length; }
  const box = document.getElementById('q'); if (!box || A.view !== 'pending') return;
  const u = document.getElementById('upd'); if (u) u.textContent = 'live · updated ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  if (!full && fresh.length === 0 && prev.size === ids.size && !bpChanged) return;
  box.innerHTML = (n ? `<div class="qgrid">${d.requests.map((r) => qCard(r, !full && !prev.has(r.id))).join('')}</div>` : `<div class="card empty">${ic('check')}<b>All clear!</b><br>No pending requests. New ones appear here by themselves.</div>`)
    + (d.topups.length ? `<h2 class="t" style="margin-top:18px">Add-money requests</h2>${d.topups.map((t) => `<div class="card"><div class="kv"><span>Customer</span><b>${esc(t.customer_name)} ${esc(t.customer_mobile || '')}</b></div>${t.bp ? `<div class="bpwrap">${bpBadge(t.bp)}</div>` : ''}<div class="kv"><span>Amount</span><b>${rs(t.amount)}</b></div><div class="kv"><span>UTR</span><b class="mono">${esc(t.utr)} <button class="mini" data-copy="${esc(t.utr)}">${ic('copy')}</button></b></div><div class="kv"><span>Time</span><b>${ago(t.created_at)}</b></div><div class="grid2" style="margin-top:10px"><button class="btn bad" data-trej="${t.id}">Reject</button><button class="btn ok" data-tok="${t.id}">Approve</button></div></div>`).join('')}` : '');
  bindCopies(box);
  box.querySelectorAll('[data-done]').forEach((b) => b.onclick = () => doneSheet(d.requests.find((r) => r.id === Number(b.dataset.done))));
  box.querySelectorAll('[data-rej]').forEach((b) => b.onclick = () => rejectSheet(d.requests.find((r) => r.id === Number(b.dataset.rej))));
  box.querySelectorAll('[data-tok]').forEach((b) => b.onclick = async () => { if (!confirm('Approve this top-up? The amount goes into the customer wallet.')) return; try { await api(`/topups/${b.dataset.tok}/approve`, { body: {} }); toast('Approved ✓'); refreshQueue(true); } catch (e) { toast(e.message); } });
  box.querySelectorAll('[data-trej]').forEach((b) => b.onclick = async () => { const reason = prompt('Reason for rejecting', 'Payment not received'); if (reason === null) return; try { await api(`/topups/${b.dataset.trej}/reject`, { body: { reason } }); toast('Rejected'); refreshQueue(true); } catch (e) { toast(e.message); } });
}
function bindCopies(root) { root.querySelectorAll('[data-copy]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); copy(b.dataset.copy, b.dataset.l || 'Copied'); }); }
function doneSheet(r) {
  sheet(`<h3>Mark as Done</h3><p class="small muted" style="margin:0 0 8px">Do the recharge first, then tap Done. Cashback goes to the customer's wallet now.</p>
    <div class="card" style="margin:0 0 6px"><div class="kv"><span>${esc(r.operator_name)}</span><b class="mono">${esc(r.account)}</b></div><div class="kv"><span>Amount</span><b>${rs(r.amount)}</b></div>${r.wallet_used ? `<div class="kv"><span>Wallet used (taken now)</span><b>${rs(r.wallet_used)}</b></div>` : ''}</div>
    ${isOwner() ? `<div class="grid2"><div><label class="f" for="de">My commission (₹)</label><input class="in" id="de" inputmode="decimal" value="${rv(r.exp_earned)}"></div>
    <div><label class="f" for="dc">Customer cashback (₹)</label><input class="in" id="dc" inputmode="decimal" value="${rv(expCb(r))}"></div></div>
    <div class="small muted" style="margin-top:8px">Profit: <b id="dp"></b> · Change commission if the real figure was different.</div>` : `<div class="kv"><span>Customer cashback</span><b>${rs(expCb(r))}</b></div>`}
    <label class="f" for="dr">Operator ref / note (optional)</label><input class="in" id="dr" maxlength="60" placeholder="Txn id from your retailer app">
    <div class="err" id="er"></div><button class="btn ok big" id="go" style="margin-top:14px">${ic('check')}Confirm Done</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    const de = el.querySelector('#de'), dc = el.querySelector('#dc'), dp = el.querySelector('#dp');
    const upd = () => { const p = Math.round((Number(de.value) - Number(dc.value)) * 100); dp.textContent = isNaN(p) ? '—' : rs(p); dp.className = p >= 0 ? 'pos' : 'negc'; }; if (de) { de.oninput = dc.oninput = upd; upd(); }
    el.querySelector('#go').onclick = async (e) => { e.target.disabled = true;
      try { const out = await api(`/requests/${r.id}/done`, { body: de ? { earned: de.value, cashback: dc.value, op_ref: el.querySelector('#dr').value } : { op_ref: el.querySelector('#dr').value } }); refreshQueue(true); waSheet(out.request, out.whatsapp, 'Done ✓', out.provider); }
      catch (err) { el.querySelector('#er').textContent = err.message; e.target.disabled = false; } };
  });
}
// ---------------------------------------------------------------- WhatsApp message (template filled by the server, editable here)
function provWarn(pv) {
  if (!pv || !pv.started || !(pv.low || pv.negative)) return '';
  return `<a class="warnbox" href="#/provider" style="display:block">${ic('alert').replace('<svg', '<svg width="16" height="16" style="vertical-align:-3px"')} Provider balance ${pv.negative ? 'is NEGATIVE' : 'is low'}: <b>${rs(pv.balance)}</b>. Top up soon.</a>`;
}
function waSheet(r, wa, title, pv) {
  const tpl = { done: 'Done', rejected: 'Rejected', custom: 'Custom' };
  let cur = wa.template;
  sheet(`<h3>${esc(title || 'Send on WhatsApp')}</h3><p class="small muted" style="margin:0 0 6px">${esc(r.operator_name || r.service_name)} · ${esc(r.account)} · ${rs(r.amount)} · ${esc(r.customer_name || '')}</p>
    ${provWarn(pv)}
    <div class="filters" id="tp">${Object.entries(tpl).map(([k, t]) => `<button data-t="${k}" class="${k === cur ? 'on' : ''}">${t}</button>`).join('')}</div>
    <label class="f" for="wt">Message (you can edit it)</label><textarea class="in" id="wt" rows="7" maxlength="1000">${esc(wa.text)}</textarea>
    <div class="small muted" id="wto" style="margin-top:6px"></div><div class="err" id="er"></div>
    <a class="btn ok big" id="wgo" target="_blank" rel="noopener noreferrer" style="margin-top:12px">${ic('whatsapp')}Send on WhatsApp</a><button class="btn ghost" data-close style="margin-top:8px">Close</button>`, (el) => {
    const t = el.querySelector('#wt'), go = el.querySelector('#wgo'), to = el.querySelector('#wto');
    let num = wa.to;
    const upd = () => { go.href = `https://wa.me/${num || ''}?text=${encodeURIComponent(t.value)}`; to.textContent = num ? `To: +${num.slice(0, 2)} ${num.slice(2)} (customer's mobile)` : 'Customer mobile not known: WhatsApp will ask whom to send to.'; };
    t.oninput = upd; upd();
    el.querySelectorAll('[data-t]').forEach((b) => b.onclick = async () => {
      try { const d = await api(`/requests/${r.id}/whatsapp?template=${b.dataset.t}`); cur = b.dataset.t; num = d.to; t.value = d.text; upd(); el.querySelectorAll('[data-t]').forEach((x) => x.classList.toggle('on', x === b)); } catch (e) { el.querySelector('#er').textContent = e.message; } });
    // The link opens WhatsApp straight away (no popup blocker); the server checks the request and writes the send to the audit log.
    go.onclick = () => { if (!t.value.trim()) return false; fetch('/admin/api/requests/' + r.id + '/whatsapp', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ template: cur, text: t.value }) }).catch(() => {}); toast('Opening WhatsApp…'); };
  });
}
async function waFor(r) { try { const d = await api(`/requests/${r.id}/whatsapp`); waSheet(r, d, 'Send on WhatsApp'); } catch (e) { toast(e.message); } }
function rejectSheet(r) {
  let reason = '';
  sheet(`<h3>Reject request</h3><p class="small muted" style="margin:0">${esc(r.operator_name)} · ${esc(r.account)} · ${rs(r.amount)}</p>
    <div class="reasons">${A.me.reject_reasons.map((x) => `<button type="button">${esc(x)}</button>`).join('')}</div>
    <label class="f" for="rr">Reason (customer will see this)</label><input class="in" id="rr" maxlength="200">
    ${r.wallet_used ? `<div class="okbox">${rs(r.wallet_used)} wallet hold goes back to the customer automatically.</div>` : ''}${r.pay_amount ? `<div class="warnbox">If the customer really paid ${rs(r.pay_amount)} by UPI, return it to them yourself.</div>` : ''}
    <div class="err" id="er"></div><button class="btn badfill big" id="go" style="margin-top:12px">${ic('x')}Reject</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    const rr = el.querySelector('#rr');
    el.querySelectorAll('.reasons button').forEach((b) => b.onclick = () => { el.querySelectorAll('.reasons button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); rr.value = b.textContent; });
    el.querySelector('#go').onclick = async (e) => { reason = rr.value.trim(); if (!reason) { el.querySelector('#er').textContent = 'Choose or type a reason'; return; } e.target.disabled = true;
      try { const out = await api(`/requests/${r.id}/reject`, { body: { reason } }); refreshQueue(true); waSheet(out.request, out.whatsapp, 'Rejected'); } catch (err) { el.querySelector('#er').textContent = err.message; e.target.disabled = false; } };
  });
}

// ---------------------------------------------------------------- dashboard
// Backup status card in Admin > Settings (owner only). The weekly reminder banner no longer shows on Pending/Home.
async function settingsBackupBox(box, bk) {
  if (!box) return;
  const b = bk || {}; let d = null, err = '';
  try { d = await api('/backup/snapshots'); } catch (e) { err = e.message; }
  const snaps = d ? d.snapshots.slice().sort((x, y) => String(y.created_at).localeCompare(String(x.created_at))) : [];
  const auto = snaps.find((x) => x.trigger === 'weekly' || x.trigger === 'backup key');
  const newest = snaps[0];
  const ageMs = newest ? Date.now() - Date.parse(newest.created_at) : Infinity;
  const ok = d && !d.last_fail && ageMs < 8 * 86400e3;
  box.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><b>Backup</b>${ok ? '<span class="chip st-success">✓ OK</span>' : '<span class="chip st-pending">⚠ Check</span>'}</div>
    ${ok ? '' : `<div class="banner" style="margin:8px 0 0">${ic('alert')}<div class="grow small">${err ? esc(err) : d && d.last_fail ? `Last automatic backup failed (${when(d.last_fail.at)}). It will try again by itself.` : 'No automatic backup in the last 8 days.'} Download a backup now and keep it safe.</div></div>`}
    <div class="list" style="margin-top:6px">
      <div class="row" style="cursor:default"><div class="mid"><b>Last weekly auto-backup</b><span>${auto ? esc(when(auto.created_at)) : 'None yet'}</span></div></div>
      <div class="row" style="cursor:default"><div class="mid"><b>Last downloaded by you</b><span>${b.last_full_backup_at ? `${esc(when(b.last_full_backup_at))} (${b.days_since} days ago)` : 'Never'}</span></div></div>
    </div>
    <a class="btn big" href="/admin/api/backup/full" id="sbkdl" style="margin-top:10px">${ic('download')}Download backup</a>
    <a class="btn ghost" href="#/backup" style="margin-top:8px">Weekly backups, Excel &amp; restore</a>`;
  const dl = box.querySelector('#sbkdl'); if (dl) dl.onclick = () => setTimeout(async () => { try { const r = await api('/settings'); settingsBackupBox(box, r.backup); } catch (_) {} }, 2500);
}
function barChart(days, from, n) {
  const pts = []; for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.parse(from + 'T00:00:00Z') - i * 86400e3).toISOString().slice(0, 10); const r = days.find((x) => (x.d || x.date) === d) || {}; pts.push({ d, v: Number(r.vol ?? r.volume ?? 0), p: Number((r.earned || 0) - (r.cb ?? r.cashback ?? 0)) }); }
  const W = 640, H = 200, padL = 46, padB = 26, max = Math.max(10000, ...pts.map((x) => x.v)); const bw = (W - padL - 10) / pts.length;
  const ticks = [0, max / 2, max].map((t) => `<line x1="${padL}" x2="${W - 6}" y1="${H - padB - (t / max) * (H - padB - 12)}" y2="${H - padB - (t / max) * (H - padB - 12)}" stroke="#eef0f6"/><text x="${padL - 6}" y="${H - padB - (t / max) * (H - padB - 12) + 4}" font-size="11" text-anchor="end" fill="#94a3b8">₹${Math.round(t / 100).toLocaleString('en-IN')}</text>`).join('');
  const bars = pts.map((x, i) => { const h = (x.v / max) * (H - padB - 12); const lx = padL + i * bw; return `<rect x="${lx + bw * 0.18}" y="${H - padB - h}" width="${bw * 0.64}" height="${Math.max(h, x.v ? 2 : 0)}" rx="4" fill="url(#gb)"><title>${x.d}: volume ${rs(x.v)}, profit ${rs(x.p)}</title></rect>${pts.length <= 14 || i % 2 === 0 ? `<text x="${lx + bw / 2}" y="${H - 8}" font-size="10.5" text-anchor="middle" fill="#94a3b8">${x.d.slice(8)}/${x.d.slice(5, 7)}</text>` : ''}`; }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily volume chart"><defs><linearGradient id="gb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7c3aed"/><stop offset="1" stop-color="#4f46e5"/></linearGradient></defs>${ticks}${bars}</svg>`;
}
const stat = (icn, cls, label, val, go) => go
  ? `<a class="stat tap" href="${go}" data-go="${go}" role="button"><div class="ic ${cls}">${ic(icn)}</div><div class="sv"><span>${label}</span><b>${val}</b></div><i class="chev" aria-hidden="true" data-noi18n>›</i></a>`
  : `<div class="stat"><div class="ic ${cls}">${ic(icn)}</div><div><span>${label}</span><b>${val}</b></div></div>`;
function reqRow(r) { return `<div class="row" data-ref="${r.id}"><div class="av">${ic(svcIcon(r)).replace('<svg', '<svg width="18" height="18"')}</div><div class="mid"><b>${esc(r.operator_name)} · ${esc(r.account)}</b><span>${esc(r.customer_name || '')} · ${ago(r.created_at)}${r.reason ? ' · ' + esc(r.reason) : ''}</span></div><div class="right"><b>${rs(r.amount)}</b>${chip(r.status)}</div></div>`; }
// v21: the big AI Team card on Home: the ON/OFF switch, Talk to Arjun and Open. Painted at once from the last known state,
// then refreshed in the background (it never delays Home).
const aiOnCached = () => { try { return localStorage.getItem('bp_ai_on') !== '0'; } catch (_) { return true; } };
function aiHomeCard() {
  if (!isOwner()) return ''; const on = aiOnCached();
  return `<div class="card aihome ${on ? '' : 'off'}" id="aihome"><div class="aihtop"><span class="aihic" aria-hidden="true">🤖</span><span class="grow"><b>AI Team</b><span class="small" id="aihst">${on ? 'ON · Arjun (CEO) + 4 helpers' : 'OFF · no AI runs'}</span></span>
    <label class="sw big"><input type="checkbox" id="aihsw" role="switch" aria-label="AI Team ON or OFF" ${on ? 'checked' : ''}><span></span></label></div>
    <div class="grid2"><a class="btn aihb" href="#/aichat" data-go="#/aichat" role="button">💬 Talk to Arjun</a><a class="btn aihb2" href="#/ai" data-go="#/ai" role="button">Open AI Team ›</a></div></div>`;
}
function aiHomePaint(en, s) {
  const c = document.getElementById('aihome'); if (!c) return; c.classList.toggle('off', !en); const sw = document.getElementById('aihsw'); if (sw) sw.checked = en;
  const st = document.getElementById('aihst'); if (st) st.textContent = en ? 'ON · ' + (s ? (s.key_saved ? '✨ Gemini key saved' : 'built-in answers (no Gemini key yet)') : 'Arjun (CEO) + 4 helpers') : 'OFF · no AI runs';
}
function aiHomeWire() {
  const sw = document.getElementById('aihsw'); if (!sw) return;
  sw.onchange = async () => { const en = sw.checked; sw.disabled = true;
    try { const r = await api('/ai/settings', { body: { team_on: en } }); try { localStorage.setItem('bp_ai_on', en ? '1' : '0'); } catch (_) {} A.ai = null; toast(en ? 'AI Team ON' : 'AI Team OFF'); aiHomePaint(en, r.ai); }
    catch (e) { sw.checked = !en; toast(e.message); } sw.disabled = false; };
  api('/ai/settings', { quiet: true }).then((r) => { const en = !!r.ai.team_on; try { localStorage.setItem('bp_ai_on', en ? '1' : '0'); } catch (_) {} aiHomePaint(en, r.ai); }).catch(() => {});
}
async function viewHome(v) {
  const pre = A.preDash; A.preDash = null; // v21: started together with /me at app open (owner phones), so Home does not wait twice
  const d = (pre && await pre) || await api('/dashboard'); const t = d.today, c = d.counts;
  v.innerHTML = `<div id="bk"></div><h2 class="t">Today <span class="small muted">${esc(t.date)}</span></h2>
    <a class="net tap ${t.net < 0 ? 'neg' : ''}" href="#/income" data-go="#/income" role="button"><span>Net income today</span><b>${rs(t.net)}</b><span>${t.count} done · volume ${rs(t.volume)}</span><i class="chev" aria-hidden="true" data-noi18n>›</i></a>
    ${aiHomeCard()}
    <div class="stats">${stat('inbox', 'o', 'Pending now', c.pending, '#/pending')}${stat('up', 'g', 'Commission earned', rs(t.earned), '#/stat?k=commission')}${stat('coin', 'r', 'Cashback given', rs(t.cashback), '#/stat?k=cashback')}${stat('rupee', 'b', 'Volume today', rs(t.volume), '#/stat?k=volume')}
      ${stat('users', '', 'Customers', c.customers + (c.blocked ? ` <span class="small muted">(${c.blocked} blocked)</span>` : ''), '#/customers')}${stat('wallet', '', 'Wallet credit owed', rs(c.wallet_total), '#/stat?k=wallet')}${stat('alert', 'o', 'On hold', rs(c.on_hold), '#/stat?k=hold')}${stat('x', 'r', 'Rejected today', c.rejected_today, '#/stat?k=rejected')}</div>
    <a class="card tap lapulink" href="#/lapu" data-go="#/lapu" role="button"><span class="lic" aria-hidden="true">💰</span><span class="grow"><b>My Lapu commission</b><span class="small muted">How much % you get from Lapu, per operator</span></span><i class="chev" aria-hidden="true" data-noi18n>›</i></a>
    ${d.attention && d.attention.length ? `<div class="card attn"><b>${ic('alert')} Needs attention · ${d.attention.length}</b><p class="small muted" style="margin:4px 0 6px">Pending requests with a warning. Nothing is blocked automatically — you decide.</p>
      <div class="list">${d.attention.map((r) => `<div class="row" data-att="${r.id}"><div class="mid"><b>${esc(r.customer_name || '')} · ${esc(r.account)} · ${rs(r.amount)}</b>${r.flags.map((f) => `<span class="ftext">⚠ ${esc(f.text)}</span>`).join('')}</div></div>`).join('')}</div></div>` : ''}
    <div class="card"><b>Last 14 days · volume</b>${barChart(d.days, t.date, 14)}</div>
    <div class="card"><b>Latest requests</b><div class="list">${d.recent.length ? d.recent.map(reqRow).join('') : '<div class="empty">No requests yet.</div>'}</div></div>`;
  aiHomeWire();
  v.querySelectorAll('[data-ref]').forEach((r) => r.onclick = () => { const x = d.recent.find((y) => y.id === Number(r.dataset.ref)); if (x) reqDetail(x); });
  v.querySelectorAll('[data-att]').forEach((r) => r.onclick = () => { const x = d.attention.find((y) => y.id === Number(r.dataset.att)); if (x) reqDetail(x); });
}
// v17: the detail behind each dashboard tile (#/stat?k=…). Read-only; the server checks the owner on every call.
const STAT_T = { volume: 'Volume today', commission: 'Commission earned', cashback: 'Cashback given', rejected: 'Rejected today', wallet: 'Wallet credit owed', hold: 'On hold' };
const hashQ = () => new URLSearchParams((location.hash.split('?')[1] || ''));
async function viewStat(v) {
  const q = hashQ(); const k = STAT_T[q.get('k')] ? q.get('k') : 'volume'; const days = [1, 7, 30].includes(Number(q.get('days'))) ? Number(q.get('days')) : 1;
  const d = await api(`/stats/detail?k=${k}&days=${days}`);
  document.getElementById('htitle').textContent = STAT_T[k];
  const ranged = ['volume', 'commission', 'cashback'].includes(k);
  const back = `<a class="btn ghost sm backd" href="#/home" data-go="#/home">← Dashboard</a>`;
  const chips = ranged ? `<div class="filters">${[[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([n, t]) => `<button class="${days === n ? 'on' : ''}" data-go="#/stat?k=${k}&days=${n}">${t}</button>`).join('')}</div>` : '';
  const head = ranged ? (days === 1 ? `Today · ${esc(d.date)}` : `${esc(d.from)} – ${esc(d.date)}`) : (k === 'rejected' ? `Today · ${esc(d.date)}` : '');
  const totLabel = { volume: 'Total volume', commission: 'Total commission', cashback: 'Total cashback', rejected: 'Total amount', wallet: 'Total wallet credit', hold: 'Total on hold' }[k];
  const sub = ranged ? `${d.count} done requests` : k === 'rejected' ? `${d.count} rejected requests` : `${d.count} customers`;
  const sum = `<div class="card statsum"><div class="kv"><span>${totLabel}</span><b class="${k === 'commission' ? 'pos' : ''}">${rs(d.total)}</b></div><div class="kv"><span>${sub}</span>${k === 'commission' && d.count ? `<b class="small muted">on ${rs(d.volume)} volume</b>` : '<b></b>'}</div>${k === 'commission' ? `<div class="kv"><span>Cashback given</span><b>${rs(d.cashback)}</b></div><div class="kv"><span>Profit</span><b>${rs(d.earned - d.cashback)}</b></div>` : ''}</div>`;
  let rows = '', hint = '';
  if (k === 'wallet' || k === 'hold') {
    rows = d.customers.map((c) => `<div class="row" data-cid="${c.id}"><div class="av">${ic('users').replace('<svg', '<svg width="18" height="18"')}</div><div class="mid"><b data-noi18n>${esc(c.name || '')}</b><span data-noi18n>${esc(c.mobile || '')}</span></div><div class="right"><b>${rs(k === 'wallet' ? c.balance : c.on_hold)}</b>${c.status === 'blocked' ? chip('blocked') : ''}</div></div>`).join('');
    hint = k === 'wallet' ? 'Cashback and added money your customers can still use.' : 'Wallet money held for pending requests. It is used at Done or given back at Reject.';
  } else {
    const amt = (r) => k === 'commission' ? `<b class="pos">+${rs(r.earned)}</b><span class="tiny muted">on ${rs(r.amount)}</span>` : k === 'cashback' ? `<b>${rs(r.cashback)}</b><span class="tiny muted">on ${rs(r.amount)}</span>` : `<b>${rs(r.amount)}</b>${chip(r.status)}`;
    rows = d.requests.map((r) => `<div class="row" data-ref="${r.id}"><div class="av">${ic(svcIcon(r)).replace('<svg', '<svg width="18" height="18"')}</div><div class="mid"><b>${k === 'cashback' ? `<span data-noi18n>${esc(r.customer_name || '')}</span>` : `${esc(r.operator_name)} · ${esc(r.account)}`}</b><span>${k === 'cashback' ? `${esc(r.operator_name)} · ${esc(r.account)} · ` : (r.customer_name ? `<span data-noi18n>${esc(r.customer_name)}</span> · ` : '')}<span class="mono">${esc(r.ref)}</span> · ${when(k === 'rejected' ? r.updated_at || r.created_at : r.done_at)}${r.reason ? ' · ' + esc(r.reason) : ''}</span></div><div class="right">${amt(r)}</div></div>`).join('');
    if (k === 'cashback') hint = 'Cashback goes into the customer\'s wallet when you tap Done.';
  }
  const more = d.count > 200 ? `<p class="small muted">Showing the newest 200.</p>` : '';
  v.innerHTML = `${back}<h2 class="t">${STAT_T[k]} <span class="small muted">${head}</span></h2>${chips}${sum}
    ${hint ? `<p class="small muted" style="margin:-4px 2px 8px">${hint}</p>` : ''}
    <div class="card"><div class="list">${rows || '<div class="empty">Nothing found.</div>'}</div></div>${more}
    ${k === 'commission' ? `<a class="btn ghost" href="#/income" data-go="#/income">${ic('chart')}Open Income report</a>` : ''}${k === 'rejected' ? `<a class="btn ghost" href="#/requests" data-go="#/requests">${ic('list')}All requests</a>` : ''}`;
  v.querySelectorAll('[data-ref]').forEach((r) => r.onclick = () => { const x = d.requests.find((y) => y.id === Number(r.dataset.ref)); if (x) reqDetail(x); });
  v.querySelectorAll('[data-cid]').forEach((r) => r.onclick = () => customerSheet(Number(r.dataset.cid), () => viewStat(v)));
}
// v17: tiles and links marked data-go open on a finger tap in the Android app (TWA) the same way the v16 language menu does:
// listeners on window in the CAPTURE phase (no page code can stop them), a finger tap acts on lift (pointerup; touchend on old
// browsers) unless the finger moved (a scroll), the click of the same tap is swallowed (so it never lands on what the new screen
// shows at that spot), and a plain click still works. The tile is also a real link, so it opens even if all of this fails.
const TAPG = { down: null, at: 0, x: 0, y: 0 };
const goOf = (t) => { const el = t && (t.nodeType === 1 ? t : t.parentElement); return el && el.closest ? el.closest('[data-go],[data-act]') : null; };
// v20: data-act = a button handled by ACTS[name] (AI Team screens), opened by the same finger-tap scheme as data-go
function goTo(el) { const act = el.getAttribute('data-act'); if (act) { if (el.disabled || !ACTS[act]) return; Promise.resolve().then(() => ACTS[act](el)).catch((e) => toast(e.message)); return; } const h = el.getAttribute('data-go'); if (!h) return; if (location.hash === h) route(); else location.hash = h; }
function tapStart(x, y, t) { const el = goOf(t); TAPG.down = el ? { el, x, y, t: Date.now() } : null; if (el) el.classList.add('pressed'); }
function tapEnd(e, x, y) {
  const dn = TAPG.down; TAPG.down = null; if (!dn) return; dn.el.classList.remove('pressed');
  if (Math.abs(x - dn.x) > 12 || Math.abs(y - dn.y) > 12 || Date.now() - dn.t > 1500 || goOf(e.target) !== dn.el) return;
  TAPG.at = Date.now(); TAPG.x = x; TAPG.y = y; goTo(dn.el);
}
function tapCancel() { if (TAPG.down) TAPG.down.el.classList.remove('pressed'); TAPG.down = null; }
if (window.PointerEvent) {
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') tapStart(e.clientX, e.clientY, e.target); }, true);
  window.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') tapEnd(e, e.clientX, e.clientY); }, true);
  window.addEventListener('pointercancel', tapCancel, true);
} else {
  window.addEventListener('touchstart', (e) => { const p = e.changedTouches && e.changedTouches[0]; if (p) tapStart(p.clientX, p.clientY, e.target); }, { capture: true, passive: true });
  window.addEventListener('touchend', (e) => { const p = e.changedTouches && e.changedTouches[0]; if (p) tapEnd({ target: document.elementFromPoint(p.clientX, p.clientY) || e.target }, p.clientX, p.clientY); }, true);
  window.addEventListener('touchcancel', tapCancel, true);
}
window.addEventListener('scroll', tapCancel, { capture: true, passive: true });
window.addEventListener('click', (e) => {
  if (Date.now() - TAPG.at < 700 && Math.abs((e.clientX || 0) - TAPG.x) < 40 && Math.abs((e.clientY || 0) - TAPG.y) < 40) { e.preventDefault(); e.stopPropagation(); return; }
  const el = goOf(e.target); if (!el) return; e.preventDefault(); goTo(el);
}, true);
function reqDetail(r) {
  sheet(`<h3>${esc(r.operator_name)} · ${rs(r.amount)}</h3><div>${chip(r.status)}</div><div class="card" style="margin:10px 0">
    <div class="kv"><span>Ref</span><b class="mono">${esc(r.ref)}</b></div><div class="kv"><span>Customer</span><b>${esc(r.customer_name || '')} ${esc(r.customer_mobile || '')}</b></div>
    <div class="kv"><span>Number / ID</span><b class="mono">${esc(r.account)}</b></div><div class="kv"><span>Service</span><b>${esc(r.service_name)}${r.circle ? ' · ' + esc(r.circle) : ''}</b></div>
    <div class="kv"><span>UPI paid</span><b>${rs(r.pay_amount)}</b></div><div class="kv"><span>Wallet</span><b>${rs(r.wallet_used)}</b></div><div class="kv"><span>UTR</span><b class="mono">${esc(r.utr || '—')}</b></div>
    ${flagBadges(r.flags)}${r.exp_earned === undefined ? `<div class="kv"><span>Cashback</span><b>${rs(r.status === 'success' ? r.cashback : expCb(r))}</b></div>` : (r.status === 'success' ? `<div class="kv"><span>Commission</span><b class="pos">${rs(r.earned)}</b></div><div class="kv"><span>Cashback</span><b>${rs(r.cashback)}</b></div><div class="kv"><span>Profit</span><b>${rs(r.earned - r.cashback)}</b></div>` : `<div class="kv"><span>Expected earn / cashback</span><b>${rs(r.exp_earned)} / ${rs(expCb(r))}</b></div>`)}
    ${r.promo_code ? `<div class="kv"><span>Cashback applied</span><b>Promo only · ${esc(r.promo_code)}</b></div>` : ''}
    ${r.reason ? `<div class="kv"><span>Reason</span><b>${esc(r.reason)}</b></div>` : ''}${r.op_ref ? `<div class="kv"><span>Operator ref</span><b>${esc(r.op_ref)}</b></div>` : ''}
    <div class="kv"><span>Created</span><b>${when(r.created_at)}</b></div><div class="kv"><span>Done / handled by</span><b>${esc(r.done_by || '—')} ${r.done_at ? when(r.done_at) : ''}</b></div></div>
    ${r.status === 'pending' ? `<div class="grid2"><button class="btn bad" id="rj">Reject</button><button class="btn ok" id="dn">Done</button></div>` : ''}<button class="btn ghost" id="wa" style="margin-top:8px">${ic('whatsapp')}Send on WhatsApp</button><button class="btn ghost" data-close style="margin-top:8px">Close</button>`, (el) => {
    const dn = el.querySelector('#dn'); if (dn) dn.onclick = () => doneSheet(r); const rj = el.querySelector('#rj'); if (rj) rj.onclick = () => rejectSheet(r);
    el.querySelector('#wa').onclick = () => waFor(r);
  });
}

// ---------------------------------------------------------------- income
let incomeRange = 'today';
function rangeDates(k) {
  const t = istToday(); const d = new Date(t + 'T00:00:00Z');
  if (k === 'today') return [t, t];
  if (k === 'week') { const dow = (d.getUTCDay() + 6) % 7; return [new Date(d - dow * 86400e3).toISOString().slice(0, 10), t]; }
  if (k === 'month') return [t.slice(0, 8) + '01', t];
  return null;
}
// "My income": one clear statement from the numbers already stored on Done requests and the cashbook (same as Close day).
const fmtD = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[3]}/${m[2]}` : s; };
function myIncomeCard(T, from, to) {
  const line = (label, val, cls, sub) => `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:7px 0;border-top:1px solid var(--line)"><span>${label}${sub ? `<br><span class="small muted">${sub}</span>` : ''}</span><b class="${cls || ''}" style="white-space:nowrap">${val}</b></div>`;
  const pos = T.net >= 0;
  return `<div class="card" id="myinc"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>My income</b><span class="small muted">${esc(fmtD(from))}${from !== to ? ' → ' + esc(fmtD(to)) : ''}</span></div>
    <div style="margin-top:6px">
      ${line('Recharges done', `${T.count} · ${rs(T.volume)}`)}
      ${line('My Lapu commission earned', '+' + rs(T.earned), 'pos')}
      ${line('Customer cashback given', '−' + rs(T.cashback), 'negc', 'includes offer & promo cashback')}
      ${T.other_income ? line('Other income', '+' + rs(T.other_income), 'pos') : ''}
      ${line('Expenses', '−' + rs(T.expenses), 'negc')}
    </div>
    <div style="margin-top:8px;padding:12px 14px;border-radius:12px;background:${pos ? 'var(--ok-soft)' : 'var(--bad-soft)'};display:flex;justify-content:space-between;align-items:center;gap:8px">
      <span style="font-weight:700;color:${pos ? 'var(--ok)' : 'var(--bad)'}">NET INCOME</span><b id="mynet" style="font-size:28px;letter-spacing:-.5px;color:${pos ? 'var(--ok)' : 'var(--bad)'}">${rs(T.net)}</b></div></div>`;
}
function opCommissionCard(ops) {
  return `<div class="card"><b>Commission by operator</b><div style="margin-top:4px">${ops.length ? ops.map((o) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-top:1px solid var(--line)"><span>${esc(o.name || o.service || '—')} <span class="small muted">· ${o.n} done · ${rs(o.vol)}</span></span><b class="pos" style="white-space:nowrap">+${rs(o.earned)}</b></div>`).join('') : '<div class="empty">Nothing in this period.</div>'}</div></div>`;
}
async function viewIncome(v, from, to) {
  if (!from) { const r = rangeDates(incomeRange) || rangeDates('month'); [from, to] = r; }
  const d = await api(`/income?from=${from}&to=${to}`); const T = d.totals;
  const nDays = Math.min(31, Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400e3) + 1));
  const pv = await api('/provider');
  v.innerHTML = `<h2 class="t">My income <button class="btn sm" id="addc">${ic('plus')}Add entry</button></h2>
    <div class="filters">${[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']].map(([k, t]) => `<button data-r="${k}" class="${incomeRange === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="card" id="cust" ${incomeRange === 'custom' ? '' : 'hidden'}><div class="grid2"><div><label class="f" for="fr">From</label><input class="in" type="date" id="fr" value="${from}"></div><div><label class="f" for="to">To</label><input class="in" type="date" id="to" value="${to}"></div></div><button class="btn sm" id="ap" style="margin-top:10px">Show</button></div>
    ${myIncomeCard(T, from, to)}
    ${opCommissionCard(d.operators)}
    <div class="grid2 incq">
      <a class="card provcard ${pv.negative ? 'neg' : pv.low ? 'low' : ''}" href="#/provider" data-go="#/provider"><span class="small muted">${ic('bank').replace('<svg', '<svg width="16" height="16" style="vertical-align:-3px"')} Provider balance</span><b>${pv.started ? rs(pv.balance) : 'Not set'}</b><span class="small">${pv.started ? (pv.negative ? '⚠ Negative' : pv.low ? '⚠ Low balance' : 'OK') : 'Tap to enter your Lapu balance'}</span></a>
      <a class="card provcard" href="#/closeday" data-go="#/closeday"><span class="small muted">${ic('print').replace('<svg', '<svg width="16" height="16" style="vertical-align:-3px"')} Close day</span><b>Daily report</b><span class="small">Excel · Print / PDF</span></a></div>
    ${nDays > 1 ? `<div class="card"><b>Daily volume</b>${barChart(d.days.map((x) => ({ d: x.date, vol: x.volume, earned: x.earned, cb: x.cashback })), to, nDays)}</div>` : ''}
    <div class="card"><b>Day by day</b><div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th class="right">Done</th><th class="right">Volume</th><th class="right">Earned</th><th class="right">Cashback</th><th class="right">Other</th><th class="right">Expense</th><th class="right">Net</th></tr></thead><tbody>
      ${d.days.length ? d.days.map((x) => `<tr><td>${esc(x.date)}</td><td class="right">${x.count}</td><td class="right">${rs(x.volume)}</td><td class="right pos">${rs(x.earned)}</td><td class="right negc">${rs(x.cashback)}</td><td class="right pos">${rs(x.other_income)}</td><td class="right negc">${rs(x.expenses)}</td><td class="right"><b class="${x.net < 0 ? 'negc' : 'pos'}">${rs(x.net)}</b></td></tr>`).join('') : '<tr><td colspan="8" class="muted">Nothing in this period.</td></tr>'}</tbody></table></div></div>
    <div class="card"><b>By operator</b><div class="scroll"><table class="tbl"><thead><tr><th>Operator</th><th class="right">Done</th><th class="right">Volume</th><th class="right">Earned</th><th class="right">Cashback</th><th class="right">Profit</th></tr></thead><tbody>
      ${d.operators.length ? d.operators.map((o) => `<tr><td>${esc(o.name)}</td><td class="right">${o.n}</td><td class="right">${rs(o.vol)}</td><td class="right pos">${rs(o.earned)}</td><td class="right negc">${rs(o.cb)}</td><td class="right"><b>${rs(o.profit)}</b></td></tr>`).join('') : '<tr><td colspan="6" class="muted">Nothing in this period.</td></tr>'}</tbody></table></div></div>
    <div class="card"><b>Other income & expenses</b><div class="list">${d.entries.length ? d.entries.map((e) => `<div class="row"><div class="av" style="background:${e.kind === 'income' ? 'var(--ok-soft)' : 'var(--bad-soft)'};color:${e.kind === 'income' ? 'var(--ok)' : 'var(--bad)'}">${e.kind === 'income' ? '+' : '−'}</div><div class="mid"><b>${esc(e.note)}</b><span>${esc(e.entry_date)} · ${esc(e.created_by || '')}</span></div><b class="${e.kind === 'income' ? 'pos' : 'negc'}">${e.kind === 'income' ? '+' : '−'}${rs(e.amount)}</b><button class="mini" data-del="${e.id}" aria-label="Delete">${ic('x')}</button></div>`).join('') : '<div class="empty">No entries. Add rent, extra income, etc.</div>'}</div></div>
    <a class="card prlink" href="#/promo" data-go="#/promo" role="button"><span>🎟️</span><span class="grow"><b>Promo report</b><span class="small muted">How each promo code did: cost vs commission</span></span><i class="chev" aria-hidden="true" data-noi18n>›</i></a>
    <a class="btn ghost" href="/admin/api/backup/csv/income?from=${from}&to=${to}">${ic('download')}Download this period (Excel)</a>`;
  v.querySelectorAll('.filters button').forEach((b) => b.onclick = () => { incomeRange = b.dataset.r; if (incomeRange === 'custom') { v.querySelector('#cust').hidden = false; v.querySelectorAll('.filters button').forEach((x) => x.classList.toggle('on', x === b)); } else viewIncome(v); });
  v.querySelector('#ap').onclick = () => viewIncome(v, v.querySelector('#fr').value, v.querySelector('#to').value);
  v.querySelector('#addc').onclick = () => cashbookSheet(() => viewIncome(v, from, to));
  v.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { if (!confirm('Delete this entry? (It stays in the audit log.)')) return; try { await api(`/cashbook/${b.dataset.del}/delete`, { body: {} }); viewIncome(v, from, to); } catch (e) { toast(e.message); } });
}
function cashbookSheet(after) {
  let kind = 'expense';
  sheet(`<h3>Add income / expense</h3><div class="filters" style="margin-top:10px"><button data-k="income">+ Income</button><button data-k="expense" class="on">− Expense</button></div>
    <label class="f" for="ca">Amount (₹)</label><input class="in" id="ca" inputmode="decimal"><label class="f" for="cn">Note</label><input class="in" id="cn" maxlength="120" placeholder="e.g. Shop rent, electricity, extra income">
    <label class="f" for="cd">Date</label><input class="in" type="date" id="cd" value="${istToday()}"><div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { kind = b.dataset.k; el.querySelectorAll('[data-k]').forEach((x) => x.classList.toggle('on', x === b)); });
    el.querySelector('#go').onclick = async (e) => { e.target.disabled = true; try { await api('/cashbook', { body: { kind, amount: el.querySelector('#ca').value, note: el.querySelector('#cn').value, date: el.querySelector('#cd').value } }); closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; e.target.disabled = false; } };
  });
}

// ---------------------------------------------------------------- customers
const fmtDob = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : s; };
let custTag = '';
const tagChips = (tags) => (tags || []).map((t) => `<span class="tag t-${esc(t)}">${esc(t)}</span>`).join('');
async function viewCustomers(v, q = '') {
  const d = await api('/customers?q=' + encodeURIComponent(q) + '&tag=' + encodeURIComponent(custTag));
  v.innerHTML = `<h2 class="t">Customers <span class="small muted">${d.customers.length}</span></h2><div class="card" style="padding:10px"><input class="in" id="cq" placeholder="Search name, mobile or email" value="${esc(q)}">
    <div class="filters" style="margin:10px 0 0">${['', ...(d.tags || [])].map((t) => `<button data-tg="${esc(t)}" class="${custTag === t ? 'on' : ''}">${t ? esc(t) : 'All'}</button>`).join('')}</div></div>
    <div class="card"><div class="list">${d.customers.length ? d.customers.map((c) => `<div class="row" data-id="${c.id}"><div class="av">${esc((c.name || '?')[0].toUpperCase())}</div><div class="mid"><b>${esc(c.name)} ${tagChips(c.tags)}</b><span>${esc(c.mobile || '')}${c.mobile && !c.mobile_verified ? ' <span class="tiny muted">(not verified)</span>' : ''}${c.email ? ' · ' + esc(c.email) : ''}</span><span class="tiny muted" style="display:block">${c.deleted_at ? 'Deleted at their request · ' : ''}${c.dob ? 'DOB ' + esc(fmtDob(c.dob)) + ' · ' : ''}${c.requests} requests${c.firebase ? ' · Google' : ''}</span></div><div class="right"><b>${rs(c.balance)}</b>${c.status === 'blocked' ? chip('blocked') : c.on_hold ? `<span class="tiny muted">hold ${rs(c.on_hold)}</span>` : ''}</div></div>`).join('') : '<div class="empty">No customers yet.</div>'}</div></div>`;
  const cq = v.querySelector('#cq'); let t; cq.oninput = () => { clearTimeout(t); t = setTimeout(() => viewCustomers(v, cq.value).then(() => { const n = document.getElementById('cq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 350); };
  v.querySelectorAll('[data-id]').forEach((r) => r.onclick = () => customerSheet(Number(r.dataset.id), () => viewCustomers(v, q)));
  v.querySelectorAll('[data-tg]').forEach((b) => b.onclick = () => { custTag = b.dataset.tg; viewCustomers(v, q); });
}
const WK = { cashback: 'Cashback', wallet_used: 'Used for payment', admin_add: 'Added by admin', admin_deduct: 'Deducted by admin', topup: 'Money added' };
async function customerSheet(id, after) {
  const d = await api('/customers/' + id); const c = d.customer;
  const N = d.notes || { tags: [] };
  sheet(`<h3>${esc(c.name)} ${chip(c.status)} ${tagChips(N.tags)}</h3><p class="small muted" style="margin:2px 0 10px">${esc(c.mobile || '')}${c.mobile ? (c.mobile_verified ? ' (verified by OTP)' : ' (number not verified: typed at sign-up)') : ''}${c.email ? ' · ' + esc(c.email) : ''}${c.dob ? ' · DOB ' + esc(fmtDob(c.dob)) : ''}${c.firebase ? ' · Google linked' : ''} · joined ${when(c.created_at)}</p>
    <div class="stats" style="grid-template-columns:repeat(3,1fr)">${stat('wallet', '', 'Balance', rs(c.balance))}${stat('alert', 'o', 'On hold', rs(c.on_hold))}${stat('coin', 'g', 'Available', rs(c.balance - c.on_hold))}</div>
    ${isOwner() ? `<div class="card"><b>Private note &amp; tags</b> <span class="small muted">— only you see this, never the customer</span>
      <div class="chips" style="margin:8px 0">${(A.me.tags || ['Regular', 'VIP', 'Watch']).map((t) => `<label class="chk"><input type="checkbox" value="${esc(t)}" ${N.tags.includes(t) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div>
      <textarea class="in" id="cnote" maxlength="1000" rows="3" placeholder="e.g. pays on time, prefers WhatsApp">${esc(N.note || '')}</textarea>
      <div class="err" id="ner"></div><button class="btn sm" id="ngo" style="margin-top:8px">Save note</button></div>
    <div class="card"><b>Wallet add / deduct</b><div class="filters" style="margin:10px 0 0"><button data-k="add" class="on">+ Add</button><button data-k="deduct">− Deduct</button></div>
      <div class="grid2"><div><label class="f" for="wa">Amount (₹)</label><input class="in" id="wa" inputmode="decimal"></div><div><label class="f" for="wr">Reason</label><input class="in" id="wr" maxlength="120"></div></div>
      <div class="err" id="er"></div><button class="btn sm" id="wgo" style="margin-top:10px">Save</button></div>` : ''}
    <button class="btn ${c.status === 'blocked' ? 'ok' : 'bad'}" id="blk">${c.status === 'blocked' ? 'Unblock customer' : 'Block customer'}</button>
    <div class="card" style="margin-top:12px"><b>Wallet history</b><div class="list">${d.wallet_tx.length ? d.wallet_tx.map((t) => `<div class="row"><div class="mid"><b>${esc(WK[t.kind] || t.kind)}</b><span>${esc(t.note || '')} · ${when(t.created_at)} · ${esc(t.by || '')}</span></div><b class="${t.amount >= 0 ? 'pos' : 'negc'}">${t.amount >= 0 ? '+' : ''}${rs(t.amount)}</b></div>`).join('') : '<div class="empty">No wallet activity.</div>'}</div></div>
    <div class="card"><b>Requests</b><div class="list">${d.requests.length ? d.requests.map(reqRow).join('') : '<div class="empty">No requests.</div>'}</div></div>
    ${isOwner() && !d.requests.length && !d.wallet_tx.length && !c.balance && !c.on_hold ? '<button class="btn ghost" id="cdel" style="color:var(--bad,#c62828)">Delete this unused account</button>' : ''}<button class="btn ghost" data-close>Close</button>`, (el) => {
    let kind = 'add';
    el.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { kind = b.dataset.k; el.querySelectorAll('[data-k]').forEach((x) => x.classList.toggle('on', x === b)); });
    const ngo = el.querySelector('#ngo'); if (ngo) ngo.onclick = async () => { el.querySelector('#ner').textContent = '';
      try { await api(`/customers/${id}/notes`, { body: { note: el.querySelector('#cnote').value, tags: [...el.querySelectorAll('.chips input:checked')].map((x) => x.value) } }); toast('Saved ✓'); customerSheet(id, after); after(); } catch (err) { el.querySelector('#ner').textContent = err.message; } };
    if (el.querySelector('#wgo')) el.querySelector('#wgo').onclick = async (e) => { e.target.disabled = true; try { await api(`/customers/${id}/wallet`, { body: { kind, amount: el.querySelector('#wa').value, reason: el.querySelector('#wr').value } }); toast('Wallet updated ✓'); customerSheet(id, after); after(); } catch (err) { el.querySelector('#er').textContent = err.message; e.target.disabled = false; } };
    el.querySelector('#blk').onclick = async () => { const blocked = c.status !== 'blocked'; if (blocked && !confirm('Block this customer? They will be logged out and cannot submit.')) return; try { await api(`/customers/${id}/block`, { body: { blocked } }); toast(blocked ? 'Blocked' : 'Unblocked'); customerSheet(id, after); after(); } catch (err) { toast(err.message); } };
    el.querySelectorAll('[data-ref]').forEach((r) => r.onclick = () => { const x = d.requests.find((y) => y.id === Number(r.dataset.ref)); if (x) reqDetail(x); });
    const del = el.querySelector('#cdel'); if (del) del.onclick = async () => { if (!confirm('Delete ' + c.name + ' (' + (c.mobile || '') + ')? Only for test or duplicate accounts with no activity.')) return;
      try { await api(`/customers/${id}/delete`, { body: {} }); toast('Deleted'); const x = el.querySelector('[data-close]'); if (x) x.click(); after(); } catch (err) { toast(err.message); } };
  });
}

// ---------------------------------------------------------------- all requests
async function viewRequests(v, st = '', q = '') {
  const d = await api(`/requests?status=${st}&q=${encodeURIComponent(q)}`);
  v.innerHTML = `<h2 class="t">All requests</h2><div class="filters">${[['', 'All'], ['pending', 'Pending'], ['success', 'Done'], ['rejected', 'Rejected']].map(([k, t]) => `<button data-s="${k}" class="${st === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="card" style="padding:10px"><input class="in" id="rq" placeholder="Search number, UTR, ref, customer" value="${esc(q)}"></div>
    <div class="card"><div class="list">${d.requests.length ? d.requests.map(reqRow).join('') : '<div class="empty">Nothing found.</div>'}</div></div><a class="btn ghost" href="/admin/api/backup/csv/requests">${ic('download')}Download all (Excel)</a>`;
  v.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => viewRequests(v, b.dataset.s, q));
  const rq = v.querySelector('#rq'); rq.onchange = () => viewRequests(v, st, rq.value);
  v.querySelectorAll('[data-ref]').forEach((r) => r.onclick = () => { const x = d.requests.find((y) => y.id === Number(r.dataset.ref)); if (x) reqDetail(x); });
}

// ---------------------------------------------------------------- services & rates, plans, offers
const ICONS = ['phone', 'receipt', 'dish', 'bolt', 'wifi', 'flame', 'drop', 'car', 'gift', 'star', 'tv', 'card', 'shield', 'home'];
const rateTxt = (v, t) => t === 'flat' ? '₹' + v : v + '%';
async function loadCatalog() { A.catalog = await api('/catalog'); return A.catalog; }
async function viewRates(v) {
  const c = await loadCatalog();
  v.innerHTML = `<h2 class="t">Services & rates <button class="btn sm" id="adds">${ic('plus')}Service</button></h2>
    <p class="small muted" style="margin-top:-6px">"My commission" = what you earn. "Cashback" = what the customer gets in the wallet when you tap Done.</p>
    ${c.services.map((s) => { const ops = c.operators.filter((o) => o.category === s.category); return `<div class="card"><div style="display:flex;align-items:center;gap:10px"><div class="av" style="background:var(--pri-soft);color:var(--pri)">${ic(s.icon).replace('<svg', '<svg width="18" height="18"')}</div><div style="flex:1"><b>${esc(s.name)}</b> ${s.enabled ? '' : chip('blocked').replace('Blocked', 'Hidden')}<br><span class="tiny muted">${esc(s.account_label)}</span></div><button class="mini" data-es="${esc(s.key)}">Edit</button><button class="mini" data-ao="${esc(s.category)}">${ic('plus')}Operator</button></div>
      <div class="scroll" style="margin-top:8px"><table class="tbl"><thead><tr><th>Operator / biller</th><th class="right">My commission</th><th class="right">Cashback</th><th></th></tr></thead><tbody>${ops.map((o) => `<tr><td>${esc(o.name)} ${o.enabled ? '' : '<span class="tiny muted">(off)</span>'}</td><td class="right pos">${rateTxt(o.commission, o.comm_type)}</td><td class="right">${rateTxt(o.cust_comm, o.cust_type)}</td><td class="right"><button class="mini" data-eo="${esc(o.code)}">Edit</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No operators yet.</td></tr>'}</tbody></table></div></div>`; }).join('')}`;
  v.querySelector('#adds').onclick = () => serviceSheet(null, () => viewRates(v));
  v.querySelectorAll('[data-es]').forEach((b) => b.onclick = () => serviceSheet(c.services.find((s) => s.key === b.dataset.es), () => viewRates(v)));
  v.querySelectorAll('[data-eo]').forEach((b) => b.onclick = () => operatorSheet(c.operators.find((o) => o.code === b.dataset.eo), null, () => viewRates(v)));
  v.querySelectorAll('[data-ao]').forEach((b) => b.onclick = () => operatorSheet(null, b.dataset.ao, () => viewRates(v)));
}
function serviceSheet(s, after) {
  sheet(`<h3>${s ? 'Edit service' : 'New service'}</h3>
    ${s ? '' : `<label class="f" for="sk">Short key (small letters, e.g. insurance)</label><input class="in" id="sk" maxlength="24">`}
    <label class="f" for="sn">Name</label><input class="in" id="sn" maxlength="40" value="${esc(s ? s.name : '')}">
    <label class="f" for="sl">What the customer types (label)</label><input class="in" id="sl" maxlength="50" value="${esc(s ? s.account_label : 'Account number')}">
    <label class="f" for="si">Icon</label><select class="in" id="si">${ICONS.map((i) => `<option ${s && s.icon === i ? 'selected' : ''}>${i}</option>`).join('')}</select>
    <div class="grid2"><div><label class="f" for="so">Order</label><input class="in" id="so" inputmode="numeric" value="${s ? s.sort : 50}"></div><div><label class="f">Show to customers</label><label class="sw"><input type="checkbox" id="se" ${!s || s.enabled ? 'checked' : ''}><span></span></label></div></div>
    <div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelector('#go').onclick = async () => { try { await api('/services', { body: { key: s ? s.key : el.querySelector('#sk').value, name: el.querySelector('#sn').value, account_label: el.querySelector('#sl').value, icon: el.querySelector('#si').value, sort: Number(el.querySelector('#so').value), enabled: el.querySelector('#se').checked } }); closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; } };
  });
}
function operatorSheet(o, category, after) {
  const typeSel = (id, val) => `<select class="in" id="${id}"><option value="pct" ${val !== 'flat' ? 'selected' : ''}>%</option><option value="flat" ${val === 'flat' ? 'selected' : ''}>₹ flat</option></select>`;
  sheet(`<h3>${o ? esc(o.name) : 'New operator / biller'}</h3>
    ${o ? '' : `<label class="f" for="oc">Code (CAPITALS, e.g. NESCO)</label><input class="in" id="oc" maxlength="16">`}
    <label class="f" for="on">Name</label><input class="in" id="on" maxlength="60" value="${esc(o ? o.name : '')}">
    <div class="grid2"><div><label class="f" for="cm">My commission</label><input class="in" id="cm" inputmode="decimal" value="${o ? o.commission : 0}"></div><div><label class="f" for="ct">Type</label>${typeSel('ct', o && o.comm_type)}</div></div>
    <div class="grid2"><div><label class="f" for="cc">Customer cashback</label><input class="in" id="cc" inputmode="decimal" value="${o ? o.cust_comm : 0}"></div><div><label class="f" for="cy">Type</label>${typeSel('cy', o && o.cust_type)}</div></div>
    <div class="grid2"><div><label class="f" for="os">Order</label><input class="in" id="os" inputmode="numeric" value="${o ? o.sort : 100}"></div><div><label class="f">Enabled</label><label class="sw"><input type="checkbox" id="oe" ${!o || o.enabled ? 'checked' : ''}><span></span></label></div></div>
    <div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelector('#go').onclick = async () => { try { await api('/operators', { body: { code: o ? o.code : el.querySelector('#oc').value, category: o ? o.category : category, name: el.querySelector('#on').value, commission: el.querySelector('#cm').value, comm_type: el.querySelector('#ct').value, cust_comm: el.querySelector('#cc').value, cust_type: el.querySelector('#cy').value, sort: Number(el.querySelector('#os').value), enabled: el.querySelector('#oe').checked } }); closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; } };
  });
}
async function viewPlans(v, op = '') {
  const c = await loadCatalog(); const mobileOps = c.operators.filter((o) => ['mobile', 'dth'].includes(o.category));
  const plans = c.plans.filter((p) => !op || p.operator_code === op);
  v.innerHTML = `<h2 class="t">Plans <button class="btn sm" id="addp">${ic('plus')}Add plan</button></h2>
    <p class="small muted" style="margin-top:-6px">Only plans you add here are shown. If an operator/circle has no plans, customers just type the amount.</p>
    <div class="filters"><button data-o="" class="${op ? '' : 'on'}">All</button>${mobileOps.map((o) => `<button data-o="${esc(o.code)}" class="${op === o.code ? 'on' : ''}">${esc(o.name.replace(/\s*\(.*\)/, ''))}</button>`).join('')}</div>
    <div class="card"><div class="scroll"><table class="tbl"><thead><tr><th>Operator</th><th>Circle</th><th>Type</th><th class="right">Price</th><th>Validity</th><th>Data</th><th></th></tr></thead><tbody>
    ${plans.length ? plans.map((p) => `<tr><td>${esc(p.operator_code)}</td><td>${esc(p.circle || 'All')}</td><td>${esc(p.category)}</td><td class="right"><b>${rs(p.price)}</b></td><td>${esc(p.validity || '')}</td><td>${esc(p.data || '')}${p.enabled ? '' : ' <span class="tiny muted">(off)</span>'}</td><td class="right" style="white-space:nowrap"><button class="mini" data-ep="${p.id}">Edit</button> <button class="mini" data-dp="${p.id}">${ic('x')}</button></td></tr>`).join('') : '<tr><td colspan="7" class="muted">No plans yet.</td></tr>'}</tbody></table></div></div>`;
  v.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => viewPlans(v, b.dataset.o));
  v.querySelector('#addp').onclick = () => planSheet(null, op, () => viewPlans(v, op));
  v.querySelectorAll('[data-ep]').forEach((b) => b.onclick = () => planSheet(c.plans.find((p) => p.id === Number(b.dataset.ep)), op, () => viewPlans(v, op)));
  v.querySelectorAll('[data-dp]').forEach((b) => b.onclick = async () => { if (!confirm('Delete this plan?')) return; try { await api(`/plans/${b.dataset.dp}/delete`, { body: {} }); viewPlans(v, op); } catch (e) { toast(e.message); } });
}
function planSheet(p, op, after) {
  const c = A.catalog; const ops = c.operators.filter((o) => ['mobile', 'dth'].includes(o.category));
  sheet(`<h3>${p ? 'Edit plan' : 'Add plan'}</h3>
    <div class="grid2"><div><label class="f" for="po">Operator</label><select class="in" id="po">${ops.map((o) => `<option value="${esc(o.code)}" ${(p ? p.operator_code : op) === o.code ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></div>
    <div><label class="f" for="pc">Circle</label><select class="in" id="pc"><option value="">All circles</option>${c.circles.map((x) => `<option ${p && p.circle === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div></div>
    <div class="grid2"><div><label class="f" for="pp">Price (₹)</label><input class="in" id="pp" inputmode="decimal" value="${p ? rv(p.price) : ''}"></div><div><label class="f" for="pt">Tab</label><select class="in" id="pt">${['popular', 'data', 'talktime', 'other'].map((x) => `<option ${p && p.category === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
    <div class="grid2"><div><label class="f" for="pv">Validity</label><input class="in" id="pv" maxlength="40" placeholder="28 days" value="${esc(p ? p.validity : '')}"></div><div><label class="f" for="pd">Data</label><input class="in" id="pd" maxlength="40" placeholder="1.5 GB/day" value="${esc(p ? p.data : '')}"></div></div>
    <label class="f" for="pb">Benefits</label><input class="in" id="pb" maxlength="160" placeholder="Unlimited calls, 100 SMS/day" value="${esc(p ? p.benefits : '')}">
    <div class="grid2"><div><label class="f" for="ps">Order</label><input class="in" id="ps" inputmode="numeric" value="${p ? p.sort : 0}"></div><div><label class="f">Show</label><label class="sw"><input type="checkbox" id="pe" ${!p || p.enabled ? 'checked' : ''}><span></span></label></div></div>
    <div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelector('#go').onclick = async () => { try { await api('/plans', { body: { id: p ? p.id : undefined, operator_code: el.querySelector('#po').value, circle: el.querySelector('#pc').value, price: el.querySelector('#pp').value, category: el.querySelector('#pt').value, validity: el.querySelector('#pv').value, data: el.querySelector('#pd').value, benefits: el.querySelector('#pb').value, sort: Number(el.querySelector('#ps').value), enabled: el.querySelector('#pe').checked } }); closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; } };
  });
}
async function viewOffers(v) {
  const c = await loadCatalog(); const d = await api('/promos');
  const svcName = (k) => ((c.services.find((s) => s.key === k) || {}).name || k);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const pv = (p) => p.kind === 'flat' ? '₹' + p.value : p.value + '%';
  v.innerHTML = `${isOwner() ? `<a class="card prlink" href="#/promo" data-go="#/promo" role="button"><span>🎟️</span><span class="grow"><b>Promo report</b><span class="small muted">Uses, cost and profit per code</span></span><i class="chev" aria-hidden="true" data-noi18n>›</i></a>` : ''}<h2 class="t">Promo codes <button class="btn sm" id="addp">${ic('plus')}New code</button></h2>
    <p class="small muted" style="margin-top:-6px">Customers type the code on the pay screen. The server checks it; the extra cashback is paid only when you mark the request Done.</p>
    <div class="card"><div class="list">${d.promos.length ? d.promos.map((p) => `<div class="row"><div class="mid"><b>${esc(p.code)} <span class="pc ${p.active ? '' : 'zero'}">${p.active ? 'ON' : 'OFF'}</span></b>
      <span>${pv(p)} extra${p.max_cashback ? ' · max ' + rs(p.max_cashback) : ''}${p.min_amount ? ' · min ' + rs(p.min_amount) : ''} · ${p.services ? esc(p.services.split(',').map(svcName).join(', ')) : 'all services'}${p.one_per_customer ? ' · 1 per customer' : ''}</span>
      <span>Used ${p.used}${p.usage_limit ? ' / ' + p.usage_limit : ''}${p.reserved ? ' · ' + p.reserved + ' pending' : ''} · given ${rs(p.given)}${p.valid_to ? ' · till ' + esc(p.valid_to.replace('T', ' ')) : ''}</span></div>
      <button class="mini" data-up="${p.id}">Uses</button><button class="mini" data-ep="${p.id}">Edit</button>${p.used || p.reserved ? '' : `<button class="mini" data-dp="${p.id}">${ic('x')}</button>`}</div>`).join('') : '<div class="empty">No promo codes yet.</div>'}</div></div>
    <h2 class="t">Happy hours &amp; festival offers <button class="btn sm" id="addh">${ic('plus')}New</button></h2>
    <p class="small muted" style="margin-top:-6px">Extra cashback % added automatically while the offer is live (India time). If two are live, the bigger one counts — they do not add up. Live now: ${esc(d.now.replace('T', ' '))}.</p>
    <div class="card"><div class="list">${d.happy.length ? d.happy.map((o) => `<div class="row"><div class="mid"><b>${esc(o.title)} ${o.live ? '<span class="pc">LIVE</span>' : o.active ? '' : '<span class="pc zero">OFF</span>'}</b>
      <span>+${o.extra_pct}% · ${o.service_key ? esc(svcName(o.service_key)) : 'all services'} · ${o.kind === 'festival' ? esc(o.start_date + ' → ' + o.end_date) : esc((o.days ? o.days.split(',').map((x) => DAYS[x]).join(' ') : 'every day') + ' ' + o.start_time + '–' + o.end_time) + (o.start_date || o.end_date ? ' · ' + esc((o.start_date || '…') + ' → ' + (o.end_date || '…')) : '')}</span></div>
      <button class="mini" data-eh="${o.id}">Edit</button><button class="mini" data-dh="${o.id}">${ic('x')}</button></div>`).join('') : '<div class="empty">No happy hours yet.</div>'}</div></div>
    <div class="card"><b>Cashback limit per request</b><p class="small muted" style="margin:4px 0 8px">Normal + offer + promo together never go above this (and never above the recharge amount). Empty = no extra limit.</p>
      <div class="grid2"><input class="in" id="cap" inputmode="decimal" placeholder="e.g. 50" value="${esc(d.cashback_cap)}"><button class="btn" id="capgo">Save limit</button></div></div>
    <h2 class="t">Offer cards <button class="btn sm" id="addo">${ic('plus')}Add card</button></h2><p class="small muted" style="margin-top:-6px">Picture-style cards on the customer home (no cashback by themselves).</p>
    <div class="card"><div class="list">${c.offers.length ? c.offers.map((o) => `<div class="row"><div class="mid"><b>${esc(o.title)}</b><span>${esc(o.subtitle || '')} · ${esc(o.color)}${o.active ? '' : ' · hidden'}</span></div><button class="mini" data-eo="${o.id}">Edit</button><button class="mini" data-do="${o.id}">${ic('x')}</button></div>`).join('') : '<div class="empty">No offer cards yet.</div>'}</div></div>`;
  const re = () => viewOffers(v);
  v.querySelector('#addo').onclick = () => offerSheet(null, re);
  v.querySelectorAll('[data-eo]').forEach((b) => b.onclick = () => offerSheet(c.offers.find((o) => o.id === Number(b.dataset.eo)), re));
  v.querySelectorAll('[data-do]').forEach((b) => b.onclick = async () => { if (!confirm('Delete this offer card?')) return; try { await api(`/offers/${b.dataset.do}/delete`, { body: {} }); re(); } catch (e) { toast(e.message); } });
  v.querySelector('#addp').onclick = () => promoSheet(null, c, re);
  v.querySelectorAll('[data-ep]').forEach((b) => b.onclick = () => promoSheet(d.promos.find((p) => p.id === Number(b.dataset.ep)), c, re));
  v.querySelectorAll('[data-dp]').forEach((b) => b.onclick = async () => { if (!confirm('Delete this promo code?')) return; try { await api(`/promos/${b.dataset.dp}/delete`, { body: {} }); re(); } catch (e) { toast(e.message); } });
  v.querySelectorAll('[data-up]').forEach((b) => b.onclick = async () => { const p = d.promos.find((x) => x.id === Number(b.dataset.up)); const u = await api(`/promos/${p.id}/uses`);
    sheet(`<h3>${esc(p.code)} — uses</h3><div class="list">${u.uses.length ? u.uses.map((x) => `<div class="row"><div class="mid"><b>${esc(x.customer_name || '')} · ${esc(x.customer_mobile || '')}</b><span>${esc(x.request_ref)} · ${rs(x.amount)} · ${esc(x.status)} · ${esc(when(x.updated_at))}</span></div></div>`).join('') : '<div class="empty">Not used yet.</div>'}</div><button class="btn ghost" data-close style="margin-top:10px">Close</button>`); });
  v.querySelector('#addh').onclick = () => happySheet(null, c, re);
  v.querySelectorAll('[data-eh]').forEach((b) => b.onclick = () => happySheet(d.happy.find((o) => o.id === Number(b.dataset.eh)), c, re));
  v.querySelectorAll('[data-dh]').forEach((b) => b.onclick = async () => { if (!confirm('Delete this happy hour / festival offer?')) return; try { await api(`/happy/${b.dataset.dh}/delete`, { body: {} }); re(); } catch (e) { toast(e.message); } });
  v.querySelector('#capgo').onclick = async () => { try { await api('/settings', { body: { cashback_cap: v.querySelector('#cap').value } }); toast('Saved ✓'); re(); } catch (e) { toast(e.message); } };
}
function promoSheet(p, c, after) {
  const sv = p && p.services ? p.services.split(',') : [];
  sheet(`<h3>${p ? 'Edit promo code' : 'New promo code'}</h3>
    <label class="f" for="pcd">Code</label><input class="in" id="pcd" maxlength="20" autocapitalize="characters" placeholder="DIWALI50" value="${esc(p ? p.code : '')}">
    <div class="grid2"><div><label class="f" for="pk">Type</label><select class="in" id="pk"><option value="pct" ${!p || p.kind === 'pct' ? 'selected' : ''}>Percent %</option><option value="flat" ${p && p.kind === 'flat' ? 'selected' : ''}>Flat ₹</option></select></div>
      <div><label class="f" for="pvl">Extra cashback</label><input class="in" id="pvl" inputmode="decimal" value="${esc(p ? p.value : '')}" placeholder="5"></div></div>
    <div class="grid2"><div><label class="f" for="pmx">Max per use (₹)</label><input class="in" id="pmx" inputmode="decimal" placeholder="no cap" value="${p && p.max_cashback ? p.max_cashback / 100 : ''}"></div>
      <div><label class="f" for="pmn">Min amount (₹)</label><input class="in" id="pmn" inputmode="decimal" placeholder="0" value="${p && p.min_amount ? p.min_amount / 100 : ''}"></div></div>
    <div class="grid2"><div><label class="f" for="pvf">Valid from (IST)</label><input class="in" id="pvf" type="datetime-local" value="${esc(p && p.valid_from ? p.valid_from : '')}"></div>
      <div><label class="f" for="pvt">Valid to (IST)</label><input class="in" id="pvt" type="datetime-local" value="${esc(p && p.valid_to ? p.valid_to : '')}"></div></div>
    <label class="f" for="pul">Total uses allowed (0 = no limit)</label><input class="in" id="pul" inputmode="numeric" value="${p ? p.usage_limit : 0}">
    <label class="f">Services (none ticked = all)</label><div class="chips">${c.services.map((s) => `<label class="chk"><input type="checkbox" value="${esc(s.key)}" ${sv.includes(s.key) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div>
    <label class="toggle"><span>One use per customer</span><span class="sw"><input type="checkbox" id="p1" ${!p || p.one_per_customer ? 'checked' : ''}><span></span></span></label>
    <label class="toggle"><span>On</span><span class="sw"><input type="checkbox" id="pa" ${!p || p.active ? 'checked' : ''}><span></span></span></label>
    <div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelector('#go').onclick = async () => { el.querySelector('#er').textContent = '';
      try { await api('/promos', { body: { id: p ? p.id : undefined, code: el.querySelector('#pcd').value, kind: el.querySelector('#pk').value, value: el.querySelector('#pvl').value, max_cashback: el.querySelector('#pmx').value, min_amount: el.querySelector('#pmn').value,
        valid_from: el.querySelector('#pvf').value, valid_to: el.querySelector('#pvt').value, usage_limit: el.querySelector('#pul').value, services: [...el.querySelectorAll('.chips input:checked')].map((x) => x.value), one_per_customer: el.querySelector('#p1').checked, active: el.querySelector('#pa').checked } });
        closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; } };
  });
}
function happySheet(o, c, after) {
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; const ds = o && o.days ? o.days.split(',').map(Number) : [];
  sheet(`<h3>${o ? 'Edit offer time' : 'New happy hour / festival offer'}</h3>
    <label class="f" for="ht">Title (customers see this)</label><input class="in" id="ht" maxlength="60" placeholder="Evening Happy Hour" value="${esc(o ? o.title : '')}">
    <div class="grid2"><div><label class="f" for="hk">Type</label><select class="in" id="hk"><option value="happy" ${!o || o.kind === 'happy' ? 'selected' : ''}>Happy hour (time of day)</option><option value="festival" ${o && o.kind === 'festival' ? 'selected' : ''}>Festival (whole days)</option></select></div>
      <div><label class="f" for="hp">Extra cashback %</label><input class="in" id="hp" inputmode="decimal" placeholder="2" value="${esc(o ? o.extra_pct : '')}"></div></div>
    <label class="f" for="hs">Service</label><select class="in" id="hs"><option value="">All services</option>${c.services.map((s) => `<option value="${esc(s.key)}" ${o && o.service_key === s.key ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    <div id="hh"><label class="f">Days (none = every day)</label><div class="chips">${DAYS.map((d, i) => `<label class="chk"><input type="checkbox" value="${i}" ${ds.includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
      <div class="grid2"><div><label class="f" for="hst">From</label><input class="in" id="hst" type="time" value="${esc(o ? o.start_time : '18:00')}"></div><div><label class="f" for="het">To</label><input class="in" id="het" type="time" value="${esc(o ? o.end_time : '21:00')}"></div></div></div>
    <div class="grid2"><div><label class="f" for="hsd">Start date</label><input class="in" id="hsd" type="date" value="${esc(o ? o.start_date : '')}"></div><div><label class="f" for="hed">End date</label><input class="in" id="hed" type="date" value="${esc(o ? o.end_date : '')}"></div></div>
    <label class="toggle"><span>On</span><span class="sw"><input type="checkbox" id="ha" ${!o || o.active ? 'checked' : ''}><span></span></span></label>
    <div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    const kind = el.querySelector('#hk'); const sync = () => { el.querySelector('#hh').hidden = kind.value === 'festival'; }; kind.onchange = sync; sync();
    el.querySelector('#go').onclick = async () => { el.querySelector('#er').textContent = '';
      try { await api('/happy', { body: { id: o ? o.id : undefined, title: el.querySelector('#ht').value, kind: kind.value, extra_pct: el.querySelector('#hp').value, service_key: el.querySelector('#hs').value,
        days: [...el.querySelectorAll('#hh .chips input:checked')].map((x) => Number(x.value)), start_time: el.querySelector('#hst').value, end_time: el.querySelector('#het').value, start_date: el.querySelector('#hsd').value, end_date: el.querySelector('#hed').value, active: el.querySelector('#ha').checked } });
        closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; } };
  });
}
function offerSheet(o, after) {
  const c = A.catalog;
  sheet(`<h3>${o ? 'Edit offer' : 'New offer'}</h3><label class="f" for="ot">Title</label><input class="in" id="ot" maxlength="60" value="${esc(o ? o.title : '')}"><label class="f" for="os">Subtitle</label><input class="in" id="os" maxlength="120" value="${esc(o ? o.subtitle : '')}">
    <div class="grid2"><div><label class="f" for="oc">Colour</label><select class="in" id="oc">${['indigo', 'green', 'orange', 'pink', 'blue', 'dark'].map((x) => `<option ${o && o.color === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div><div><label class="f" for="ok">Opens service</label><select class="in" id="ok"><option value="">None</option>${c.services.map((s) => `<option value="${esc(s.key)}" ${o && o.service_key === s.key ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div></div>
    <label class="f">Active</label><label class="sw"><input type="checkbox" id="oa" ${!o || o.active ? 'checked' : ''}><span></span></label>
    <div class="err" id="er"></div><button class="btn big" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelector('#go').onclick = async () => { try { await api('/offers', { body: { id: o ? o.id : undefined, title: el.querySelector('#ot').value, subtitle: el.querySelector('#os').value, color: el.querySelector('#oc').value, service_key: el.querySelector('#ok').value, active: el.querySelector('#oa').checked } }); closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; } };
  });
}

// ---------------------------------------------------------------- provider balance (his Lapu / wholesale balance — his own ledger)
const PKIND = { set: 'Balance set', topup: 'Top up', done: 'Recharge done' };
function incomeMini(inc) {
  if (!inc) return '';
  const cell = (label, T) => `<div><span class="small muted">${label}</span><b style="display:block;font-size:20px;color:${T.net < 0 ? 'var(--bad)' : 'var(--ok)'}">${rs(T.net)}</b><span class="tiny muted" style="display:block;line-height:1.5">Commission +${rs(T.earned)}<br>Cashback −${rs(T.cashback)}<br>Expenses −${rs(T.expenses)}</span></div>`;
  return `<a class="card" href="#/income" id="incmini" style="display:block;color:inherit"><div style="display:flex;justify-content:space-between"><b>My income (net)</b><span class="small">See all →</span></div>
    <div class="grid2" style="margin-top:6px">${cell('Today', inc.today)}${cell('This month', inc.month)}</div></a>`;
}
async function viewProvider(v) {
  const t = istToday();
  const [d, it, im] = await Promise.all([api('/provider'), api(`/income?from=${t}&to=${t}`), api(`/income?from=${t.slice(0, 8)}01&to=${t}`)]);
  const inc = { today: it.totals, month: im.totals };
  v.innerHTML = `<a class="small" href="#/income">← Income</a><h2 class="t">Provider balance</h2>
    <div class="net ${d.negative ? 'neg' : ''}"><span>YOUR RECHARGE BALANCE (LAPU / WHOLESALE)</span><b>${d.started ? rs(d.balance) : 'Not set yet'}</b><span>${d.started ? `Low-balance limit ${d.low_limit ? rs(d.low_limit) : 'off'}` : 'Enter your current balance to start tracking'}</span></div>
    ${d.negative ? `<div class="banner">${ic('alert')}<div class="grow"><b>Balance is negative.</b> Recharges are still allowed. Top up or correct the balance.</div></div>` : d.low ? `<div class="banner">${ic('alert')}<div class="grow"><b>Low balance</b>: below your limit of ${rs(d.low_limit)}. Top up soon.</div></div>` : ''}
    ${incomeMini(inc)}
    <div class="grid2"><button class="btn" id="pset">${ic('rupee')}Set current balance</button><button class="btn ok" id="ptop">${ic('plus')}Top up</button></div>
    ${lapuCard(d)}
    <div class="card" style="margin-top:12px"><b>Settings</b>
      ${swRow('provider_auto_deduct', 'Reduce on every Done', 'Each Done takes the recharge amount off this balance', { provider_auto_deduct: d.auto_deduct ? '1' : '0' })}
      ${swRow('provider_minus_commission', 'Minus my commission', 'ON: amount − my commission (what Lapu really takes). OFF: the full amount', { provider_minus_commission: d.minus_commission ? '1' : '0' })}
      <label class="f" for="plim">Low-balance warning below (₹, empty = off)</label><div class="grid2"><input class="in" id="plim" inputmode="decimal" value="${esc(d.low_limit_rupees)}"><button class="btn ghost" id="plsave">Save limit</button></div><div class="err" id="per"></div></div>
    <div class="card"><b>History</b><div class="list">${d.history.length ? d.history.map((h) => `<div class="row"><div class="av" style="background:${h.amount >= 0 ? 'var(--ok-soft)' : 'var(--bad-soft)'};color:${h.amount >= 0 ? 'var(--ok)' : 'var(--bad)'}">${h.amount >= 0 ? '+' : '−'}</div><div class="mid"><b>${esc(PKIND[h.kind] || h.kind)}${h.note ? ' · ' + esc(h.note) : ''}</b><span>${esc(h.entry_date)} · ${esc(h.created_by || '')}${h.ref ? ' · ' + esc(h.ref) : ''}</span></div><div class="right"><b class="${h.amount >= 0 ? 'pos' : 'negc'}">${h.amount >= 0 ? '+' : ''}${rs(h.amount)}</b><span class="small muted">= ${rs(h.balance_after)}</span></div></div>`).join('') : '<div class="empty">No entries yet.</div>'}</div></div>
    <a class="btn ghost" href="/admin/api/backup/csv/provider">${ic('download')}Download history (Excel)</a>`;
  v.querySelectorAll('[data-k]').forEach((cb) => cb.onchange = async () => { try { await api('/provider/settings', { body: { [cb.dataset.k]: cb.checked } }); toast('Saved ✓'); } catch (e) { toast(e.message); cb.checked = !cb.checked; } });
  v.querySelector('#plsave').onclick = async () => { try { await api('/provider/settings', { body: { provider_low_limit: v.querySelector('#plim').value } }); toast('Saved ✓'); viewProvider(v); } catch (e) { v.querySelector('#per').textContent = e.message; } };
  v.querySelector('#pset').onclick = () => provSheet('set', () => viewProvider(v), d);
  v.querySelector('#ptop').onclick = () => provSheet('topup', () => viewProvider(v), d);
  lapuWire(v, d);
}
// v19: its own screen (#/lapu), opened from More, Settings and Home. Same card, same owner-only API, same numbers.
async function viewLapu(v) {
  const d = await api('/provider');
  v.innerHTML = `<a class="small" href="#/more" data-go="#/more">← More</a>
    ${lapuCard(d) || '<div class="card"><b>💰 My Lapu commission (what I get)</b><div class="empty">No operators yet. Add them in Services &amp; rates.</div></div>'}
    <a class="btn ghost" href="#/provider" data-go="#/provider" style="margin-top:8px">${ic('bank')}Provider balance</a>`;
  lapuWire(v, d);
}
// "My Lapu commission (what I get)": the same operator "My commission" as Services & rates, edited inline here. No cashback.
function lapuCard(d) {
  const ops = d.lapu_operators || [];
  if (!ops.length) return '';
  return `<div class="card" id="lapu" style="margin-top:12px"><b>💰 My Lapu commission (what I get)</b>
    <p class="lapuhelp">How much % commission do I get from Lapu? (Lapu theke ami koto % commission pai)</p>
    <p class="small muted" style="margin:4px 0 2px">This is your margin from your distributor. Customers never see it. Customer cashback is set separately in Services &amp; rates.</p>
    ${ops.map((o) => `<div class="lapurow" data-code="${esc(o.code)}" style="display:grid;grid-template-columns:1fr 92px 74px;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line,#eee)">
      <label for="lc-${esc(o.code)}" style="font-weight:600;font-size:14px;line-height:1.2">${esc(o.name)}${o.enabled ? '' : ' <span class="small muted">(off)</span>'}</label>
      <input class="in" id="lc-${esc(o.code)}" data-v inputmode="decimal" value="${esc(String(o.commission ?? 0))}" style="margin:0;text-align:right">
      <select class="in" data-t aria-label="Type for ${esc(o.name)}" style="margin:0;padding-left:8px;padding-right:4px"><option value="pct"${o.comm_type === 'flat' ? '' : ' selected'}>%</option><option value="flat"${o.comm_type === 'flat' ? ' selected' : ''}>₹ flat</option></select>
    </div>`).join('')}
    <p class="small" id="lapuex" style="margin:10px 0 2px;padding:8px 10px;border-radius:10px;background:var(--ok-soft,#ecfdf5)"></p>
    <div class="err" id="lapuer"></div>
    <button class="btn big" id="lapusave" style="margin-top:8px">Save commission</button></div>`;
}
function lapuWire(v, d) {
  const box = v.querySelector('#lapu'); if (!box) return;
  const ex = box.querySelector('#lapuex');
  const rows = () => [...box.querySelectorAll('.lapurow')].map((r) => ({ code: r.dataset.code, commission: r.querySelector('[data-v]').value.trim(), comm_type: r.querySelector('[data-t]').value }));
  const example = () => {
    const all = rows(); const pick = all.find((r) => r.code === 'JIO') || all[0];
    const name = ((d.lapu_operators || []).find((o) => o.code === pick.code) || {}).name || pick.code;
    const val = Number(pick.commission); if (!Number.isFinite(val) || val < 0) { ex.textContent = ''; return; }
    const earned = Math.round((pick.comm_type === 'flat' ? val * 100 : 10000 * val / 100));
    const at = pick.comm_type === 'flat' ? '₹' + val + ' flat' : val + '%';
    ex.textContent = d.minus_commission
      ? `Example: ₹100 ${name} recharge → provider balance goes down ${rs(10000 - Math.min(earned, 10000))} at ${at} (you earn ${rs(earned)}).`
      : `Example: you earn ${rs(earned)} on a ₹100 ${name} recharge at ${at}. "Minus my commission" is OFF, so the provider balance goes down the full ₹100.`;
  };
  box.addEventListener('input', example); box.addEventListener('change', example); example();
  box.querySelector('#lapusave').onclick = async (e) => {
    const er = box.querySelector('#lapuer'); er.textContent = ''; e.target.disabled = true;
    try { const r = await api('/provider/commission', { body: { rates: rows() } }); toast(r.changed.length ? 'Saved ✓' : 'No change'); d.lapu_operators = r.lapu_operators; }
    catch (err) { er.textContent = err.message; }
    e.target.disabled = false;
  };
}
function provSheet(kind, after, d) {
  const set = kind === 'set';
  sheet(`<h3>${set ? 'Set current balance' : 'Top up'}</h3><p class="small muted" style="margin:0 0 6px">${set ? 'Type the balance your Lapu / retailer app shows now. The difference is recorded as a correction.' : 'Money you added to your Lapu / wholesale balance.'}</p>
    <label class="f" for="pa">${set ? 'Current balance (₹)' : 'Amount (₹)'}</label><input class="in" id="pa" inputmode="decimal" ${set && d.started ? `value="${(d.balance / 100).toFixed(2).replace(/\.00$/, '')}"` : ''}>
    ${set ? '' : `<label class="f" for="pd">Date</label><input class="in" type="date" id="pd" value="${istToday()}">`}
    <label class="f" for="pn">Note</label><input class="in" id="pn" maxlength="120" placeholder="${set ? 'e.g. Checked in Lapu app' : 'e.g. Paid distributor by UPI'}">
    <div class="err" id="er"></div><button class="btn big ${set ? '' : 'ok'}" id="go" style="margin-top:14px">Save</button><button class="btn ghost" data-close style="margin-top:8px">Cancel</button>`, (el) => {
    el.querySelector('#go').onclick = async (e) => { e.target.disabled = true;
      const body = set ? { balance: el.querySelector('#pa').value, note: el.querySelector('#pn').value } : { amount: el.querySelector('#pa').value, date: el.querySelector('#pd').value, note: el.querySelector('#pn').value };
      try { await api(set ? '/provider/set' : '/provider/topup', { body }); closeSheet(); toast('Saved ✓'); after(); } catch (err) { el.querySelector('#er').textContent = err.message; e.target.disabled = false; } };
  });
}

// ---------------------------------------------------------------- daily closing report (Excel + print / PDF)
async function viewCloseday(v) {
  const qd = /[?&]date=(\d{4}-\d{2}-\d{2})/.exec(location.hash); const date = qd ? qd[1] : istToday();
  const { report: R } = await api('/closeday?date=' + date); const P = R.provider;
  const line = (k, val, cls = '') => `<tr><td>${k}</td><td class="right ${cls}"><b>${val}</b></td></tr>`;
  v.innerHTML = `<div class="noprint"><a class="small" href="#/income">← Income</a><h2 class="t">Close day</h2>
    <div class="grid2"><input class="in" type="date" id="cd" value="${esc(date)}" max="${istToday()}"><button class="btn ghost" id="cdgo">Show</button></div></div>
    <div class="card report" id="rep"><div class="rhead"><img src="/logo-h.svg" alt="${esc(R.shop || 'B Pay')}" height="34" class="rlogo"><b class="sr">${esc(R.shop || 'B Pay')}</b><span>Daily closing report · <b>${esc(R.date)}</b></span></div>
      <div class="net ${R.net < 0 ? 'neg' : ''}"><span>NET FOR THE DAY</span><b>${rs(R.net)}</b><span>= commission − cashback + other income − expenses</span></div>
      <table class="tbl"><tbody>
        ${line('Requests done', R.done.count)}${line('Requests rejected', R.rejected.count)}${R.pending_from_this_day ? line('Still pending (made this day)', R.pending_from_this_day) : ''}
        ${line('Volume (done)', rs(R.done.volume))}${line('Rejected volume', rs(R.rejected.volume))}
        ${line('Commission earned (+)', rs(R.done.earned), 'pos')}${line('Cashback given (−)', rs(R.done.cashback), 'negc')}
        ${line('Other income (+)', rs(R.other_income), 'pos')}${line('Expenses (−)', rs(R.expenses), 'negc')}${line('Net', rs(R.net), R.net < 0 ? 'negc' : 'pos')}
        ${line('Provider balance change', P.tracked ? (P.change >= 0 ? '+' : '') + rs(P.change) : 'not tracked', P.change < 0 ? 'negc' : '')}
        ${P.tracked ? `<tr><td class="small muted" colspan="2">Top-ups ${rs(P.topups)} · recharges done ${rs(P.done_deductions)} · corrections ${rs(P.corrections)}${P.opening_entered !== null ? ` · opening balance entered ${rs(P.opening_entered)}` : ''} · balance now ${rs(P.balance_now)}</td></tr>` : ''}
      </tbody></table>
      ${R.operators.length ? `<b class="sub">By operator</b><table class="tbl"><thead><tr><th>Operator</th><th class="right">Done</th><th class="right">Volume</th><th class="right">Earned</th><th class="right">Cashback</th></tr></thead><tbody>${R.operators.map((o) => `<tr><td>${esc(o.name)}</td><td class="right">${o.n}</td><td class="right">${rs(o.vol)}</td><td class="right">${rs(o.earned)}</td><td class="right">${rs(o.cb)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${R.done_list.length ? `<b class="sub">Done (${R.done_list.length})</b><table class="tbl"><thead><tr><th>Number</th><th>Operator</th><th class="right">Amount</th><th class="right">Earned</th></tr></thead><tbody>${R.done_list.map((r) => `<tr><td class="mono">${esc(r.account)}</td><td>${esc(r.operator_name || r.service_name)}</td><td class="right">${rs(r.amount)}</td><td class="right">${rs(r.earned)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${R.rejected_list.length ? `<b class="sub">Rejected (${R.rejected_list.length})</b><table class="tbl"><thead><tr><th>Number</th><th>Reason</th><th class="right">Amount</th></tr></thead><tbody>${R.rejected_list.map((r) => `<tr><td class="mono">${esc(r.account)}</td><td>${esc(r.reason || '')}</td><td class="right">${rs(r.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${R.entries.length ? `<b class="sub">Other income / expenses</b><table class="tbl"><tbody>${R.entries.map((e) => `<tr><td>${esc(e.note)}</td><td class="right ${e.kind === 'income' ? 'pos' : 'negc'}">${e.kind === 'income' ? '+' : '−'}${rs(e.amount)}</td></tr>`).join('')}</tbody></table>` : ''}
      <p class="tiny muted">Made ${esc(new Date(R.generated_at).toLocaleString('en-IN'))} · amounts in ₹ · days are India time</p></div>
    <div class="grid2 noprint"><a class="btn ghost" href="/admin/api/backup/csv/closeday?date=${esc(date)}">${ic('download')}Excel</a><button class="btn" id="pr">${ic('print')}Print / PDF</button></div>`;
  v.querySelector('#cdgo').onclick = () => { location.hash = '#/closeday?date=' + v.querySelector('#cd').value; };
  v.querySelector('#pr').onclick = async () => { try { await api('/closeday/print', { body: { date } }); } catch (_) {} window.print(); };
}

// ---------------------------------------------------------------- support tickets
const TST = { open: 'Open', replied: 'Replied', closed: 'Closed' };
const tchip = (s) => `<span class="chip tk-${esc(s)}">${esc(TST[s] || s)}</span>`;
let supportFilter = 'open';
async function viewSupport(v) {
  const d = await api('/tickets?status=' + supportFilter); setTickets(d.unread);
  v.innerHTML = `<h2 class="t">Support</h2>
    <div class="filters">${[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']].map(([k, t]) => `<button data-f="${k}" class="${supportFilter === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="list">${d.tickets.length ? d.tickets.map((t) => `<div class="row tkrow ${t.admin_unread ? 'unread' : ''}" data-t="${t.id}"><div class="av">${ic('chat').replace('<svg', '<svg width="18" height="18"')}</div>
      <div class="mid"><b>${t.admin_unread ? '<i class="dot"></i>' : ''}${esc(t.customer_name || 'Customer')} · ${esc(t.category_label)}</b><span>${esc(t.operator_name || t.service_name || '')} ${esc(t.account || '')} · ${rs(t.amount)} · ${ago(t.updated_at)}</span>
      <span class="tkmsg">${t.last_sender === 'admin' ? 'You: ' : ''}${esc(t.last_msg || '')}</span></div><div class="right">${tchip(t.status)}</div></div>`).join('') : `<div class="card empty">${ic('check')}<b>No ${supportFilter === 'all' ? '' : supportFilter + ' '}tickets.</b><br>Customers can report a problem from any request in their History.</div>`}</div>
    <a class="btn ghost" href="/admin/api/backup/csv/tickets" style="margin-top:12px">${ic('download')}All tickets (Excel)</a>`;
  v.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { supportFilter = b.dataset.f; viewSupport(v); });
  v.querySelectorAll('[data-t]').forEach((row) => row.onclick = () => ticketSheet(Number(row.dataset.t), () => viewSupport(v)));
}
async function ticketSheet(id, after) {
  let d; try { d = await api('/tickets/' + id); } catch (e) { toast(e.message); return; }
  const t = d.ticket, r = d.request || {}, cu = d.customer || {};
  if (A.me && A.me.tickets_unread) refreshQueue(false);
  sheet(`<h3>${esc(t.category_label)} ${tchip(t.status)}</h3><p class="small muted" style="margin:0 0 8px">Ticket ${esc(t.ref)} · opened ${when(t.created_at)}</p>
    <div class="tkgrid"><div class="card" style="margin:0"><b class="small">Request</b>
      <div class="kv"><span>Customer</span><b>${esc(cu.name || '')} ${esc(cu.mobile || '')}</b></div><div class="kv"><span>Service</span><b>${esc(r.operator_name || '')} ${esc(r.service_name || '')}</b></div>
      <div class="kv"><span>Number / ID</span><b class="mono">${esc(r.account || '')}</b></div><div class="kv"><span>Amount</span><b>${rs(r.amount)}</b></div>
      <div class="kv"><span>Status</span><b>${r.status ? chip(r.status) : '—'}</b></div><div class="kv"><span>UTR</span><b class="mono">${esc(r.utr || '—')}</b></div>
      <div class="kv"><span>Ref</span><b class="mono">${esc(t.request_ref)}</b></div>${r.reason ? `<div class="kv"><span>Reason</span><b>${esc(r.reason)}</b></div>` : ''}
      <div class="kv"><span>Created</span><b>${r.created_at ? when(r.created_at) : '—'}</b></div></div>
    <div class="thread">${d.messages.map((m) => `<div class="msg ${m.sender === 'admin' ? 'me' : ''}"><div>${esc(m.body)}</div><span>${m.sender === 'admin' ? 'You' : esc(cu.name || 'Customer')} · ${when(m.created_at)}</span></div>`).join('')}</div></div>
    ${t.status === 'closed' ? `<div class="okbox">Closed ${when(t.closed_at)} by ${esc(t.closed_by || '')}</div>` : `<label class="f" for="tr">Reply (customer sees it in the app)</label><textarea class="in" id="tr" rows="3" maxlength="1000"></textarea><div class="small muted" id="trc">0 / 1000</div>
    <div class="err" id="er"></div><div class="grid2" style="margin-top:10px"><button class="btn" id="tsend">Send reply</button><button class="btn ok" id="tsc">Reply & close</button></div>
    <button class="btn bad" id="tcl" style="margin-top:8px">${ic('x')}Close ticket</button>`}
    ${r.id ? `<button class="btn ghost" id="twa" style="margin-top:8px">${ic('whatsapp')}WhatsApp the customer</button>` : ''}<button class="btn ghost" data-close style="margin-top:8px">Back</button>`, (el) => {
    const tr = el.querySelector('#tr');
    if (tr) {
      tr.oninput = () => { el.querySelector('#trc').textContent = tr.value.length + ' / 1000'; };
      const send = async (close, btn) => { btn.disabled = true; try { await api(`/tickets/${id}/reply`, { body: { message: tr.value, close } }); toast(close ? 'Replied and closed ✓' : 'Reply sent ✓'); closeSheet(); after(); } catch (e) { el.querySelector('#er').textContent = e.message; btn.disabled = false; } };
      el.querySelector('#tsend').onclick = (e) => send(false, e.target); el.querySelector('#tsc').onclick = (e) => send(true, e.target);
      el.querySelector('#tcl').onclick = async () => { if (!confirm('Close this ticket without a reply?')) return; try { await api(`/tickets/${id}/close`, { body: {} }); toast('Closed'); closeSheet(); after(); } catch (e) { el.querySelector('#er').textContent = e.message; } };
    }
    const tw = el.querySelector('#twa'); if (tw) tw.onclick = () => waFor(r);
  });
}

// ---------------------------------------------------------------- settings
const swRow = (k, title, desc, s, extra = '') => `<div class="setrow"><div class="mid"><b>${title}</b><span>${desc}</span></div><label class="sw"><input type="checkbox" data-k="${k}" ${s[k] === '1' ? 'checked' : ''} ${extra}><span></span></label></div>`;
async function viewSettings(v) {
  const { settings: s, backup: bkst } = await api('/settings');
  v.innerHTML = `<h2 class="t">Settings</h2>
    ${isOwner() ? `<a class="card tap lapulink" id="setlapu" href="#/lapu" data-go="#/lapu" role="button"><span class="lic" aria-hidden="true">💰</span><span class="grow"><b>My Lapu commission</b><span class="small muted">How much % you get from Lapu, per operator</span></span><i class="chev" aria-hidden="true" data-noi18n>›</i></a>` : ''}
    ${isOwner() ? `<a class="card tap lapulink ailink" id="setailink" href="#/aiset" data-go="#/aiset" role="button"><span class="lic" aria-hidden="true">🤖</span><span class="grow"><b>AI brain (Gemini)</b><span class="small muted">Gemini key, daily limit, schedule, Facebook / Instagram</span></span><i class="chev" aria-hidden="true" data-noi18n>›</i></a>` : ''}
    ${isOwner() ? '<div class="card" id="setbk"><b>Backup</b><div class="empty">Loading…</div></div>' : ''}
    ${isOwner() ? '<div class="card" id="setbp"><b>BharatPe auto-check</b><div class="empty">Loading…</div></div>' : ''}
    <div class="card" id="setal"><b>Alerts</b><p class="small muted" style="margin:4px 0 8px">For this phone. Pending shows this only when something needs fixing.</p>
      <div class="fixal" id="fixal" data-always="1"></div>${isOwner() ? `<button class="btn ghost" id="ptest" style="margin-top:12px">${ic('bell')}Send test alert</button>` : ''}</div>
    <div class="card"><b>Payment (UPI)</b>
      <div class="grid2"><div><label class="f" for="upi_id">UPI ID</label><input class="in" id="upi_id" value="${esc(s.upi_id)}" placeholder="name@bank"></div><div><label class="f" for="upi_name">Payee name</label><input class="in" id="upi_name" value="${esc(s.upi_name)}" maxlength="80"></div></div>
      <label class="f">QR image ${s.upi_qr ? '<span class="chip st-success">uploaded</span>' : '<span class="chip st-pending">not uploaded — a QR is made from your UPI ID</span>'}</label>
      <input type="file" id="qrf" accept="image/png,image/jpeg,image/webp" class="in"> ${s.upi_qr ? '<button class="mini" id="qrdel" style="margin-top:6px">Remove uploaded QR</button>' : ''}
      <label class="f" for="custom_pay_link">Custom payment link (optional, https://)</label><input class="in" id="custom_pay_link" value="${esc(s.custom_pay_link)}" placeholder="https://…">
      <div style="margin-top:8px">${swRow('pay_upi_link', 'Show "Pay with UPI" button', 'Opens the customer\'s UPI app with amount filled', s)}${swRow('pay_qr', 'Show QR code', 'Your uploaded QR, or one made from the UPI ID with amount', s)}${swRow('pay_copy_upi', 'Show "Copy UPI ID"', 'Customer copies your UPI ID', s)}${swRow('pay_custom_link', 'Show custom payment link', 'Button opens the link above', s)}</div></div>
    <div class="card"><b>Shop</b>
      <div class="grid2"><div><label class="f" for="shop_name">Shop name</label><input class="in" id="shop_name" value="${esc(s.shop_name)}" maxlength="80"></div><div><label class="f" for="app_name">App name</label><input class="in" id="app_name" value="${esc(s.app_name)}" maxlength="80"></div></div>
      <div class="grid2"><div><label class="f" for="support_whatsapp">Support WhatsApp</label><input class="in" id="support_whatsapp" value="${esc(s.support_whatsapp)}" inputmode="numeric" maxlength="10"></div><div><label class="f" for="support_phone">Support phone</label><input class="in" id="support_phone" value="${esc(s.support_phone)}" inputmode="numeric" maxlength="10"></div></div>
      <label class="f" for="announcement">Announcement strip (empty = hidden)</label><input class="in" id="announcement" value="${esc(s.announcement)}" maxlength="200">
      <div style="margin-top:8px">${swRow('shop_closed', 'Shop closed', 'When on, customers cannot submit new requests', s)}</div>
      <label class="f" for="closed_message">Closed message</label><input class="in" id="closed_message" value="${esc(s.closed_message)}" maxlength="80">
      <div class="grid2"><div><label class="f" for="min_amount">Min amount (₹)</label><input class="in" id="min_amount" value="${esc(s.min_amount)}" inputmode="decimal"></div><div><label class="f" for="max_amount">Max amount (₹)</label><input class="in" id="max_amount" value="${esc(s.max_amount)}" inputmode="decimal"></div></div></div>
    <div class="card"><b>Wallet</b>${swRow('allow_wallet_use', 'Allow wallet use', 'Customers can use cashback toward a payment (held until Done)', s)}
      ${swRow('add_money_enabled', 'Add money (top-up)', 'OFF = wallet is cashback only. ON = customers can add money by UPI + UTR', s)}
      <div class="grid2"><div><label class="f" for="min_add">Min add (₹)</label><input class="in" id="min_add" value="${esc(s.min_add)}"></div><div><label class="f" for="max_add">Max add (₹)</label><input class="in" id="max_add" value="${esc(s.max_add)}"></div></div></div>
    <div class="card" id="tpls"><b>Message templates (WhatsApp)</b><p class="small muted" style="margin:4px 0 0">After Done or Reject you get a "Send on WhatsApp" button with this text filled in. Tap a word to add it:</p>
      <div class="phs">${['name', 'service', 'amount', 'number', 'utr', 'reason', 'ref', 'shop', 'cashback'].map((p) => `<button type="button" data-ph="{${p}}">{${p}}</button>`).join('')}</div>
      ${[['tpl_done', 'Done'], ['tpl_rejected', 'Rejected'], ['tpl_custom', 'Custom']].map(([k, t]) => `<label class="f" for="${k}">${t}</label><textarea class="in" id="${k}" rows="4" maxlength="1000">${esc(s[k])}</textarea>`).join('')}</div>
    <div class="err" id="er"></div><button class="btn big" id="save">Save settings</button>`;
  const body = {}; let lastTa = v.querySelector('#tpl_done');
  v.querySelectorAll('#tpls textarea').forEach((ta) => ta.onfocus = () => { lastTa = ta; });
  v.querySelectorAll('[data-ph]').forEach((b) => b.onclick = () => { const ta = lastTa; const s0 = ta.selectionStart ?? ta.value.length, e0 = ta.selectionEnd ?? ta.value.length; ta.value = ta.value.slice(0, s0) + b.dataset.ph + ta.value.slice(e0); ta.focus(); ta.selectionStart = ta.selectionEnd = s0 + b.dataset.ph.length; });
  v.querySelectorAll('[data-k]').forEach((cb) => cb.onchange = () => { body[cb.dataset.k] = cb.checked; if (cb.dataset.k === 'add_money_enabled' && cb.checked && !confirm('Turn ON add money? Customers will be able to put money in the wallet (you hold their money).')) { cb.checked = false; delete body.add_money_enabled; } });
  v.querySelector('#qrf').onchange = (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 600000) { toast('Image too big (max 600 KB)'); e.target.value = ''; return; } const r = new FileReader(); r.onload = () => { body.upi_qr = r.result; toast('QR ready — tap Save'); }; r.readAsDataURL(f); };
  const qd = v.querySelector('#qrdel'); if (qd) qd.onclick = () => { body.upi_qr = ''; toast('QR will be removed — tap Save'); };
  if (isOwner()) settingsBackupBox(v.querySelector('#setbk'), bkst);
  if (isOwner()) bpBox(v.querySelector('#setbp'));
  paintFixCard(); { const pt = v.querySelector('#ptest'); if (pt) pt.onclick = () => testPush(pt); }
  v.querySelector('#save').onclick = async (e) => {
    for (const k of ['upi_id', 'upi_name', 'custom_pay_link', 'shop_name', 'app_name', 'support_whatsapp', 'support_phone', 'announcement', 'closed_message', 'min_amount', 'max_amount', 'min_add', 'max_add', 'tpl_done', 'tpl_rejected', 'tpl_custom']) body[k] = v.querySelector('#' + k).value;
    e.target.disabled = true; v.querySelector('#er').textContent = '';
    try { const r = await api('/settings', { body }); toast(r.changed.length ? 'Saved ✓' : 'No changes'); viewSettings(v); } catch (err) { v.querySelector('#er').textContent = err.message; e.target.disabled = false; }
  };
}
// v13: BharatPe auto-check (owner only). The token is write-only: the server only ever says "saved" + its last 4 characters.
const BP_HELP_EN = `<ol class="small bphelp"><li>On a PC, open the BharatPe merchant web dashboard in Chrome (for example enterprise.bharatpe.in) and log in.</li><li>Press <b>F12</b> and open the <b>Network</b> tab.</li><li>Open the <b>Transactions</b> page (or reload it).</li><li>In the list, click the request named <b>transactions</b> (from payments-tesseract.bharatpe.in).</li><li>Under <b>Request Headers</b>, copy the value of <b>token</b> and paste it in Token below.</li><li>In the same request URL, copy the number after <b>merchantId=</b> and paste it in Merchant ID.</li><li>Save → Test → turn ON.</li></ol><p class="small muted">The token stops working after a few days. B Pay then alerts you; just repeat these steps. Never send the token to anyone.</p>`;
const BP_HELP_BN = `<ol class="small bphelp" lang="bn"><li>পিসিতে Chrome-এ BharatPe মার্চেন্ট ওয়েব ড্যাশবোর্ড (যেমন enterprise.bharatpe.in) খুলে লগইন করুন।</li><li>কীবোর্ডে <b>F12</b> চাপুন, তারপর <b>Network</b> ট্যাব খুলুন।</li><li><b>Transactions</b> পেজটি খুলুন (বা রিলোড করুন)।</li><li>তালিকায় payments-tesseract.bharatpe.in-এর <b>transactions</b> নামের রিকোয়েস্টে ক্লিক করুন।</li><li><b>Request Headers</b>-এ <b>token</b>-এর মান কপি করে নিচের Token ঘরে পেস্ট করুন।</li><li>একই রিকোয়েস্টের URL-এ <b>merchantId=</b> এর পরের সংখ্যাটি কপি করে Merchant ID ঘরে দিন।</li><li>Save → Test → চালু (ON) করুন।</li></ol><p class="small muted" lang="bn">কয়েক দিন পর টোকেন বাতিল হয়ে যায়। তখন B Pay আপনাকে জানাবে, আবার এই ধাপগুলো করুন। টোকেন কাউকে পাঠাবেন না।</p>`;
const BP_HELP_HI = `<ol class="small bphelp" lang="hi"><li>PC पर Chrome में BharatPe मर्चेंट वेब डैशबोर्ड (जैसे enterprise.bharatpe.in) खोलकर लॉगिन करें।</li><li>कीबोर्ड पर <b>F12</b> दबाएँ, फिर <b>Network</b> टैब खोलें।</li><li><b>Transactions</b> पेज खोलें (या रीलोड करें)।</li><li>लिस्ट में payments-tesseract.bharatpe.in की <b>transactions</b> नाम वाली रिक्वेस्ट पर क्लिक करें।</li><li><b>Request Headers</b> में <b>token</b> की वैल्यू कॉपी करके नीचे Token वाले खाने में पेस्ट करें।</li><li>उसी रिक्वेस्ट के URL में <b>merchantId=</b> के बाद वाला नंबर कॉपी करके Merchant ID में डालें।</li><li>Save → Test → चालू (ON) करें।</li></ol><p class="small muted" lang="hi">कुछ दिनों बाद टोकन काम करना बंद कर देता है। तब B Pay आपको बताएगा, बस ये स्टेप फिर से करें। टोकन किसी को न भेजें।</p>`;
// the help in the chosen language (whole sentences, so it reads naturally)
const bpHelp = () => `<div data-noi18n>${BPL.lang === 'bn' ? BP_HELP_BN : BPL.lang === 'hi' ? BP_HELP_HI : BP_HELP_EN}</div>`;
async function bpBox(box) {
  if (!box) return;
  let d; try { d = (await api('/bharatpe')).bharatpe; } catch (e) { box.innerHTML = `<b>BharatPe auto-check</b><div class="warnbox">${esc(e.message)}</div>`; return; }
  const st = d.state === 'expired' ? `<div class="warnbox"><b>BharatPe token expired</b> ${d.state_at ? '(' + when(d.state_at) + ')' : ''}. Checks are paused and every UTR is manual. Paste a new token and Save.</div>`
    : d.state === 'error' ? `<div class="warnbox">Last check could not reach BharatPe ${d.state_at ? '(' + when(d.state_at) + ')' : ''}. UTRs fall back to manual.</div>`
    : d.state === 'ok' && d.enabled ? '<div class="okbox">Working. New UTRs are checked automatically.</div>' : '';
  const lt = d.last_test ? `<div class="small muted">Last test: <b>${d.last_test.result === 'ok' ? 'OK' : d.last_test.result === 'expired' ? 'Expired or invalid' : 'Error'}</b>${d.last_test.result === 'ok' ? ` · ${d.last_test.count} transactions` : ''} · ${when(d.last_test.at)}</div>` : '';
  box.innerHTML = `<b>BharatPe auto-check</b><p class="small muted" style="margin:4px 0 8px">When ON, every UTR a customer submits is looked up in your BharatPe payments (last 2 days, same UTR + same amount). Found = recharge shows <b>"Payment verified ✓"</b> (you still press Done after recharging); add-money is approved by itself. Not found or any problem = manual, like today.</p>
    ${st}
    <div class="setrow"><div class="mid"><b>Auto-check</b><span>${d.enabled ? 'ON' : 'OFF'}${d.token_saved && d.merchant_id ? '' : ' · save Merchant ID + token first'}</span></div><label class="sw"><input type="checkbox" id="bpen" ${d.enabled ? 'checked' : ''} ${d.token_saved && d.merchant_id ? '' : 'disabled'}><span></span></label></div>
    <label class="f" for="bpmid">Merchant ID</label><input class="in" id="bpmid" value="${esc(d.merchant_id)}" maxlength="40" autocomplete="off" inputmode="text" placeholder="the number after merchantId=">
    <label class="f" for="bptok">Token ${d.token_saved ? `<span class="chip st-success">saved · …${esc(d.token_last4)}</span>` : '<span class="chip st-pending">not saved</span>'}</label>
    <input class="in mono" id="bptok" type="password" value="" autocomplete="new-password" spellcheck="false" placeholder="${d.token_saved ? 'paste a new token to replace it' : 'paste the token here'}">
    <div class="err" id="bper"></div>
    <div class="grid2" style="margin-top:8px"><button class="btn ghost" id="bptest" ${d.token_saved && d.merchant_id ? '' : 'disabled'}>Test</button><button class="btn" id="bpsave">Save</button></div>
    <div id="bpres" class="small" style="margin-top:6px"></div>${lt}
    <details class="bpdet" style="margin-top:10px"><summary><b>How to copy the token (PC)</b></summary>${bpHelp()}</details>`;
  const er = box.querySelector('#bper');
  box.querySelector('#bpsave').onclick = async (e) => {
    const body = { merchant_id: box.querySelector('#bpmid').value }; const tok = box.querySelector('#bptok').value.trim(); if (tok) body.token = tok;
    e.target.disabled = true; er.textContent = '';
    try { const r = await api('/bharatpe', { body }); box.querySelector('#bptok').value = ''; toast(r.changed.length ? 'Saved ✓' : 'No changes'); bpBox(box); } catch (err) { er.textContent = err.message; e.target.disabled = false; }
  };
  box.querySelector('#bptest').onclick = async (e) => {
    e.target.disabled = true; const out = box.querySelector('#bpres'); out.textContent = 'Testing…';
    try { const r = await api('/bharatpe/test', { body: {} }); out.innerHTML = r.result === 'ok' ? `<b style="color:var(--ok)">OK</b> · ${r.count} transactions (last 2 days)` : r.result === 'expired' ? '<b style="color:var(--bad)">Expired or invalid</b> · paste a new token' : '<b style="color:var(--bad)">Error</b> · could not reach BharatPe, try again later'; }
    catch (err) { out.textContent = err.message; }
    e.target.disabled = false;
  };
  box.querySelector('#bpen').onchange = async (e) => {
    const en = e.target.checked;
    if (en && !confirm('Turn ON BharatPe auto-check? Add-money with a matching BharatPe payment will be approved automatically. Recharges are only marked "Payment verified"; you still press Done.')) { e.target.checked = false; return; }
    try { await api('/bharatpe/toggle', { body: { enabled: en } }); toast(en ? 'Auto-check ON' : 'Auto-check OFF'); bpBox(box); } catch (err) { e.target.checked = !en; er.textContent = err.message; }
  };
}
async function viewSecurity(v) {
  const { settings: s, session_method, session_remembered } = await api('/settings');
  const g = session_method === 'google';
  const fbSet = !!(s.firebase_api_key && s.firebase_auth_domain && s.firebase_project_id && s.firebase_app_id);
  const fld = (k, label, ph) => `<label class="f" for="${k}">${label}</label><input class="in mono" id="${k}" value="${esc(s[k])}" placeholder="${ph}" autocomplete="off" spellcheck="false">`;
  v.innerHTML = `<h2 class="t">Login & security</h2>
    <div class="card"><b>This session</b><p class="small muted" style="margin:4px 0 0">Signed in with <b>${{ google: 'Google via Firebase (' + esc(A.me.admin.email) + ')', password: 'admin password', maint: 'temporary maintenance key' }[session_method] || esc(session_method)}</b>. Owner, manager and staff sessions end 8 hours after sign-in, or after 1 hour without use (checked by the server on every request). Phone alerts keep working after that until you log out.</p></div>
    <div class="card" id="devbox"><b>Signed-in devices</b><div class="empty">Loading…</div></div>
    <div class="card" id="staffbox"><b>Staff</b><div class="empty">Loading…</div></div>
    <div class="card" id="bkeybox"><b>Backup key for Tab</b><div class="empty">Loading…</div></div>
    <div class="card"><b>Firebase sign-in (Google + phone OTP)</b><p class="small muted" style="margin:4px 0 0">From Firebase console → Project settings → Your apps → Web app config. These values are not secret.</p>
      ${fld('firebase_api_key', 'apiKey', 'AIza…')}${fld('firebase_auth_domain', 'authDomain', 'your-project.firebaseapp.com')}
      <div class="grid2"><div>${fld('firebase_project_id', 'projectId', 'your-project')}</div><div>${fld('firebase_app_id', 'appId', '1:123…:web:abc…')}</div></div>
      <button class="btn sm" id="fsave" style="margin-top:10px">Save Firebase settings</button><div class="err" id="fer"></div>
      ${s.firebase_builtin === '1' ? '<p class="small muted" style="margin:8px 0 0">Using the built-in config for your Firebase project <b>bagbul-shops</b>. Saving different values here overrides it.</p>' : ''}
      ${fbSet ? '<div class="okbox">"Continue with Google" is live on the login and staff pages. Only bagbulshops@gmail.com (Google sign-in, verified email) becomes admin; everyone else is a customer.</div>' : '<div class="warnbox">Not set yet — customers use mobile + password, and you use the admin password.</div>'}</div>
    <div class="card"><b>Switches</b>
      ${swRow('phone_otp_enabled', 'Phone OTP login', fbSet ? 'Turn on only after enabling the Phone provider and the Blaze plan in Firebase (SMS is charged)' : 'Set up Firebase first', s, fbSet ? '' : 'disabled')}
      ${swRow('customer_password_login', 'Allow customer password login', fbSet ? 'Mobile + password login and sign-up for customers. Turn off to allow Google sign-in only (password sessions end at once).' : 'Needed until Google (Firebase) sign-in is set up', s, fbSet ? '' : 'disabled')}
      ${swRow('admin_password_login_disabled', 'Disable admin password login', g ? 'Only Google sign-in as bagbulshops@gmail.com will open the admin' : 'Sign in with Google as bagbulshops@gmail.com (on /staff-login) to change this', s, g && fbSet ? '' : 'disabled')}
      <div class="err" id="ser"></div></div>
    ${session_method === 'password' ? `<div class="card"><b>Change admin password</b><p class="small muted" style="margin:4px 0 0">At least 12 characters. Other admin sessions are signed out.</p>
      <label class="f" for="cur">Current password</label><input class="in" type="password" id="cur" autocomplete="current-password"><label class="f" for="nx">New password</label><input class="in" type="password" id="nx" autocomplete="new-password" minlength="12">
      <label class="f" for="nx2">New password again</label><input class="in" type="password" id="nx2" autocomplete="new-password"><div class="err" id="per"></div><button class="btn sm" id="pgo" style="margin-top:10px">Change password</button></div>` : ''}
    <div class="card"><b>Rules in force</b><ul class="small muted" style="margin:6px 0 0;padding-left:18px"><li>5 wrong admin passwords lock admin password login for 15 min (per account and per IP); each new lock doubles, up to 24 h.</li><li>Every login attempt and admin action is in the audit log.</li><li>/admin shows nothing (plain "Not found") unless you are signed in as admin.</li></ul></div>
    <button class="btn ghost" id="lo">${ic('logout')}Log out</button>`;
  v.querySelector('#fsave').onclick = async () => { const body = {}; for (const k of ['firebase_api_key', 'firebase_auth_domain', 'firebase_project_id', 'firebase_app_id']) body[k] = v.querySelector('#' + k).value.trim();
    try { await api('/security', { body }); toast('Saved ✓'); A.me = await api('/me'); viewSecurity(v); } catch (e) { v.querySelector('#fer').textContent = e.message; } };
  v.querySelectorAll('[data-k]').forEach((cb) => cb.onchange = async () => {
    const k = cb.dataset.k; if (k === 'admin_password_login_disabled' && cb.checked && !confirm('Disable admin password login? After this only Google sign-in as bagbulshops@gmail.com opens the admin.')) { cb.checked = false; return; }
    try { await api('/security', { body: { [k]: cb.checked } }); toast('Saved ✓'); } catch (e) { cb.checked = !cb.checked; v.querySelector('#ser').textContent = e.message; }
  });
  const pgo = v.querySelector('#pgo'); if (pgo) pgo.onclick = async () => { const nx = v.querySelector('#nx').value; if (nx !== v.querySelector('#nx2').value) { v.querySelector('#per').textContent = 'New passwords do not match'; return; }
    try { await api('/password', { body: { current: v.querySelector('#cur').value, next: nx } }); toast('Password changed ✓'); viewSecurity(v); } catch (e) { v.querySelector('#per').textContent = e.message; } };
  v.querySelector('#lo').onclick = logout;
  devBox(v.querySelector('#devbox'));
  staffBox(v.querySelector('#staffbox'));
  bkeyBox(v.querySelector('#bkeybox'));
}
// Owner sign-ins on every device, and "Log out all devices" (owner only; signs out every other owner and staff session).
function uaName(ua) {
  const u = String(ua || ''); if (!u) return 'Unknown device';
  const os = /Android/i.test(u) ? 'Android' : /iPhone|iPad|iOS/i.test(u) ? 'iPhone' : /Windows/i.test(u) ? 'Windows' : /Mac OS X|Macintosh/i.test(u) ? 'Mac' : /Linux/i.test(u) ? 'Linux' : '';
  const br = /EdgA?\//.test(u) ? 'Edge' : /SamsungBrowser/i.test(u) ? 'Samsung Internet' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /FxiOS|Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' on ') || u.slice(0, 40);
}
async function devBox(box) {
  let d; try { d = await api('/sessions'); } catch (e) { box.innerHTML = `<b>Signed-in devices</b><div class="warnbox">${esc(e.message)}</div>`; return; }
  const how = { password: 'password', google: 'Google', maint: 'maintenance key' };
  const others = d.sessions.filter((x) => !x.current).length + (d.staff_sessions || 0);
  box.innerHTML = `<b>Signed-in devices</b><p class="small muted" style="margin:4px 0 8px">Owner sign-ins that are active now. Lost a phone? Tap "Log out all devices".</p>
    ${d.sessions.map((x) => `<div class="row" style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-top:1px solid var(--line,#eee)"><div style="min-width:0"><b>${esc(uaName(x.ua))}</b>${x.current ? ' <span class="small" style="color:var(--ok)">· this device</span>' : ''}
      <div class="small muted" style="word-break:break-word">${esc(x.ua || '')}</div><div class="small muted">Last seen ${when(x.last_seen)} · ${esc(how[x.method] || x.method)}</div></div>
      <div class="small" style="flex:none;text-align:right">Ends<br><b>${when(x.expires_at)}</b></div></div>`).join('') || '<div class="empty">No active sessions</div>'}
    ${d.staff_sessions ? `<div class="small muted" style="margin-top:6px">${d.staff_sessions} staff session${d.staff_sessions === 1 ? '' : 's'} also active.</div>` : ''}
    <button class="btn sm bad" id="loall" style="margin-top:10px" ${others ? '' : 'disabled'}>Log out all devices</button><div class="err" id="loer"></div>`;
  box.querySelector('#loall').onclick = async () => { if (!confirm('Log out all other devices? Every other owner and staff sign-in ends now. This phone stays signed in.')) return;
    try { const r = await api('/sessions/logout-all', { body: {} }); toast(`Logged out ${r.signed_out} other session${r.signed_out === 1 ? '' : 's'}`); devBox(box); } catch (e) { box.querySelector('#loer').textContent = e.message; } };
}
// Backup key for Tab (owner only): a key that can ONLY download the latest full backup (GET /api/backup-export).
async function bkeyBox(box, fresh) {
  let d; try { d = await api('/backup-key'); } catch (e) { box.innerHTML = `<b>Backup key for Tab</b><div class="warnbox">${esc(e.message)}</div>`; return; }
  const k = d.key;
  box.innerHTML = `<b>Backup key for Tab</b><p class="small muted" style="margin:4px 0 8px">A separate key that can only download the latest full backup, so Tab can send it to you on WhatsApp every week. It cannot log in, open the admin, or change anything. Every use is in the audit log with the IP.</p>
    <div class="small">Status: <b style="color:${k.on ? 'var(--ok)' : 'var(--bad)'}">${k.on ? 'On' : 'Off'}</b>${k.on ? ` · made ${when(k.created_at)} · last used <b>${k.last_used_at ? when(k.last_used_at) : 'never'}</b>${k.last_used_ip ? ' (IP ' + esc(k.last_used_ip) + ')' : ''}` : ''}</div>
    ${fresh ? `<div class="warnbox"><b>New key — shown only this once.</b> Copy it now; after you leave this page it can't be seen again.<div class="mono" style="word-break:break-all;margin:8px 0;font-size:13px">${esc(fresh)}</div><button class="btn sm" id="bkcopy">Copy key</button><p class="small" style="margin:8px 0 0">Address: <span class="mono">${esc(d.url)}</span><br>Header: <span class="mono">Authorization: Bearer &lt;key&gt;</span></p></div>` : ''}
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">${k.on ? '<button class="btn sm bad" id="bkoff">Turn off</button>' : ''}<button class="btn sm ghost" id="bknew">Make new key</button></div><div class="err" id="bker"></div>`;
  const cp = box.querySelector('#bkcopy'); if (cp) cp.onclick = () => copy(fresh, 'Key');
  const off = box.querySelector('#bkoff'); if (off) off.onclick = async () => { if (!confirm('Turn off the backup key? Tab will stop getting your weekly backup until you make a new key.')) return;
    try { await api('/backup-key/off', { body: {} }); toast('Backup key turned off'); bkeyBox(box); } catch (e) { box.querySelector('#bker').textContent = e.message; } };
  box.querySelector('#bknew').onclick = async () => { if (!confirm(k.on ? 'Make a new key? The old key stops working at once (Tab will need the new one).' : 'Make a new backup key?')) return;
    try { const r = await api('/backup-key/new', { body: { confirm: 'NEW' } }); toast('New key made'); bkeyBox(box, r.key); } catch (e) { box.querySelector('#bker').textContent = e.message; } };
}
// Staff accounts (owner only). Staff sign in with Google only; the server checks the email on every request.
async function staffBox(box) {
  const d = await api('/staff');
  box.innerHTML = `<b>Staff</b><p class="small muted" style="margin:4px 0 8px">Add a Gmail address. They sign in with Google on <b>/staff-login</b>. Their session ends 8 hours after sign-in or after 1 hour without use; turning someone off or removing them signs them out at once.${d.google_ready ? '' : ' <b>Google sign-in is not set up, so staff cannot sign in yet.</b>'}</p>
    <div class="list">${d.staff.length ? d.staff.map((s) => `<div class="row"><div class="mid"><b>${esc(s.email)} <span class="pc ${s.active ? '' : 'zero'}">${s.active ? (s.role === 'manager' ? 'Manager' : 'Staff') : 'OFF'}</span></b><span>${esc(s.name || '')}${s.last_login_at ? ' · last sign-in ' + when(s.last_login_at) : ' · never signed in'}${s.sessions ? ' · signed in now' : ''}</span></div>
      <select class="in sm" data-role="${s.id}" aria-label="Role"><option value="staff" ${s.role === 'staff' ? 'selected' : ''}>Staff</option><option value="manager" ${s.role === 'manager' ? 'selected' : ''}>Manager</option></select>
      <button class="mini" data-act="${s.id}">${s.active ? 'Turn off' : 'Turn on'}</button><button class="mini" data-rm="${s.id}">${ic('x')}</button></div>`).join('') : '<div class="empty">No staff yet.</div>'}</div>
    <div class="grid2" style="margin-top:10px"><div><label class="f" for="sem">Google email</label><input class="in" id="sem" type="email" placeholder="name@gmail.com" autocomplete="off"></div>
      <div><label class="f" for="srl">Role</label><select class="in" id="srl"><option value="staff">Staff</option><option value="manager">Manager</option></select></div></div>
    <label class="f" for="snm">Name (optional)</label><input class="in" id="snm" maxlength="60">
    <div class="err" id="ster"></div><button class="btn sm" id="sadd" style="margin-top:10px">Add staff</button>
    <details style="margin-top:12px"><summary class="small"><b>Who can do what</b></summary><table class="perm"><tr><th></th><th>Owner</th><th>Manager</th><th>Staff</th></tr>
      ${d.permissions.map((p) => `<tr><td>${esc(p[0])}</td>${p.slice(1).map((x) => `<td class="${x === 'yes' ? 'y' : 'n'}">${x === 'yes' ? '✓' : '—'}</td>`).join('')}</tr>`).join('')}</table></details>`;
  const re = () => staffBox(box);
  box.querySelector('#sadd').onclick = async () => { box.querySelector('#ster').textContent = '';
    try { await api('/staff', { body: { email: box.querySelector('#sem').value, role: box.querySelector('#srl').value, name: box.querySelector('#snm').value } }); toast('Staff added ✓'); re(); } catch (e) { box.querySelector('#ster').textContent = e.message; } };
  box.querySelectorAll('[data-role]').forEach((s) => s.onchange = async () => { try { await api('/staff/' + s.dataset.role, { body: { role: s.value } }); toast('Role changed — they sign in again'); re(); } catch (e) { toast(e.message); } });
  box.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => { const st = d.staff.find((x) => x.id === Number(b.dataset.act));
    if (st.active && !confirm('Turn off ' + st.email + '? They are signed out at once.')) return; try { await api('/staff/' + st.id, { body: { active: !st.active } }); toast(st.active ? 'Turned off — signed out' : 'Turned on'); re(); } catch (e) { toast(e.message); } });
  box.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => { const st = d.staff.find((x) => x.id === Number(b.dataset.rm));
    if (!confirm('Remove ' + st.email + ' from staff?')) return; try { await api('/staff/' + st.id + '/delete', { body: {} }); toast('Removed'); re(); } catch (e) { toast(e.message); } });
}

// ---------------------------------------------------------------- audit + backup
async function viewAudit(v, q = '', before = 0, append = false) {
  const d = await api(`/audit?q=${encodeURIComponent(q)}${before ? '&before=' + before : ''}`);
  const rows = d.entries.map((a) => `<div class="audit-row"><b>${esc(a.action)}</b> <span class="muted">· ${esc(a.target || '')}</span><br><span class="tiny muted">${when(a.at)} · ${esc(a.actor)} · IP ${esc(a.ip || '')}</span>${a.before || a.after ? `<code>${a.before ? 'before ' + esc(a.before) : ''}${a.before && a.after ? ' → ' : ''}${a.after ? 'after ' + esc(a.after) : ''}</code>` : ''}</div>`).join('');
  if (append) { v.querySelector('#al').insertAdjacentHTML('beforeend', rows); } else {
    v.innerHTML = `<h2 class="t">Audit log</h2><p class="small muted" style="margin-top:-6px">Every admin action and login attempt. It can't be edited or deleted.</p><div class="card" style="padding:10px"><input class="in" id="aq" placeholder="Filter: login, request.done, settings…" value="${esc(q)}"></div><div class="card" id="al">${rows || '<div class="empty">Nothing yet.</div>'}</div><button class="btn ghost" id="more">Load older</button>`;
    v.querySelector('#aq').onchange = (e) => viewAudit(v, e.target.value);
  }
  const last = d.entries[d.entries.length - 1]; const mb = v.querySelector('#more'); mb.hidden = d.entries.length < 100; if (last) mb.onclick = () => viewAudit(v, q, last.id, true);
}
async function viewBackup(v) {
  A.me = await api('/me'); const b = A.me.backup;
  const csv = [['customers', 'Customers'], ['requests', 'Requests (with commission & profit)'], ['wallet', 'Wallet history'], ['topups', 'Add-money requests'], ['cashbook', 'Income & expense entries'], ['income', 'Income by day (all time)'], ['rates', 'Rates per operator'], ['plans', 'Plans'], ['tickets', 'Support tickets'], ['provider', 'Provider balance history'], ['templates', 'Message templates'], ['audit', 'Audit log']];
  v.innerHTML = `<h2 class="t">Backup</h2>
    <div class="${b.due ? 'banner' : 'okbox'}" style="${b.due ? '' : 'display:block'}">${b.due ? ic('alert') : ''}<div class="grow">${b.last_full_backup_at ? `Last full backup: <b>${when(b.last_full_backup_at)}</b> (${b.days_since} days ago).` : '<b>No full backup downloaded yet.</b>'} Download one every week and keep it on your phone + Google Drive.</div></div>
    <div class="card" id="snapbox"><b>Weekly backups</b><div class="empty">Loading…</div></div>
    <div class="card"><b>Full backup (one file, all data)</b><p class="small muted" style="margin:4px 0 10px">Customers, wallets, requests, UTRs, top-ups, income entries, support tickets, provider balance history, services, rates, plans, offers, settings (incl. message templates) and the audit log. Admin password, sessions, the backup key, the Gemini key, Meta and BharatPe tokens and the phone-alert key are never included. <b>Customer passwords are included only as scrambled hashes</b> (needed so Restore keeps their logins); keep this file private.</p><a class="btn big" href="/admin/api/backup/full" id="full">${ic('download')}Download full backup</a>
      <p class="small muted" style="margin:12px 0 6px"><b>Shareable copy:</b> the same data without customer password hashes, to keep in Drive or send to an accountant. It cannot be used for Restore.</p><a class="btn ghost" href="/admin/api/backup/full?shareable=1" id="fullsh">${ic('download')}Download shareable backup (no passwords)</a></div>
    <div class="card"><b>Where backups are kept</b><p class="small muted" style="margin:4px 0 0">1) Weekly backups: made automatically every 7 days (or when you tap "Make backup now") and kept in this site's private file storage (the newest 8). 2) Tab downloads the newest one each week with your backup key and uploads it to your Google Drive folder "B Pay Backups" (once your Google account is connected to Tab). 3) Any time: the download buttons on this page, saved on your phone. The app itself sends no email.</p></div>
    <div class="card"><b>Excel files (one per section)</b><div class="list" style="margin-top:6px">${csv.map(([k, t]) => `<a class="row" href="/admin/api/backup/csv/${k}" style="color:inherit"><div class="mid"><b>${t}</b><span>.csv · opens in Excel</span></div>${ic('download').replace('<svg', '<svg width="20" height="20"')}</a>`).join('')}</div></div>
    <div class="card"><b>Restore from full backup</b><p class="small muted" style="margin:4px 0 0">Replaces customers, wallets, requests, tickets, provider history, plans, rates and settings with the file. Login/security settings and the audit log are kept. If anything in the file is wrong, nothing changes.</p>
      <input type="file" id="rf" accept="application/json,.json" class="in" style="margin-top:10px"><label class="f" for="rc">Type RESTORE to confirm</label><input class="in" id="rc" autocomplete="off"><div class="err" id="rer"></div><button class="btn bad" id="rgo" style="margin-top:10px">${ic('upload')}Restore</button></div>
    <div class="card"><b>Reset all data</b><p class="small muted" style="margin:4px 0 0">Deletes all customers, wallets, requests, top-ups, income entries, support tickets and provider balance history. Keeps admin, settings (incl. message templates), services, rates, plans, offers, the audit log and the weekly backups. Download a full backup first!</p>
      <label class="f" for="xc">Type DELETE ALL to confirm</label><input class="in" id="xc" autocomplete="off"><div class="err" id="xer"></div><button class="btn badfill" id="xgo" style="margin-top:10px">Reset all data</button></div>`;
  v.querySelector('#full').onclick = () => setTimeout(() => viewBackup(v), 2500);
  v.querySelector('#rgo').onclick = async () => {
    const f = v.querySelector('#rf').files[0]; const er = v.querySelector('#rer'); er.textContent = '';
    if (!f) { er.textContent = 'Choose the backup file'; return; } if (v.querySelector('#rc').value !== 'RESTORE') { er.textContent = 'Type RESTORE'; return; }
    let bk; try { bk = JSON.parse(await f.text()); } catch (_) { er.textContent = 'That file is not a backup'; return; }
    try { const r = await api('/restore', { body: { confirm: 'RESTORE', backup: bk } }); toast('Restored ✓ ' + (r.counts.customers || 0) + ' customers'); viewBackup(v); } catch (e) { er.textContent = e.message; }
  };
  v.querySelector('#xgo').onclick = async () => { const er = v.querySelector('#xer'); if (v.querySelector('#xc').value !== 'DELETE ALL') { er.textContent = 'Type DELETE ALL'; return; } if (!confirm('Really delete all customer data?')) return;
    try { await api('/reset', { body: { confirm: 'DELETE ALL' } }); toast('All data reset'); viewBackup(v); } catch (e) { er.textContent = e.message; } };
  snapBox(v.querySelector('#snapbox'), v);
}
// Weekly backups (owner only): full backups saved by the server every 7 days in separate file storage; newest 8 kept.
const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const SNAP_TRIG = { weekly: 'Automatic (weekly)', manual: 'Made by you', 'backup key': 'For Tab (backup key)' };
async function snapBox(box, v) {
  let d; try { d = await api('/backup/snapshots'); } catch (e) { box.innerHTML = `<b>Weekly backups</b><div class="warnbox">${esc(e.message)}</div>`; return; }
  const day = (s) => new Date(s.date_ist + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  box.innerHTML = `<b>Weekly backups</b><p class="small muted" style="margin:4px 0 8px">Every 7 days the app saves a full backup by itself, in separate file storage (not inside the database). The newest ${d.keep} are kept; older ones are deleted. Each one is the same file as "Download full backup".</p>
    <div class="small">${d.last_snapshot_at ? `Last: <b>${when(d.last_snapshot_at)}</b> · Next: <b>${when(d.next_due_at)}</b>` : '<b>No weekly backup yet.</b> The first one is made automatically.'}</div>
    ${d.last_fail ? `<div class="warnbox">Last automatic backup failed (${when(d.last_fail.at)}): ${esc(d.last_fail.error)}. It will try again by itself.</div>` : ''}
    <button class="btn sm" id="snapnow" style="margin:10px 0 4px">${ic('download')}Make backup now</button>
    <div class="list" id="snaplist">${d.snapshots.length ? d.snapshots.map((s) => `<div class="row" style="cursor:default"><div class="mid"><b>${esc(day(s))} · ${esc(s.time_ist)}</b><span>${kb(s.size)} · ${esc(SNAP_TRIG[s.trigger] || s.trigger || 'Backup')}</span></div>
      <a class="btn sm ghost" href="/admin/api/backup/snapshots/download?key=${encodeURIComponent(s.key)}">Download</a><a class="btn sm ghost" title="Shareable copy without customer password hashes" href="/admin/api/backup/snapshots/download?shareable=1&key=${encodeURIComponent(s.key)}">No-password copy</a><button class="btn sm bad" data-rs="${esc(s.key)}" data-day="${esc(day(s) + ' ' + s.time_ist)}">Restore</button></div>`).join('') : '<div class="empty">No backups yet.</div>'}</div>`;
  box.querySelector('#snapnow').onclick = async (e) => { e.target.disabled = true; try { const r = await api('/backup/snapshots', { body: {} }); toast('Backup saved ✓ ' + kb(r.snapshot.size)); snapBox(box, v); } catch (err) { toast(err.message); e.target.disabled = false; } };
  box.querySelectorAll('[data-rs]').forEach((b) => b.onclick = async () => {
    const typed = prompt(`Restore the backup of ${b.dataset.day}?\n\nThis replaces customers, wallets, requests, tickets, plans, rates and settings with that backup. Login/security settings and the audit log are kept.\n\nType RESTORE to confirm:`);
    if (typed === null) return; if (typed.trim() !== 'RESTORE') { toast('Type RESTORE to confirm'); return; }
    if (!confirm('Really replace all data with the backup of ' + b.dataset.day + '?')) return;
    try { const r = await api('/backup/snapshots/restore', { body: { key: b.dataset.rs, confirm: 'RESTORE' } }); toast('Restored ✓ ' + (r.counts.customers || 0) + ' customers'); viewBackup(v); } catch (err) { toast(err.message); }
  });
}
function viewMore(v) {
  v.innerHTML = `<h2 class="t">More</h2>${isOwner() ? '' : `<p class="small muted">Signed in as <b>${esc(A.me.admin.email)}</b> · ${esc(A.me.role === 'manager' ? 'Manager' : 'Staff')}</p>`}<div class="card menu">${moreFor().map(([k, i, t, d]) => `<a href="#/${k}" data-go="#/${k}"${k === 'lapu' ? ' class="hot"' : ''}><span class="ic">${ic(i)}</span><span>${t}<span class="d">${d}</span></span></a>`).join('')}<a href="#" id="lo"><span class="ic">${ic('logout')}</span><span>Log out<span class="d">End this admin session</span></span></a></div>`;
  v.querySelector('#lo').onclick = (e) => { e.preventDefault(); logout(); };
}

// ---------------------------------------------------------------- router + live polling
// ---------------------------------------------------------------- v20 AI Team (owner only; every action is re-checked on the server)
// Buttons on these screens carry data-act and open with the same capture-phase finger-tap handling as the v17 tiles (ACTS below).
const ACTS = {};
const AI_VIEWS = ['ai', 'aichat', 'aimkt', 'aisupport', 'aiset'];
// v21: the AI section lives in its own file (/admin/ai.js), loaded the first time the owner opens it (the build puts its content hash in the URL)
const AI_JS = '/admin/ai.js?v=__AI_JS_HASH__';
let aiLoading = null;
function aiLoad() {
  if (window.__bpAi) return Promise.resolve();
  if (!aiLoading) aiLoading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = AI_JS; s.onload = () => (window.__bpAi ? res() : rej(new Error('Could not load the AI section.'))); s.onerror = () => { aiLoading = null; s.remove(); rej(new Error('Could not load the AI section. Check the internet and try again.')); }; document.head.appendChild(s); });
  return aiLoading;
}
const aiScreen = (name) => async (v) => { await aiLoad(); return window.__bpAi[name](v); };
// v22: the Promo report lives in its own file (/admin/promo.js), loaded the first time it is opened
const PROMO_JS = '/admin/promo.js?v=__PROMO_JS_HASH__';
let promoLoading = null;
function promoLoad() {
  if (window.__bpPromo) return Promise.resolve();
  if (!promoLoading) promoLoading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = PROMO_JS; s.onload = () => (window.__bpPromo ? res() : rej(new Error('Could not load the Promo report.'))); s.onerror = () => { promoLoading = null; s.remove(); rej(new Error('Could not load the Promo report. Check the internet and try again.')); }; document.head.appendChild(s); });
  return promoLoading;
}
const viewPromo = async (v) => { await promoLoad(); return window.__bpPromo.viewPromo(v); };
const viewAi = aiScreen('viewAi'), viewAiChat = aiScreen('viewAiChat'), viewAiMkt = aiScreen('viewAiMkt'), viewAiSupport = aiScreen('viewAiSupport'), viewAiSet = aiScreen('viewAiSet');
const VIEWS = { ai: viewAi, aichat: viewAiChat, aimkt: viewAiMkt, aisupport: viewAiSupport, aiset: viewAiSet, pending: viewPending, home: viewHome, income: viewIncome, support: viewSupport, provider: viewProvider, lapu: viewLapu, closeday: viewCloseday, customers: viewCustomers, more: viewMore, stat: viewStat, requests: viewRequests, rates: viewRates, plans: viewPlans, offers: viewOffers, settings: viewSettings, security: viewSecurity, audit: viewAudit, backup: viewBackup, promo: viewPromo, deletes: viewDeletes };
const TITLES = { ai: 'AI Team', aichat: 'Talk to Arjun', aimkt: 'Marketing', aisupport: 'Support drafts', aiset: 'AI settings', pending: 'Pending', home: 'Dashboard', income: 'Income', support: 'Support', provider: 'Provider balance', lapu: 'My Lapu commission', closeday: 'Close day', customers: 'Customers', more: 'More', stat: 'Dashboard', requests: 'Requests', rates: 'Services & rates', plans: 'Plans', offers: 'Offers', settings: 'Settings', security: 'Login & security', audit: 'Audit log', backup: 'Backup', promo: 'Promo report', deletes: 'Delete requests' };
async function route() {
  const k = (location.hash.replace(/^#\/?/, '') || defaultView()).split('?')[0];
  A.view = VIEWS[k] && canView(k) ? k : defaultView(); closeSheet();
  document.querySelectorAll('[data-v]').forEach((a) => a.classList.toggle('on', a.dataset.v === A.view || (A.view === 'stat' && a.dataset.v === 'home') || (['provider', 'closeday'].includes(A.view) && a.dataset.v === 'income') || (AI_VIEWS.includes(A.view) && a.dataset.v === (a.closest('.bnav') ? 'home' : 'ai')) || (A.view !== 'pending' && !AI_VIEWS.includes(A.view) && !navFor().some((m) => m[0] === A.view) && MORE.some((m) => m[0] === A.view) && a.dataset.v === 'more' && a.closest('.bnav'))));
  document.getElementById('htitle').textContent = TITLES[A.view];
  const v = document.getElementById('view'); v.innerHTML = '<div class="empty">Loading…</div>'; window.scrollTo(0, 0);
  try { await VIEWS[A.view](v); } catch (e) { v.innerHTML = `<div class="card"><b>Could not load</b><p class="muted">${esc(e.message)}</p></div>`; }
}
async function boot() {
  A.sound = soundPref(); // the saved bell choice (ON stays ON after closing the app); the first tap unlocks the audio
  // v21 speed: on an owner's phone, start reading Home's numbers together with /me (one round trip instead of two)
  let ownerHint = false; try { ownerHint = localStorage.getItem('bp_owner') === '1'; } catch (_) {}
  const hk = location.hash.replace(/^#\/?/, '').split('?')[0]; if (ownerHint && (!hk || hk === 'home')) A.preDash = api0('/dashboard').catch(() => null);
  let staffHint = false; try { staffHint = localStorage.getItem('bp_owner') === '0'; } catch (_) {}
  if (hk === 'pending' || (!hk && staffHint)) A.preQ = api0('/queue').catch(() => null); // Pending's list, also read together with /me
  try { A.me = await api('/me'); } catch (e) { hideSplash(); return; }
  try { localStorage.setItem('bp_owner', isOwner() ? '1' : '0'); } catch (_) {}
  // v15: the language follows this admin account; a choice made just now (login screen) is saved to it instead
  // v21: English only (the language saved on the account is ignored)
  try { localStorage.setItem('bp_admin_dev', '1'); } catch (_) {} // the app icon opens "/"; this lets it come straight back here
  shell(); window.addEventListener('hashchange', route); await route(); hideSplash();
  if (A.view !== 'pending') refreshQueue(false); // v18: the app may open on Home; read the queue now so new-request sounds start from here, as before
  // v18: an alert tapped while the app is already open: the service worker asks this page to go to the alert's screen (e.g. Pending)
  try { if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => { const d = e.data || {}; if (d.type === 'bp-nav' && typeof d.hash === 'string' && /^#\/[a-z]+(\?[\w=&.-]*)?$/.test(d.hash)) { if (location.hash === d.hash) route(); else location.hash = d.hash; } }); } catch (_) {}
  if (A.sound && notifPerm() === 'granted') ensurePush(); // silent check: re-subscribe this phone if its alert subscription is missing or changed
  A.pollT = setInterval(() => { if (!document.hidden) refreshQueue(false); }, 8000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshQueue(false); paintFixCard(); } });
}
// v24: customers' "Delete my account / data" requests (owner only; the server refuses staff and managers).
async function viewDeletes(v) {
  const d = await api('/delete-requests');
  const st = { pending: 'Waiting', done: 'Deleted', rejected: 'Not done', cancelled: 'Cancelled by customer' };
  v.innerHTML = `<h2 class="t">Delete requests</h2><p class="small muted">A customer asked to delete their account. <b>Delete</b> removes their name, number, email, date of birth, Google link, password, saved numbers and your private note, and signs them out. Requests, UTRs, add-money, wallet history and tickets are kept for your accounts (shown as "Deleted customer #id"). The wallet must be ₹0 and nothing pending.</p>
    <div class="card"><div class="list">${d.requests.length ? d.requests.map((r) => `<div style="padding:12px 2px;border-bottom:1px solid rgba(0,0,0,.08)"><div><b>${esc(r.name || 'Customer #' + r.customer_id)} <span class="tiny muted">#${r.customer_id}</span></b>
      <div class="small muted">${esc(r.mobile || '')} · asked ${when(r.created_at)} · <b>${esc(st[r.status] || r.status)}</b>${r.done_at ? ' ' + when(r.done_at) : ''}</div>
      ${r.reason ? `<div class="small" style="margin-top:4px">“${esc(r.reason)}”</div>` : ''}
      ${r.status === 'pending' ? `<div class="tiny muted" style="margin-top:4px">Wallet ${rs(r.balance || 0)}${r.on_hold ? ' · on hold ' + rs(r.on_hold) : ''} · pending requests ${r.pending_requests} · pending add-money ${r.pending_topups}</div>` : ''}</div>
      ${r.status === 'pending' ? `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn sm bad" data-del="${r.id}">Delete</button><button class="btn sm ghost" data-rej="${r.id}">Don't delete</button></div>` : ''}</div>`).join('') : '<div class="empty">No delete requests.</div>'}</div></div>`;
  v.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    const typed = prompt('Delete this customer\'s personal data? This cannot be undone.\n\nType DELETE to confirm:'); if (typed === null) return;
    try { await api('/delete-requests/' + b.dataset.del + '/complete', { body: { confirm: typed } }); toast('Customer data deleted ✓'); viewDeletes(v); } catch (e) { toast(e.message); }
  });
  v.querySelectorAll('[data-rej]').forEach((b) => b.onclick = async () => {
    const note = prompt('Why not? (the customer sees this)'); if (note === null) return;
    try { await api('/delete-requests/' + b.dataset.rej + '/reject', { body: { note } }); toast('Marked as not done'); viewDeletes(v); } catch (e) { toast(e.message); }
  });
}

window.__bpAdm = { A, ACTS, api, busy, chip, copy, esc, ic, route, rs, sheet, ticketSheet, toast, when }; // v21: shared with the AI section file (ai.js)
boot();
})();
