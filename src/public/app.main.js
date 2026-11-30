
// Bagbul Pay customer app. Everything that matters is checked again on the server; this page only shows and asks.
(() => {
'use strict';
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (p) => '₹' + (Number(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const S = { config: null, me: null, draft: null };
const ICON = {
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  receipt: '<path d="M6 2.5h12v19l-3-2-3 2-3-2-3 2z"/><path d="M9 7.5h6M9 11h6M9 14.5h4"/>',
  dish: '<path d="M4 15a8 8 0 0 1 8-8"/><path d="M4 11a12 12 0 0 1 12-6"/><circle cx="17" cy="17" r="3"/><path d="M5 21l5-5"/>',
  bolt: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.2" r="1.1"/>',
  flame: '<path d="M12 2.5s6 5 6 11a6 6 0 0 1-12 0c0-3 2-5 2-5s0 3 2 3c0-4 2-9 2-9z"/>',
  drop: '<path d="M12 2.5s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 9.5 12 2.5 12 2.5z"/>',
  car: '<path d="M4 16.5V12l2-5h12l2 5v4.5"/><path d="M3 16.5h18v2H3z"/><circle cx="7.5" cy="13" r=".8"/><circle cx="16.5" cy="13" r=".8"/>',
  gift: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8S10.5 3.5 8 4.5 9 8 12 8zm0 0s1.5-4.5 4-3.5S15 8 12 8z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/>', card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/>',
  shield: '<path d="M12 2.5 4.5 5.5v6c0 5 3.5 8.5 7.5 10 4-1.5 7.5-5 7.5-10v-6z"/>', home: '<path d="M3 11 12 3.5 21 11"/><path d="M5.5 9.5V20h13V9.5"/>',
  wallet: '<rect x="2.5" y="5.5" width="19" height="14" rx="3"/><path d="M16 12.5h2.5"/><path d="M2.5 9h19"/>', history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5V14"/><circle cx="12" cy="17" r=".9"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  upi: '<path d="M7 4l6 8-6 8"/><path d="M12 4l6 8-6 8"/>', link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M9 9.5h5a2 2 0 0 1 0 4H9.5M9 9.5V7.5M14 13.5l-4 3"/>', megaphone: '<path d="M3 10v4l13 5V5z"/><path d="M16 9a3 3 0 0 1 0 6"/>',
  repeat: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>', logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>', download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>', whatsapp: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.8z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1c-1-.4-1.6-1-2-2l1-1-1-2z"/>', call: '<path d="M5 3.5h4l2 5-2.5 1.5a11 11 0 0 0 5.5 5.5L15.5 13l5 2v4a2 2 0 0 1-2 2A16.5 16.5 0 0 1 3 5.5a2 2 0 0 1 2-2z"/>',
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
  if (opts.body !== undefined) { init.method = opts.method || 'POST'; init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let res; try { res = await fetch(path, init); } catch (_) { throw new Error('No internet connection. Please try again.'); }
  let data = {}; try { data = await res.json(); } catch (_) {}
  if (res.status === 401 && !opts.allow401) { S.me = null; if (!location.hash.startsWith('#/login')) location.hash = '#/login'; throw new Error(data.error || 'Please log in'); }
  if (res.status === 403 && data.need_mobile) { if (S.me) S.me.need_mobile = true; setTimeout(() => viewAddMobile(), 0); const e = new Error(data.error || 'Please add your mobile number to continue.'); e.status = 403; e.needMobile = true; throw e; }
  if (!res.ok || data.ok === false) { const e = new Error(data.error || 'Something went wrong'); e.status = res.status; throw e; }
  return data;
}
let toastT; function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
async function copy(text, label) { try { await navigator.clipboard.writeText(text); toast((label || 'Copied') + ' ✓'); } catch (_) { const i = document.createElement('input'); i.value = text; document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); toast((label || 'Copied') + ' ✓'); } }
const svcByKey = (k) => S.config.services.find((s) => s.key === k);
const opsFor = (cat) => S.config.operators.filter((o) => o.category === cat);
const opName = (code) => (S.config.operators.find((o) => o.code === code) || {}).name || code;
const ago = (iso) => { const s = (Date.now() - Date.parse(iso)) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); };
const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const chip = (st) => `<span class="chipst st-${esc(st)}">${{ pending: 'Pending', success: 'Success', rejected: 'Rejected', approved: 'Added' }[st] || esc(st)}</span>`;
const initials = (name) => esc(String(name || '?').replace(/\(.*\)/, '').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());

function nav(active) {
  const a = (h, i, t, k) => `<a href="${h}" class="${active === k ? 'on' : ''}">${ic(i)}<span>${t}</span></a>`;
  return `<nav class="nav" aria-label="Main"><div>${a('#/', 'home', 'Home', 'home')}${a('#/history', 'history', 'History', 'history')}${a('#/wallet', 'wallet', 'Wallet', 'wallet')}${a('#/profile', 'user', 'Profile', 'profile')}</div></nav>`;
}
const backBar = (title, to = '#/') => `<div class="back"><a class="iconbtn" href="${to}" aria-label="Back">${ic('back')}</a><h1>${esc(title)}</h1></div>`;
function render(html) { $app.innerHTML = html; window.scrollTo(0, 0); hideSplash(); }

// ---------------------------------------------------------------- language (English / বাংলা / हिंदी)
// English is the source text. lang.js swaps every text on screen (and every error from the server) for the chosen
// language from i18n.js as it appears. Names, numbers and anything marked data-noi18n are never touched.
const tr = (s) => BPL.tr(s);
const confirmT = (msg) => window.confirm(msg); // lang.js translates native dialogs
function langBtn() { return BPL.switcher(); }
function applyLangAttr() { document.title = (S.config && S.config.app_name) || 'B Pay'; }
BPL.onChange(async (l) => {
  applyLangAttr();
  if (S.me) { try { await api('/api/lang', { body: { lang: l } }); S.me.lang = l; } catch (_) {} }
  route();
});
const setLang = (l) => BPL.set(l);
applyLangAttr();

// ---------------------------------------------------------------- "Download app" (customer Profile + login footer)
// Inside the installed Android app (TWA) the first page load carries an android-app:// referrer; remember it for the tab.
try { if (/^android-app:\/\//.test(document.referrer || '')) sessionStorage.setItem('bp_inapp', '1'); } catch (_) {}
// the B Pay app v1.1+ opens "/?bpay_app=2" (app build number), so the admin screen knows it can open the app's alert settings
try { const av = new URLSearchParams(location.search).get('bpay_app'); if (av && /^\d{1,3}$/.test(av)) { sessionStorage.setItem('bp_inapp', '1'); sessionStorage.setItem('bp_appv', av); } } catch (_) {}
const APK_URL = '/download/B-Pay.apk';
function isIOS() { const u = navigator.userAgent || ''; return /iPad|iPhone|iPod/.test(u) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function inInstalledApp() {
  try { if (sessionStorage.getItem('bp_inapp') === '1') return true; } catch (_) {}
  if (/^android-app:\/\//.test(document.referrer || '')) return true;
  if (navigator.standalone === true) return true;
  try { return ['standalone', 'fullscreen', 'minimal-ui'].some((d) => window.matchMedia('(display-mode: ' + d + ')').matches); } catch (_) { return false; }
}
function dlCardHtml() {
  if (inInstalledApp()) return `<b>Download app</b><div class="dlok">✓ App installed</div><div class="small muted">You are using the B Pay app.</div>`;
  if (isIOS()) return `<b>Download app</b><div class="small muted" style="margin-top:4px">On iPhone, add B Pay to your home screen:</div>
    <ol class="dlsteps"><li>Open this site in Safari</li><li>Tap the Share button</li><li>Tap “Add to Home Screen”</li></ol>`;
  return `<b>Download app</b>
    <a class="btn dlbtn" href="${APK_URL}" download="B-Pay.apk" id="dlapk">${ic('download')}Download B Pay app (Android)</a>
    <ol class="dlsteps"><li>Open the downloaded file</li><li>Allow “Install unknown apps”</li><li>If Play Protect warns, tap “More details → Install anyway”</li></ol>
    ${installEvt ? `<button type="button" class="btn ghost" id="dlpwa" style="margin-top:10px">Or install without download</button>` : ''}`;
}
function dlRefresh() {
  const box = document.getElementById('dlcard'); if (!box) return;
  box.innerHTML = dlCardHtml();
  const pw = document.getElementById('dlpwa');
  if (pw) pw.onclick = async () => { const ev = installEvt; if (!ev) return; installEvt = null; try { ev.prompt(); await ev.userChoice; } catch (_) {} dlRefresh(); };
}
window.addEventListener('appinstalled', () => dlRefresh());

// ---------------------------------------------------------------- install as an app (PWA)
if ('serviceWorker' in navigator) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
let installEvt = null;
const a2hsDismissed = () => { try { return localStorage.getItem('bp_a2hs') === '1'; } catch (_) { return true; } };
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; showA2hs(); dlRefresh(); });
window.addEventListener('appinstalled', () => { try { localStorage.setItem('bp_a2hs', '1'); } catch (_) {} const b = document.getElementById('a2hs'); if (b) b.remove(); });
function showA2hs() {
  if (!installEvt || a2hsDismissed() || !S.me || document.getElementById('a2hs') || !/^#?\/?$/.test(location.hash.replace('#', ''))) return;
  const bar = document.createElement('div'); bar.id = 'a2hs'; bar.className = 'a2hs';
  bar.innerHTML = `<img src="/icon-192.png" alt="" width="40" height="40"><div><b>Install B Pay on your phone</b><span>Open it like an app, from your home screen.</span></div><button type="button" class="btn sm" id="a2y">Install</button><button type="button" class="x" id="a2n" aria-label="Not now">✕</button>`;
  document.body.appendChild(bar);
  const done = () => { try { localStorage.setItem('bp_a2hs', '1'); } catch (_) {} bar.remove(); };
  document.getElementById('a2n').onclick = done; // dismissed once = never shown again
  document.getElementById('a2y').onclick = async () => { const ev = installEvt; installEvt = null; done(); try { ev.prompt(); await ev.userChoice; } catch (_) {} };
}


// ---------------------------------------------------------------- login
const GLOGO = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 38.9 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
// "Remember this phone (30 days)": ticked unless the last choice on this phone was to untick it (shared with /staff-login)
function remPref() { try { return localStorage.getItem('bp_admin_remember') !== '0'; } catch (_) { return true; } }
// The app icon / Android app always opens "/" (the customer app). On a phone where the owner or staff signed in, check once
// whether that admin session is still valid and go straight back to /admin instead of showing the customer login.
let adminProbed = false;
async function adminStillSignedIn() {
  let dev = false; try { dev = localStorage.getItem('bp_admin_dev') === '1'; } catch (_) {}
  if (adminProbed || !dev) return false; adminProbed = true;
  try { const r = await fetch('/admin', { method: 'HEAD', credentials: 'same-origin', cache: 'no-store', redirect: 'manual' }); return r.status === 200; } catch (_) { return false; }
}
function afterLogin(out) {
  if (!out) return;
  if (out.admin) { try { localStorage.setItem('bp_admin_dev', '1'); } catch (_) {} }
  if (out.step === 'link') return viewGoogleLink(out);
  if (out.step === 'profile') return viewGoogleProfile(out);
  if (out.admin) location.replace('/admin'); else { S.me = null; location.hash = '#/'; route(); }
}
// Date-of-birth limits (age 10 to 110), same rule as the server.
const dobMax = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 10); return d.toISOString().slice(0, 10); };
const dobMin = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 110); return d.toISOString().slice(0, 10); };
const dobField = (v = '') => `<label class="f" for="db">Date of birth</label><input class="in" id="db" type="date" value="${esc(v)}" min="${dobMin()}" max="${dobMax()}" required>`;
// Continue a Google sign-in with the same (still valid) Firebase ID token.
async function fbContinue(idToken, extra) {
  let res; try { res = await fetch('/api/auth/firebase', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ idToken, ...extra }) }); }
  catch (_) { throw new Error('No internet connection. Please try again.'); }
  let d = {}; try { d = await res.json(); } catch (_) {}
  if (d.step) { d.idToken = idToken; return d; }
  if (!res.ok || d.ok === false) throw new Error(d.error || 'Sign-in failed. Please try again.');
  return d;
}
function linkForm(out, mobileKnown) {
  return `<label class="f" for="lpw">Password of that account</label><input class="in" id="lpw" type="password" autocomplete="current-password" maxlength="128">
    <div class="err" id="ler" role="alert"></div><button class="btn" id="lgo" style="margin-top:14px">Link &amp; continue</button>`;
}
function bindLink(out, linkBody) {
  document.getElementById('lgo').onclick = async (e) => { const er = document.getElementById('ler'); er.textContent = ''; e.target.disabled = true;
    try { afterLogin(await fbContinue(out.idToken, { link: { ...linkBody, password: document.getElementById('lpw').value } })); } catch (err) { er.textContent = err.message; e.target.disabled = false; } };
}
function viewGoogleLink(out) {
  render(`<section class="auth"><div class="logo-badge">${esc(S.config.logo_text || 'BP')}</div><h1>Link your account</h1>
    <p class="muted" style="margin:0 0 6px">${esc(out.email)} is already on an account with mobile <b>${esc(out.mobile_hint)}</b>.</p>
    <div class="hint">Enter that account's password to join your Google login with your old account.</div>
    ${linkForm(out)}
    <button class="btn ghost" id="notme" style="margin-top:10px">Not my account, create a new one</button>
    <a class="small muted" href="#/login" style="display:block;text-align:center;margin-top:14px">Cancel</a></section>`);
  bindLink(out, {});
  document.getElementById('notme').onclick = async (e) => { e.target.disabled = true; try { afterLogin(await fbContinue(out.idToken, { skip_link: true })); } catch (err) { document.getElementById('ler').textContent = err.message; e.target.disabled = false; } };
}
function viewGoogleProfile(out) {
  render(`<section class="auth"><div class="logo-badge">${esc(S.config.logo_text || 'BP')}</div><h1>One last step</h1>
    <p class="muted" style="margin:0">Signed in with Google${out.email ? ' as ' + esc(out.email) : ''}. Please add your details.</p>
    <form id="gp" novalidate>
      <label class="f" for="nm">Your name</label><input class="in" id="nm" autocomplete="name" maxlength="60" value="${esc(out.name || '')}" required>
      <label class="f" for="mb">Mobile number</label><input class="in" id="mb" inputmode="numeric" autocomplete="tel-national" maxlength="10" placeholder="10-digit number" required>
      ${dobField()}
      <div class="hint">The mobile number cannot be changed later, so please check it.</div>
      <div class="err" id="er" role="alert"></div><button class="btn" id="go" style="margin-top:16px">Continue</button>
    </form><div id="lk"></div>
    <a class="small muted" href="#/login" style="display:block;text-align:center;margin-top:14px">Cancel</a></section>`);
  const f = document.getElementById('gp');
  f.mb.oninput = () => { f.mb.value = f.mb.value.replace(/\D/g, '').slice(0, 10); };
  f.onsubmit = async (e) => { e.preventDefault(); const er = document.getElementById('er'); er.textContent = ''; const go = document.getElementById('go'); go.disabled = true;
    try {
      const d = await fbContinue(out.idToken, { profile: { name: f.nm.value, mobile: f.mb.value, dob: f.db.value } });
      if (d.step === 'link_mobile') {
        go.disabled = false;
        document.getElementById('lk').innerHTML = `<div class="card" style="margin-top:14px;padding:14px"><b>This mobile already has an account (${esc(d.mobile_hint)})</b>
          <p class="small muted" style="margin:4px 0 0">If it is your own account, enter its password to link it with Google.</p>${linkForm(d)}</div>`;
        bindLink(d, { mobile: f.mb.value }); return;
      }
      afterLogin(d);
    } catch (err) { er.textContent = err.message; go.disabled = false; }
  };
}
// Customers with no mobile number (older Google sign-ins) add one before anything else. The server refuses every other call until then.
function viewAddMobile() {
  const m = S.me || {};
  render(`<section class="auth"><div style="display:flex;justify-content:space-between;align-items:center"><img class="logo-h big" src="/logo-h.svg" alt="" width="168" height="60">${langBtn()}</div>
    <h1>Add your mobile number</h1>
    <p class="muted" style="margin:0">Please add your mobile number to continue.</p>${m.email ? `<p class="small muted" style="margin:4px 0 0"><span>Signed in as</span> <span data-noi18n>${esc(m.email)}</span></p>` : ''}
    <form id="amf" novalidate>
      <label class="f" for="amb">Mobile number</label>
      <div style="display:flex;gap:8px;align-items:stretch"><span class="in" data-noi18n style="flex:none;width:auto;display:flex;align-items:center;padding:0 12px;color:var(--muted,#666)">+91</span>
      <input class="in" id="amb" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="10" placeholder="10-digit number" style="flex:1;min-width:0"></div>
      <div class="note" style="margin-top:10px">Your number is used for recharge and support.</div>
      <div class="err" id="amer" role="alert"></div><button class="btn" id="amgo" style="margin-top:16px">Save &amp; continue</button>
    </form>
    <button type="button" class="btn ghost" id="amlo" style="margin-top:10px">Log out</button></section>`);
  const f = document.getElementById('amf'); const inp = document.getElementById('amb'); const er = document.getElementById('amer');
  inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 10); er.textContent = ''; };
  f.onsubmit = async (e) => { e.preventDefault(); er.textContent = '';
    const v = inp.value.trim();
    if (!/^[6-9]\d{9}$/.test(v)) { er.textContent = 'Please enter a valid 10-digit Indian mobile number (starts with 6, 7, 8 or 9).'; return; }
    const go = document.getElementById('amgo'); go.disabled = true;
    try { await api('/api/profile/mobile', { body: { mobile: v } }); S.me = null; toast('Mobile number saved ✓'); if (location.hash !== '#/') location.hash = '#/'; else route(); }
    catch (err) { er.textContent = err.message; go.disabled = false; } };
  document.getElementById('amlo').onclick = async () => { try { await api('/api/auth/logout', { body: {} }); } catch (_) {} S.me = null; location.hash = '#/login'; };
}
function viewCompleteProfile() {
  const m = S.me;
  render(`<section class="auth"><div class="logo-badge">${esc(S.config.logo_text || 'BP')}</div><h1>Complete your profile</h1>
    <p class="muted" style="margin:0">Please add the missing details to continue.</p>
    <form id="cp" novalidate>
      <label class="f" for="nm">Your name</label><input class="in" id="nm" maxlength="60" value="${esc(m.name || '')}">
      <label class="f" for="mb">Mobile number</label><input class="in" id="mb" inputmode="numeric" maxlength="10" value="${esc(m.mobile)}" ${m.mobile ? 'disabled' : ''}>
      ${dobField(m.dob)}
      <label class="f" for="em">Email (optional)</label><input class="in" id="em" type="email" maxlength="120" value="${esc(m.email)}">
      <div class="err" id="er" role="alert"></div><button class="btn" id="go" style="margin-top:16px">Save &amp; continue</button>
    </form></section>`);
  const f = document.getElementById('cp');
  f.onsubmit = async (e) => { e.preventDefault(); const er = document.getElementById('er'); er.textContent = '';
    try { await api('/api/profile', { body: { name: f.nm.value, mobile: f.mb.disabled ? undefined : f.mb.value, dob: f.db.value, email: f.em.value } }); S.me = null; location.hash = '#/'; route(); } catch (err) { er.textContent = err.message; } };
}
function viewLogin(mode = 'login') {
  const c = S.config; const L = c.login;
  render(`<section class="auth">
    <img class="logo-h big" src="/logo-h.svg" alt="" width="168" height="60">${langBtn()}
    <h1 class="sr">${esc(c.app_name)}</h1><p class="muted" style="margin:6px 0 0">Recharge &amp; bill payment</p>
    ${L.google ? `<button class="btn ghost" id="gbtn" style="margin-top:22px">${GLOGO}Continue with Google</button>
    <label class="remember" for="grem" hidden style="display:none;align-items:flex-start;gap:10px;margin-top:12px;font-size:15px;line-height:1.35;cursor:pointer;text-align:left">
      <input type="checkbox" id="grem" ${remPref() ? 'checked' : ''} style="width:20px;height:20px;margin:1px 0 0;flex:none;accent-color:#4F46E5">
      <span><b>Remember this phone (30 days)</b><br><span class="muted" style="font-size:13px">Stay signed in on this phone only. Don't tick on a shared phone.</span></span>
    </label>` : ''}
    ${L.phone_otp ? `<div class="card" style="margin:12px 0 0;padding:14px" id="otpbox"><b>Login with phone OTP</b>
      <div id="otp1"><label class="f" for="pn">Mobile number</label><div style="display:flex;gap:8px"><span class="in" style="width:auto;flex:0 0 auto;color:var(--ink2)">+91</span><input class="in" id="pn" inputmode="numeric" maxlength="10" autocomplete="tel-national" placeholder="10-digit number"></div>
        <button class="btn" id="otpsend" style="margin-top:12px">Send OTP</button></div>
      <div id="otp2" hidden><label class="f" for="oc">Enter the 6-digit OTP</label><input class="in big" id="oc" inputmode="numeric" maxlength="6" autocomplete="one-time-code"><button class="btn ok" id="otpok" style="margin-top:12px">Verify &amp; log in</button></div>
      <div class="err" id="oer" role="alert"></div></div>` : ''}
    <div class="err" id="ger" role="alert"></div>
    ${(L.google || L.phone_otp) && L.password ? `<div class="or">or with mobile + password</div>` : ''}
    ${L.password ? `<div class="seg" role="tablist"><button class="${mode === 'login' ? 'on' : ''}" data-m="login">Log in</button><button class="${mode === 'signup' ? 'on' : ''}" data-m="signup">New account</button></div>
    <form id="f" novalidate>
      ${mode === 'signup' ? `<label class="f" for="nm">Your name</label><input class="in" id="nm" autocomplete="name" maxlength="60" required>` : ''}
      <label class="f" for="mb">Mobile number</label><input class="in" id="mb" inputmode="numeric" autocomplete="tel-national" maxlength="10" placeholder="10-digit number" required>
      ${mode === 'signup' ? `${dobField()}<label class="f" for="em">Email <span class="muted">(optional)</span></label><input class="in" id="em" type="email" inputmode="email" autocomplete="email" maxlength="120" placeholder="name@gmail.com">` : ''}
      <label class="f" for="pw">Password</label><input class="in" id="pw" type="password" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" minlength="${mode === 'signup' ? 10 : 1}" maxlength="128" required>
      ${mode === 'signup' ? `<div class="hint">At least 10 characters. Common passwords (like 1234567890 or password123) are not allowed. Tip: three random words.</div>` : ''}
      <div class="err" id="er" role="alert"></div>
      <button class="btn" style="margin-top:16px" id="go">${mode === 'signup' ? 'Create account' : 'Log in'}</button>
    </form>` : ''}
    ${L.phone_otp ? '' : `<div class="note">Mobile OTP login is not available yet. ${L.google ? 'Use Google or your mobile + password.' : 'Please use mobile number + password for now.'}</div>`}
    ${inInstalledApp() || isIOS() ? '' : `<div class="getapp"><a href="${APK_URL}" download="B-Pay.apk">Get the Android app</a></div>`}
    <nav class="legal" aria-label="Policies" style="margin-top:22px;font-size:13.5px;line-height:2;text-align:center"><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms</a> · <a href="/refund">Refund Policy</a><br><a href="/delete-account">Delete my account / data</a></nav>
  </section>`);
  const gb = document.getElementById('gbtn');
  const grem = document.getElementById('grem');
  if (grem) grem.onchange = () => { try { localStorage.setItem('bp_admin_remember', grem.checked ? '1' : '0'); } catch (_) {} };
  // "remember" is the same flag /staff-login sends; the server uses it only for the owner's Google session (customers already stay 30 days)
  if (gb) gb.onclick = async () => { const er = document.getElementById('ger'); er.textContent = ''; gb.disabled = true; try { afterLogin(await FB.google(L.firebase, { remember: !!(grem && grem.checked) })); } catch (e) { er.textContent = e.message; } gb.disabled = false; };
  const os = document.getElementById('otpsend');
  if (os) {
    let pending = null; const pn = document.getElementById('pn'), oer = document.getElementById('oer');
    pn.oninput = () => { pn.value = pn.value.replace(/\D/g, '').slice(0, 10); };
    os.onclick = async () => { oer.textContent = ''; if (!/^[6-9]\d{9}$/.test(pn.value)) { oer.textContent = 'Please enter a valid 10-digit mobile number'; return; } os.disabled = true;
      try { pending = await FB.phoneStart(L.firebase, pn.value, os); document.getElementById('otp1').hidden = true; document.getElementById('otp2').hidden = false; document.getElementById('oc').focus(); toast('OTP sent to +91 ' + pn.value); }
      catch (e) { oer.textContent = e.message; } os.disabled = false; };
    document.getElementById('otpok').onclick = async (e) => { oer.textContent = ''; e.target.disabled = true; try { afterLogin(await pending.confirm(document.getElementById('oc').value.trim())); } catch (err) { oer.textContent = err.message; e.target.disabled = false; } };
  }
  $app.querySelectorAll('.seg button').forEach((b) => b.onclick = () => viewLogin(b.dataset.m));
  const f = document.getElementById('f'); if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault(); const er = document.getElementById('er'); er.textContent = ''; const go = document.getElementById('go'); go.disabled = true;
    try {
      const body = { mobile: f.mb.value, password: f.pw.value }; if (mode === 'signup') { body.name = f.nm.value; body.dob = f.db.value; body.email = f.em.value; }
      const out = await api(mode === 'signup' ? '/api/auth/signup' : '/api/auth/login', { body, allow401: true });
      await loadMe();
      if (out && out.password_upgrade) { location.hash = '#/profile'; setTimeout(() => toast('Please set a stronger password: 10+ characters, not a common one.'), 400); }
      else location.hash = '#/';
    } catch (err) { er.textContent = err.message; go.disabled = false; }
  };
}

// ---------------------------------------------------------------- home
async function loadMe() {
  const d = await api('/api/me'); S.me = d.me; S.recent = d.recent; S.meAt = Date.now();
  // the language is remembered per customer and follows them to any phone; a choice made just now (e.g. on the
  // login screen) is saved to the account instead
  // v21: English only; the language saved on the account is ignored (kept in the database as it was)
  return d;
}
function walletCard() {
  const m = S.me; const w = S.config.wallet;
  return `<a class="wallet" href="#/wallet" style="display:block;color:#fff">
    <div class="lbl">Wallet balance (cashback)</div><div class="bal">${rs(m.available)}</div>
    <div class="row">${m.on_hold > 0 ? `<span class="chip">On hold ${rs(m.on_hold)}</span>` : ''}${w.use_allowed ? `<span class="chip">Use it on your next recharge</span>` : ''}</div>
    <div class="wnote">Cashback goes to your wallet once the recharge is done ✨</div></a>`;
}
function reqItem(r) {
  const svc = svcByKey(r.service_key) || {};
  return `<a class="item" href="#/request/${esc(r.ref)}"><div class="ic">${ic(svc.icon || 'receipt')}</div><div class="mid"><b>${esc(r.operator_name || r.service_name)} · ${esc(r.account)}</b><span>${ago(r.created_at)}${r.status === 'rejected' && r.reason ? ' · ' + esc(r.reason) : ''}</span></div><div class="end"><b>${rs(r.amount)}</b>${chip(r.status)}</div></a>`;
}
async function viewHome() {
  if (!S.me || Date.now() - (S.meAt || 0) > 3000) await loadMe(); const c = S.config; // v21: not twice in a row at app open
  render(`<header class="top"><div class="t"><img class="logo-h" src="/logo-h.svg" alt="${esc(c.app_name)}" width="92" height="33"><span>Hi, ${esc(S.me.name.split(' ')[0])} 👋</span></div>
    <span class="pill ${c.shop_open ? 'open' : 'closed'}"><i></i>${c.shop_open ? 'Open' : 'Closed'}</span>${langBtn()}<a class="iconbtn" href="#/help" aria-label="Help">${ic('help')}</a></header>
    ${c.announcement ? `<div class="announce">${ic('megaphone')}<span>${esc(c.announcement)}</span></div>` : ''}
    ${c.shop_open ? '' : `<div class="closedbar">${esc(c.closed_message || 'Shop is closed now.')}</div>`}
    ${(c.active_offers || []).map((o) => `<a class="offerbar" href="${o.service_key ? '#/pay/' + esc(o.service_key) : '#/'}">${ic('star')}<span><b data-noi18n>${esc(o.title)}</b> · <span>Extra ${esc(String(o.extra_pct))}% cashback</span> <span class="tiny">${o.kind === 'happy' && o.end_time ? 'until ' + esc(o.end_time) : o.end_date ? 'till ' + esc(o.end_date) : ''}</span></span></a>`).join('')}
    ${walletCard()}
    <div class="sec"><h2>Services</h2></div>
    <div class="grid">${c.services.map((s) => `<a class="svc" href="#/pay/${esc(s.key)}"><div class="ic">${ic(s.icon)}</div>${esc(s.name)}</a>`).join('')}</div>
    ${c.offers.length ? `<div class="sec"><h2>Offers</h2></div><div class="carousel">${c.offers.map((o) => `<a class="offer o-${esc(o.color)}" href="${o.service_key ? '#/pay/' + esc(o.service_key) : '#/'}"><b>${esc(o.title)}</b>${o.subtitle ? `<span>${esc(o.subtitle)}</span>` : ''}</a>`).join('')}</div>` : ''}
    <div class="sec"><h2>Recent</h2>${S.recent.length ? '<a href="#/history">See all</a>' : ''}</div>
    <div class="list">${S.recent.length ? S.recent.map(reqItem).join('') : '<div class="empty">No requests yet. Pick a service above to start.</div>'}</div>
    ${nav('home')}`);
}

// ---------------------------------------------------------------- pay flow: details -> review/pay -> UTR -> done
function viewDetails(key) {
  const svc = svcByKey(key); if (!svc) { location.hash = '#/'; return; }
  const ops = opsFor(svc.category); const isMobile = svc.category === 'mobile';
  const pre = S.draft && S.draft.service === key ? S.draft : {};
  const d = S.draft = { service: key, operator: pre.operator || (ops.length === 1 ? ops[0].code : ''), circle: pre.circle || '', account: pre.account || '', amount: pre.amount || '', plan: null, suggested: '' };
  const numeric = ['mobile', 'postpaid', 'giftcard'].includes(svc.category);
  render(`${backBar(svc.name)}
    ${S.config.shop_open ? '' : `<div class="closedbar" style="margin-top:0">${esc(S.config.closed_message)}</div>`}
    <div class="card">
      <div id="myn"></div>
      <label class="f" for="acc" style="margin-top:0">${esc(svc.account_label)}</label>
      <input class="in big" id="acc" ${numeric ? 'inputmode="numeric" maxlength="10" placeholder="10-digit number"' : 'maxlength="30" autocapitalize="characters"'} value="${esc(d.account)}" autocomplete="off">
      <div id="sug"></div><div id="savebox"><button type="button" class="linkbtn" id="savenum">${ic('star')}<span>Save this number</span></button></div>
      <label class="f">${isMobile ? 'Operator' : 'Operator / biller'}</label>
      ${isMobile || ops.length <= 8 ? `<div class="ops" id="ops">${ops.map((o) => `<button type="button" class="op ${d.operator === o.code ? 'on' : ''}" data-op="${esc(o.code)}"><span class="av ${esc(o.code)}">${initials(o.name)}</span>${esc(o.name.replace(/\s*\(.*\)/, ''))}</button>`).join('')}</div>`
        : `<select class="in" id="opsel"><option value="">Choose…</option>${ops.map((o) => `<option value="${esc(o.code)}" ${d.operator === o.code ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`}
      ${isMobile ? `<label class="f" for="circ">Circle (state)</label><select class="in" id="circ"><option value="">Choose circle…</option>${S.config.circles.map((c) => `<option ${d.circle === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
    </div>
    <div class="card" id="amtcard">
      <label class="f" for="amt" style="margin-top:0">Enter amount</label>
      <input class="in big" id="amt" inputmode="decimal" placeholder="₹ 0" value="${esc(d.amount)}" maxlength="10">
      <div class="small muted" style="margin-top:6px">Min ${rs(S.config.min_amount)} · Max ${rs(S.config.max_amount)}</div>
      <div id="plans"></div>
    </div>
    <div class="pad"><div class="err" id="er" role="alert"></div><button class="btn" id="next">Continue</button></div>`);
  const acc = document.getElementById('acc'), amt = document.getElementById('amt');
  const setOp = (code) => { d.operator = code; $app.querySelectorAll('.op').forEach((b) => b.classList.toggle('on', b.dataset.op === code)); loadPlans(); };
  $app.querySelectorAll('.op').forEach((b) => b.onclick = () => { d.suggested = ''; document.getElementById('sug').innerHTML = ''; setOp(b.dataset.op); });
  const sel = document.getElementById('opsel'); if (sel) sel.onchange = () => setOp(sel.value);
  const circ = document.getElementById('circ'); if (circ) circ.onchange = () => { d.circle = circ.value; loadPlans(); };
  amt.oninput = () => { d.amount = amt.value.replace(/[^\d.]/g, ''); d.plan = null; $app.querySelectorAll('.plan').forEach((p) => p.classList.remove('on')); };
  let lastLookup = '';
  acc.oninput = async () => {
    if (numeric) acc.value = acc.value.replace(/\D/g, '').slice(0, 10);
    d.account = acc.value.trim();
    if (!numeric || d.account.length !== 10 || d.account === lastLookup) return;
    lastLookup = d.account;
    try {
      const r = await api('/api/detect?service=' + encodeURIComponent(key) + '&number=' + d.account);
      if (r.operator && opsFor(svc.category).some((o) => o.code === r.operator)) {
        d.suggested = r.source; setOp(r.operator);
        if (isMobile && r.circle && circ) { circ.value = r.circle; d.circle = r.circle; loadPlans(); }
        const why = r.source === 'last' ? 'Last time you used' : 'Suggested from the number';
        document.getElementById('sug').innerHTML = `<div class="suggest">${ic('star')}<span>${why}: <b>${esc(opName(r.operator))}${r.circle ? ', ' + esc(r.circle) : ''}</b>. <span>If this is wrong, change it below.</span></span></div>`;
      }
    } catch (_) {}
  };
  async function loadPlans() {
    const box = document.getElementById('plans'); box.innerHTML = '';
    if (!d.operator || (isMobile && !d.circle)) return;
    let plans = [];
    try { plans = (await api('/api/plans?operator=' + encodeURIComponent(d.operator) + '&circle=' + encodeURIComponent(d.circle))).plans; } catch (_) { return; }
    if (!plans.length) return; // no plans added by the shop -> only "Enter amount"
    const cats = [['popular', 'Popular'], ['data', 'Data'], ['talktime', 'Talktime'], ['other', 'Other']].filter(([k]) => plans.some((p) => p.category === k));
    let cur = cats[0][0];
    const draw = () => {
      box.innerHTML = `<div class="small muted" style="margin-top:14px;font-weight:600">Or browse plans</div><div class="tabs">${cats.map(([k, t]) => `<button type="button" class="${k === cur ? 'on' : ''}" data-c="${k}">${t}</button>`).join('')}</div>
        ${plans.filter((p) => p.category === cur).map((p) => `<button type="button" class="plan ${d.plan && d.plan.id === p.id ? 'on' : ''}" data-id="${p.id}"><div class="pr">${rs(p.price)}</div><div class="pd"><b>${esc(p.data || '')}${p.data && p.validity ? ' · ' : ''}${esc(p.validity || '')}</b><br>${esc(p.benefits || '')}</div></button>`).join('')}`;
      box.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => { cur = b.dataset.c; draw(); });
      box.querySelectorAll('.plan').forEach((b) => b.onclick = () => { const p = plans.find((x) => x.id === Number(b.dataset.id)); d.plan = p; d.amount = String(p.price / 100); amt.value = d.amount; draw(); document.getElementById('next').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    };
    draw();
  }
  if (d.operator) loadPlans();
  if (d.account && numeric && d.account.length === 10 && !d.operator) acc.oninput();
  // "My numbers": tap to fill; save the typed number with a nickname
  api('/api/my-numbers').then((mn) => {
    const mine = mn.numbers.filter((n) => n.service_key === key); const box = document.getElementById('myn'); if (!box) return;
    if (mine.length) box.innerHTML = `<div class="mynh"><span class="small muted">My numbers</span><a class="small" href="#/numbers">Manage</a></div><div class="mynums">${mine.map((n, i) => `<button type="button" class="mynum" data-i="${i}"><b data-noi18n>${esc(n.nickname)}</b><span>${esc(n.account)}</span></button>`).join('')}</div>`;
    box.querySelectorAll('.mynum').forEach((b) => b.onclick = () => { const n = mine[Number(b.dataset.i)]; acc.value = n.account; d.account = n.account; lastLookup = n.account;
      if (n.operator_code && opsFor(svc.category).some((o) => o.code === n.operator_code)) setOp(n.operator_code); if (circ && n.circle) { circ.value = n.circle; d.circle = n.circle; } if (sel && n.operator_code) sel.value = n.operator_code; loadPlans();
      box.querySelectorAll('.mynum').forEach((x) => x.classList.toggle('on', x === b)); document.getElementById('sug').innerHTML = ''; });
  }).catch(() => {});
  document.getElementById('savenum').onclick = () => {
    const sb = document.getElementById('savebox');
    sb.innerHTML = `<div class="saverow"><input class="in" id="nick" maxlength="24" placeholder="Nickname, e.g. Maa, Baba, My number"><button type="button" class="btn sm" id="nickgo">Save</button></div><div class="err" id="nker"></div>`;
    document.getElementById('nick').focus();
    document.getElementById('nickgo').onclick = async () => { const er = document.getElementById('nker'); er.textContent = '';
      try { await api('/api/my-numbers', { body: { service: key, account: d.account, nickname: document.getElementById('nick').value, operator: d.operator || undefined, circle: d.circle || undefined } }); toast('Number saved ✓'); viewDetails(key); }
      catch (e) { er.textContent = e.message; } };
  };
  document.getElementById('next').onclick = () => {
    const er = document.getElementById('er'); er.textContent = '';
    const p = Math.round(Number(d.amount) * 100);
    if (numeric && !/^[6-9]\d{9}$/.test(d.account)) return (er.textContent = 'Please enter a valid 10-digit mobile number');
    if (!numeric && d.account.length < 3) return (er.textContent = 'Please enter ' + svc.account_label);
    if (!d.operator) return (er.textContent = 'Please tap your operator');
    if (isMobile && !d.circle) return (er.textContent = 'Please choose your circle');
    if (!p || p < S.config.min_amount || p > S.config.max_amount) return (er.textContent = `Amount must be between ${rs(S.config.min_amount)} and ${rs(S.config.max_amount)}`);
    if (!S.config.shop_open) return (er.textContent = S.config.closed_message);
    location.hash = '#/review';
  };
}

// Info line Bagbul asked for: always English; in Bengali mode a smaller Bengali line sits under it.
function etaNote(style) { return `<div class="etanote"${style ? ` style="${style}"` : ''}><div>ⓘ Recharge may take up to 10 minutes to complete.</div></div>`; }
function upiLink(amountPaise, note) {
  const p = S.config.payment;
  const q = new URLSearchParams({ pa: p.upi_id, pn: p.upi_name || S.config.app_name, am: (amountPaise / 100).toFixed(2), tn: note, cu: 'INR' });
  return 'upi://pay?' + q.toString().replace(/\+/g, '%20');
}
async function viewReview() {
  const d = S.draft; if (!d || !d.operator) { location.hash = '#/'; return; }
  const svc = svcByKey(d.service); const amount = Math.round(Number(d.amount) * 100);
  await loadMe();
  let quote = { cashback: 0 }; try { quote = await api(`/api/quote?service=${encodeURIComponent(d.service)}&operator=${encodeURIComponent(d.operator)}&amount=${encodeURIComponent((amount / 100).toFixed(2))}`); } catch (_) {}
  if (d.promo && d.promoQuote) quote = d.promoQuote;
  const canWallet = S.config.wallet.use_allowed && S.me.available > 0;
  if (d.useWallet === undefined) d.useWallet = canWallet;
  const P = S.config.payment;
  const draw = () => {
    const use = canWallet && d.useWallet ? Math.min(S.me.available, amount) : 0; const pay = amount - use;
    const note = (S.config.app_name || 'B Pay') + ' ' + (svc.category === 'mobile' ? 'recharge ' : '') + d.account; const cashback = quote.cashback;
    render(`${backBar('Review & pay', '#/pay/' + d.service)}
      <div class="card"><div class="sum">
        <div><span>Service</span><b>${esc(svc.name)}</b></div><div><span>Operator</span><b>${esc(opName(d.operator))}${d.circle ? ' · ' + esc(d.circle) : ''}</b></div>
        <div><span>${esc(svc.account_label)}</span><b>${esc(d.account)}</b></div>${d.plan ? `<div><span>Plan</span><b>${esc([d.plan.data, d.plan.validity].filter(Boolean).join(' · '))}</b></div>` : ''}
        <div><span>Amount</span><b style="font-size:17px">${rs(amount)}</b></div></div></div>
      ${cashback > 0 ? `<div class="card" style="padding:10px"><div class="cb">${ic('coin')}<span>You will earn ${rs(cashback)} cashback<br><span class="tiny" style="font-weight:500">Goes to your wallet once the recharge is done</span></span></div>
        ${quote.offer > 0 || quote.promo > 0 ? `<div class="cbparts">${quote.base > 0 ? `<span>Normal ${rs(quote.base)}</span>` : ''}${quote.offer > 0 ? `<span>${ic('star')} <i data-noi18n>${esc(quote.offer_title || '')}</i> +${rs(quote.offer)}</span>` : ''}${quote.promo > 0 ? `<span>Promo ${esc(quote.promo_code)} +${rs(quote.promo)}</span>` : ''}${quote.capped ? '<span>Limit applied</span>' : ''}</div>` : ''}</div>` : ''}
      <div class="card promo" style="padding:12px">${d.promo ? `<div class="promook">${ic('coin')}<span>Promo <b>${esc(d.promo)}</b> applied</span><button class="mini" id="prx">Remove</button></div><p class="small muted promoonly" style="margin:8px 0 0">Promo applied: only promo cashback will be given (other cashback not added).</p>`
        : `<label class="f" for="pc" style="margin-top:0">Have a promo code?</label><div class="saverow"><input class="in" id="pc" maxlength="20" autocapitalize="characters" placeholder="Promo code"><button type="button" class="btn sm" id="pcgo">Apply</button></div><div class="err" id="pcer"></div>`}</div>
      ${canWallet ? `<div class="card" style="padding:10px"><label class="toggle"><span><b>Use wallet ${rs(Math.min(S.me.available, amount))}</b><br><span class="small muted">Available ${rs(S.me.available)}. Held until done, back if rejected.</span></span><span class="sw"><input type="checkbox" id="uw" ${d.useWallet ? 'checked' : ''}><span></span></span></label></div>` : ''}
      ${pay > 0 ? `<div class="card">
        <div class="step"><i>1</i>Pay ${rs(pay)} to the shop</div>
        <div class="paybig">${rs(pay)}</div>
        ${P.upi_link ? `<a class="btn" href="${esc(upiLink(pay, note))}" id="upibtn">${ic('upi')}Pay with UPI app</a><div class="tiny muted center" style="margin-top:6px">Opens GPay / PhonePe / Paytm. Pay the exact amount.</div>` : ''}
        ${P.qr ? `<div class="qrbox" id="qr">${P.qr_uploaded ? `<img src="/api/upi-qr" alt="Shop UPI QR code">` : (P.upi_id ? QR.svg(upiLink(pay, note)) : '')}</div>${P.qr_uploaded ? `<div class="tiny muted center">Scan, then type ${rs(pay)} yourself.</div>` : `<div class="tiny muted center">Scan with any UPI app — amount ${rs(pay)} is filled in.</div>`}` : ''}
        ${P.copy_upi ? `<div class="upirow"><span class="small muted">UPI ID</span><b>${esc(P.upi_id)}</b><button class="mini" id="cpu">${ic('copy').replace('<svg', '<svg width="14" height="14"')} Copy</button></div>` : ''}
        ${P.custom_link ? `<a class="btn ghost" style="margin-top:10px" href="${esc(P.custom_link)}" target="_blank" rel="noopener noreferrer">${ic('link')}Open payment link</a>` : ''}
      </div>
      <div class="card"><div class="step"><i>2</i>Enter the 12-digit UTR</div>
        <input class="in big" id="utr" inputmode="numeric" maxlength="12" placeholder="12-digit UTR / UPI Ref No." autocomplete="off">
        <div class="hint">Payment er por UPI app e "UTR" ba "UPI Ref No." thake — oi 12 ta digit likho. One UTR can be used only once.</div>
        <div class="err" id="er" role="alert"></div><button class="btn ok" id="sub" style="margin-top:14px">Submit request</button>${etaNote()}</div>`
      : `<div class="card"><div class="cb">${ic('wallet')}<span>Full amount from wallet — no UPI payment needed.</span></div><div class="err" id="er" role="alert"></div><button class="btn ok" id="sub" style="margin-top:14px">Submit request</button>${etaNote()}</div>`}
      <div style="height:10px"></div>`);
    const uw = document.getElementById('uw'); if (uw) uw.onchange = () => { d.useWallet = uw.checked; draw(); };
    const pcgo = document.getElementById('pcgo'); if (pcgo) pcgo.onclick = async () => { const er = document.getElementById('pcer'); er.textContent = ''; const code = document.getElementById('pc').value.trim().toUpperCase(); if (!code) return;
      try { const q = await api(`/api/promo/check?service=${encodeURIComponent(d.service)}&operator=${encodeURIComponent(d.operator)}&amount=${encodeURIComponent((amount / 100).toFixed(2))}&code=${encodeURIComponent(code)}`); d.promo = code; d.promoQuote = q; quote = q; toast('Promo applied ✓'); draw(); } catch (e) { er.textContent = e.message; } };
    const prx = document.getElementById('prx'); if (prx) prx.onclick = async () => { d.promo = null; d.promoQuote = null; try { quote = await api(`/api/quote?service=${encodeURIComponent(d.service)}&operator=${encodeURIComponent(d.operator)}&amount=${encodeURIComponent((amount / 100).toFixed(2))}`); } catch (_) {} draw(); };
    const cpu = document.getElementById('cpu'); if (cpu) cpu.onclick = () => copy(P.upi_id, 'UPI ID copied');
    const utr = document.getElementById('utr'); if (utr) utr.oninput = () => { utr.value = utr.value.replace(/\D/g, '').slice(0, 12); };
    document.getElementById('sub').onclick = async (e) => {
      const er = document.getElementById('er'); er.textContent = '';
      if (utr && !/^\d{12}$/.test(utr.value)) { er.textContent = 'UTR must be exactly 12 digits'; return; }
      e.target.disabled = true;
      try {
        const body = { service: d.service, operator: d.operator, circle: d.circle, account: d.account, use_wallet: !!(canWallet && d.useWallet), utr: utr ? utr.value : undefined, promo_code: d.promo || undefined };
        if (d.plan) body.plan_id = d.plan.id; else body.amount = (amount / 100).toFixed(2);
        const out = await api('/api/requests', { body });
        S.draft = null; S.lastDone = out.request; location.hash = '#/done';
      } catch (err) { er.textContent = err.message; e.target.disabled = false; }
    };
  };
  draw();
}
function viewDone() {
  const r = S.lastDone; if (!r) { location.hash = '#/'; return; }
  render(`<div class="done-wrap"><div class="check"><svg viewBox="0 0 52 52"><path d="M14 27l8 8 16-17"/></svg></div>
    <h1 style="margin:0 0 6px;font-size:23px">Request sent!</h1><p class="muted" style="margin:0 0 4px">${esc(r.operator_name)} · ${esc(r.account)} · <b>${rs(r.amount)}</b></p>
    <p class="small muted" style="margin:0 0 18px">Shop will check your payment and complete it soon. Please wait a little 🙏${r.exp_cashback > 0 ? `<br>${rs(r.exp_cashback)} cashback will come to your wallet when it is done.` : ''}</p>
    ${etaNote('margin:-8px 0 16px')}
    <div class="card" style="text-align:left;margin:0 0 16px"><div class="kv"><span>Request ID</span><b>${esc(r.ref)}</b></div>${r.utr ? `<div class="kv"><span>UTR</span><b>${esc(r.utr)}</b></div>` : ''}<div class="kv"><span>Status</span><b>${chip(r.status)}</b></div></div>
    <a class="btn" href="#/history">See my requests</a><a class="btn ghost" href="#/" style="margin-top:10px">Back to home</a></div>`);
  const conf = document.createElement('div'); conf.className = 'confetti'; const cols = ['#4f46e5', '#10b981', '#f59e0b', '#ec4899', '#0ea5e9'];
  for (let i = 0; i < 36; i++) { const s = document.createElement('i'); s.style.left = Math.random() * 100 + '%'; s.style.background = cols[i % cols.length]; s.style.animationDelay = (Math.random() * 0.5) + 's'; conf.appendChild(s); }
  document.body.appendChild(conf); setTimeout(() => conf.remove(), 2400);
  if (navigator.vibrate) navigator.vibrate(40);
}

// ---------------------------------------------------------------- history + detail
async function viewHistory() {
  const [{ requests }, tk] = await Promise.all([api('/api/requests'), api('/api/tickets').catch(() => ({ tickets: [], unread: 0 }))]);
  render(`${backBar('My requests')}${tk.tickets.length ? `<a class="item tklink" href="#/tickets"><div class="ic">${ic('chat')}</div><div class="mid"><b>My problem reports</b><span>${tk.open} open${tk.unread ? ` · <b class="newreply">${tk.unread} new reply</b>` : ''}</span></div></a>` : ''}
    <p class="small muted" style="margin:4px 2px 8px">Problem with a request? Open it and tap “Report a problem”.</p><div class="list">${requests.length ? requests.map(reqItem).join('') : '<div class="empty">No requests yet.</div>'}</div>${nav('history')}`);
}

// ---------------------------------------------------------------- receipt (drawn here on a canvas from the server's own-request data)
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
function rrect(x, ctx, X, Y, W, H, R) { ctx.beginPath(); ctx.moveTo(X + R, Y); ctx.arcTo(X + W, Y, X + W, Y + H, R); ctx.arcTo(X + W, Y + H, X, Y + H, R); ctx.arcTo(X, Y + H, X, Y, R); ctx.arcTo(X, Y, X + W, Y, R); ctx.closePath(); }
async function drawReceipt(rc) {
  const W = 400, H = 700, k = 2; // drawn at 2x for a sharp image
  const cv = document.createElement('canvas'); cv.width = W * k; cv.height = H * k; const g = cv.getContext('2d'); g.scale(k, k);
  const F = (w, s) => `${w} ${s}px -apple-system, "Segoe UI", Roboto, "Noto Sans Bengali", Arial, sans-serif`;
  g.fillStyle = '#eef0f7'; g.fillRect(0, 0, W, H);
  // brand band
  const band = g.createLinearGradient(0, 0, W, 190); band.addColorStop(0, '#4F46E5'); band.addColorStop(1, '#7C3AED');
  g.fillStyle = band; g.fillRect(0, 0, W, 190);
  g.globalAlpha = 0.12; g.fillStyle = '#fff'; g.beginPath(); g.arc(W - 30, 20, 90, 0, 7); g.fill(); g.beginPath(); g.arc(30, 170, 60, 0, 7); g.fill(); g.globalAlpha = 1;
  // logo on a white plate
  g.fillStyle = '#fff'; rrect(0, g, W / 2 - 78, 22, 156, 54, 16); g.fill();
  try { const lg = await loadImg('/logo-h.svg'); const lh = 36, lw = lg.width && lg.height ? lh * lg.width / lg.height : 100; g.drawImage(lg, W / 2 - lw / 2, 31, lw, lh); }
  catch (_) { g.fillStyle = '#1e1b4b'; g.font = F(800, 22); g.textAlign = 'center'; g.fillText(rc.shop, W / 2, 57); }
  g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.85)'; g.font = F(600, 13); g.fillText('PAYMENT RECEIPT', W / 2, 106);
  // card
  g.save(); g.shadowColor = 'rgba(30,27,75,.18)'; g.shadowBlur = 24; g.shadowOffsetY = 8; g.fillStyle = '#fff'; rrect(0, g, 20, 124, W - 40, H - 150, 20); g.fill(); g.restore();
  // big amount + success stamp
  g.fillStyle = '#64748b'; g.font = F(600, 12); g.fillText('Amount', W / 2, 160);
  g.fillStyle = '#0f172a'; g.font = F(800, 40); g.fillText('₹' + (rc.amount / 100).toLocaleString('en-IN', { minimumFractionDigits: rc.amount % 100 ? 2 : 0 }), W / 2, 202);
  g.save(); g.translate(W / 2, 236); g.rotate(-0.05); g.strokeStyle = '#16a34a'; g.lineWidth = 2.5; rrect(0, g, -66, -17, 132, 34, 9); g.stroke();
  g.fillStyle = '#16a34a'; g.font = F(900, 17); g.fillText('✓ SUCCESS', 0, 6); g.restore();
  // rows
  const when = new Date(rc.done_at || rc.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const rows = [['Service', rc.service_name], ['Operator', (rc.operator_name || '') + (rc.circle ? ' · ' + rc.circle : '')], ['Number / ID', rc.account], ['Amount', '₹' + (rc.amount / 100).toFixed(2)],
    ['Cashback earned', '₹' + (rc.cashback / 100).toFixed(2)], ['Reference ID', rc.ref], ['UTR', rc.utr || '— (paid from wallet)'], ['Date & time', when]];
  let y = 284; g.textAlign = 'left';
  const fit = (t, max) => { let s = String(t ?? ''); while (g.measureText(s).width > max && s.length > 3) s = s.slice(0, -2); return s === String(t ?? '') ? s : s + '…'; };
  for (const [l, v] of rows) {
    g.fillStyle = '#64748b'; g.font = F(500, 13); g.fillText(l, 42, y);
    g.fillStyle = l === 'Cashback earned' ? '#16a34a' : '#0f172a'; g.font = F(700, 14); g.textAlign = 'right'; g.fillText(fit(v, 200), W - 42, y); g.textAlign = 'left';
    y += 34;
  }
  // dashed divider with ticket notches
  g.setLineDash([6, 6]); g.strokeStyle = '#cbd5e1'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(40, y - 6); g.lineTo(W - 40, y - 6); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#eef0f7'; g.beginPath(); g.arc(20, y - 6, 11, 0, 7); g.fill(); g.beginPath(); g.arc(W - 20, y - 6, 11, 0, 7); g.fill();
  g.textAlign = 'center'; g.fillStyle = '#4F46E5'; g.font = F(800, 15); g.fillText('Thank you for using ' + (rc.shop || 'B Pay'), W / 2, y + 26);
  g.fillStyle = '#64748b'; g.font = F(500, 12); g.fillText(rc.support ? 'Support: ' + rc.support : 'Keep this receipt for your records', W / 2, y + 48);
  g.fillStyle = '#94a3b8'; g.font = F(500, 10.5); g.fillText('Computer-generated receipt · ' + rc.ref, W / 2, H - 38);
  return cv;
}
async function shareReceipt(ref) {
  let rc; try { rc = (await api('/api/requests/' + encodeURIComponent(ref) + '/receipt')).receipt; } catch (e) { toast(e.message); return; }
  const cv = await drawReceipt(rc);
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  const name = `B-Pay-receipt-${rc.ref}.png`; const url = URL.createObjectURL(blob);
  const sh = document.getElementById('sheet');
  sh.innerHTML = `<div class="sheetbg" data-x></div><div class="sheetbox"><img class="rcpt" src="${url}" alt="Receipt ${esc(rc.ref)}"><div class="grid2" style="margin-top:12px"><button class="btn" id="rsh">${ic('whatsapp')}Share</button><a class="btn ghost" id="rdl" href="${url}" download="${esc(name)}">Download</a></div><button class="btn ghost" data-x style="margin-top:8px">Close</button></div>`;
  sh.classList.add('open');
  const close = () => { sh.classList.remove('open'); sh.innerHTML = ''; setTimeout(() => URL.revokeObjectURL(url), 60000); };
  sh.querySelectorAll('[data-x]').forEach((x) => x.onclick = close);
  document.getElementById('rsh').onclick = async () => {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Receipt ' + rc.ref, text: `${rc.shop} receipt · ${rc.service_name} ${rc.account} · ₹${(rc.amount / 100).toFixed(2)}` }); } catch (_) {} }
    else document.getElementById('rdl').click(); // no Web Share on this browser: download instead
  };
}

async function viewRequest(ref) {
  const { request: r } = await api('/api/requests/' + encodeURIComponent(ref));
  render(`${backBar('Request', '#/history')}
    <div class="card center" style="padding:18px"><div class="paybig">${rs(r.amount)}</div><div>${chip(r.status)}</div>
      ${r.status === 'rejected' ? `<div class="err" style="margin-top:10px">Reason: ${esc(r.reason || '—')}</div><div class="small muted" style="margin-top:6px">Paid by UPI? Contact the shop for your money back.</div>` : ''}
      ${r.status === 'success' && r.cashback > 0 ? `<div class="cb" style="margin-top:12px;justify-content:center">${ic('coin')}Cashback received ${rs(r.cashback)}</div>` : ''}
      ${r.status === 'pending' && r.exp_cashback > 0 ? `<div class="small muted" style="margin-top:8px">${rs(r.exp_cashback)} cashback after it is done</div>` : ''}
      ${r.status === 'pending' ? etaNote('margin-top:10px') : ''}
      ${r.offer_cashback > 0 || r.promo_cashback > 0 ? `<div class="cbparts" style="justify-content:center">${r.offer_cashback > 0 ? `<span><i data-noi18n>${esc(r.offer_title || '')}</i> +${rs(r.offer_cashback)}</span>` : ''}${r.promo_cashback > 0 ? `<span>Promo ${esc(r.promo_code)} +${rs(r.promo_cashback)}</span>` : ''}</div>` : ''}</div>
    <div class="card">
      <div class="kv"><span>Service</span><b>${esc(r.service_name)}</b></div><div class="kv"><span>Operator</span><b>${esc(r.operator_name)}${r.circle ? ' · ' + esc(r.circle) : ''}</b></div>
      <div class="kv"><span>Number / ID</span><b>${esc(r.account)}</b></div>${r.plan_desc ? `<div class="kv"><span>Plan</span><b>${esc(r.plan_desc)}</b></div>` : ''}
      ${r.wallet_used > 0 ? `<div class="kv"><span>From wallet</span><b>${rs(r.wallet_used)}${r.status === 'pending' ? ' (on hold)' : r.status === 'rejected' ? ' (returned)' : ''}</b></div>` : ''}
      <div class="kv"><span>Paid by UPI</span><b>${rs(r.pay_amount)}</b></div>${r.utr ? `<div class="kv"><span>UTR</span><b>${esc(r.utr)}</b></div>` : ''}
      <div class="kv"><span>Request ID</span><b>${esc(r.ref)}</b></div><div class="kv"><span>Time</span><b>${when(r.created_at)}</b></div>
    </div>
    <div id="tks"></div>
    <div class="pad">${r.status === 'success' ? `<button class="btn" id="rcp" style="margin-bottom:8px">${ic('receipt')}Share receipt</button>` : ''}<a class="btn ghost" id="rpt" href="#/report/${esc(r.ref)}">${ic('help')}Report a problem</a><button class="btn ghost" id="rep" style="margin-top:8px">${ic('repeat')}Repeat this</button></div>`);
  api('/api/tickets').then((d) => { const mine = d.tickets.filter((t) => t.request_ref === r.ref); const box = document.getElementById('tks'); if (!box || !mine.length) return;
    box.innerHTML = `<div class="sec"><h2>Problem reports</h2></div><div class="list">${mine.map(tkItem).join('')}</div>`;
    if (mine.some((t) => t.status !== 'closed')) { const b = document.getElementById('rpt'); if (b) { b.textContent = 'You already reported this — see the reply above'; b.removeAttribute('href'); b.classList.add('disabled'); } } }).catch(() => {});
  const rcp = document.getElementById('rcp'); if (rcp) rcp.onclick = () => shareReceipt(r.ref);
  document.getElementById('rep').onclick = () => { S.draft = { service: r.service_key, operator: r.operator_code, circle: r.circle, account: r.account, amount: String(r.amount / 100) }; location.hash = '#/pay/' + r.service_key; };
}

// ---------------------------------------------------------------- My numbers (saved numbers with a nickname, max 10)
async function viewNumbers() {
  const d = await api('/api/my-numbers'); const svcs = S.config.services;
  const svcName = (k) => (svcByKey(k) || {}).name || k;
  render(`${backBar('My numbers', '#/profile')}
    <p class="small muted" style="margin:0 20px 8px">${d.numbers.length} / ${d.max}</p>
    <div class="list">${d.numbers.length ? d.numbers.map((n, i) => `<div class="item"><div class="ic">${ic((svcByKey(n.service_key) || {}).icon || 'phone')}</div><div class="mid"><b data-noi18n>${esc(n.nickname)}</b><span>${esc(n.account)} · ${esc(n.operator_name || '')}${n.circle ? ' · ' + esc(n.circle) : ''}</span></div>
      <div class="end"><button class="mini" data-use="${i}">Use</button> <button class="mini" data-edit="${i}">Edit</button> <button class="mini" data-del="${i}">Delete</button></div></div>`).join('') : '<div class="empty">No saved numbers yet.</div>'}</div>
    <div class="card" id="nform"><b id="nft">Add a number</b>
      <label class="f" for="ns">Service</label><select class="in" id="ns">${svcs.map((s) => `<option value="${esc(s.key)}">${esc(s.name)}</option>`).join('')}</select>
      <label class="f" for="na">Number / ID</label><input class="in" id="na" maxlength="30" autocomplete="off">
      <label class="f" for="nn">Nickname</label><input class="in" id="nn" maxlength="24" placeholder="Maa, Baba, My number…">
      <label class="f" for="no">Operator</label><select class="in" id="no"></select>
      <div id="ncw"><label class="f" for="nc">Circle (state)</label><select class="in" id="nc"><option value="">Choose circle…</option>${S.config.circles.map((x) => `<option>${esc(x)}</option>`).join('')}</select></div>
      <div class="err" id="ner"></div><button class="btn" id="ngo" style="margin-top:12px">Save</button></div>${nav('profile')}`);
  const ns = document.getElementById('ns'), no = document.getElementById('no'), na = document.getElementById('na');
  const fillOps = () => { const s = svcByKey(ns.value); no.innerHTML = `<option value="">Choose…</option>` + opsFor(s.category).map((o) => `<option value="${esc(o.code)}">${esc(o.name)}</option>`).join(''); document.getElementById('ncw').hidden = s.category !== 'mobile'; };
  ns.onchange = fillOps; fillOps();
  let editing = null;
  document.querySelectorAll('[data-use]').forEach((b) => b.onclick = () => { const n = d.numbers[Number(b.dataset.use)]; S.draft = { service: n.service_key, operator: n.operator_code || '', circle: n.circle || '', account: n.account, amount: '' }; location.hash = '#/pay/' + n.service_key; });
  document.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => { const n = d.numbers[Number(b.dataset.edit)]; editing = n; ns.value = n.service_key; fillOps(); na.value = n.account; document.getElementById('nn').value = n.nickname; no.value = n.operator_code || ''; document.getElementById('nc').value = n.circle || ''; document.getElementById('nft').textContent = 'Edit number'; document.getElementById('nform').scrollIntoView({ behavior: 'smooth' }); });
  document.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { const n = d.numbers[Number(b.dataset.del)]; if (!confirmT('Delete ' + n.nickname + '?')) return; try { await api('/api/my-numbers/delete', { body: { service: n.service_key, account: n.account } }); toast('Deleted'); viewNumbers(); } catch (e) { toast(e.message); } });
  document.getElementById('ngo').onclick = async () => { const er = document.getElementById('ner'); er.textContent = '';
    const body = { service: ns.value, account: na.value, nickname: document.getElementById('nn').value, operator: no.value || undefined, circle: svcByKey(ns.value).category === 'mobile' ? document.getElementById('nc').value || undefined : undefined };
    try {
      if (editing && (editing.service_key !== body.service || editing.account !== String(body.account).trim().toUpperCase())) { await api('/api/my-numbers', { body }); await api('/api/my-numbers/delete', { body: { service: editing.service_key, account: editing.account } }); }
      else await api('/api/my-numbers', { body });
      toast('Saved ✓'); viewNumbers();
    } catch (e) { er.textContent = e.message; } };
}

// ---------------------------------------------------------------- support tickets ("Report a problem")
const TKS = { open: 'Open', replied: 'Replied', closed: 'Closed' };
const tkChip = (s) => `<span class="chipst tk-${esc(s)}">${esc(TKS[s] || s)}</span>`;
function tkItem(t) {
  const last = t.messages && t.messages.length ? t.messages[t.messages.length - 1] : null;
  return `<a class="item" href="#/ticket/${esc(t.ref)}"><div class="ic">${ic('chat')}</div><div class="mid"><b>${esc(t.category_label)}${t.customer_unread ? ' <span class="newreply">• new reply</span>' : ''}</b><span>${esc(t.operator_name || t.service_name || '')} ${esc(t.account || '')} · ${ago(t.updated_at)}</span>${last ? `<span class="tkmsg">${last.sender === 'admin' ? 'Shop: ' : 'You: '}${esc(last.body)}</span>` : ''}</div><div class="end">${tkChip(t.status)}</div></a>`;
}
async function viewReport(ref) {
  const [{ request: r }, cfg] = await Promise.all([api('/api/requests/' + encodeURIComponent(ref)), api('/api/tickets')]);
  render(`${backBar('Report a problem', '#/request/' + encodeURIComponent(ref))}
    <div class="card"><div class="kv"><span>Request</span><b>${esc(r.operator_name || r.service_name)} · ${esc(r.account)}</b></div><div class="kv"><span>Amount</span><b>${rs(r.amount)}</b></div><div class="kv"><span>Status</span><b>${chip(r.status)}</b></div></div>
    ${cfg.open >= cfg.max_open ? `<div class="err">You have ${cfg.open} open reports. Please wait for the shop to reply before opening more.</div>` : ''}
    <div class="card"><form id="tf"><label class="f" style="margin-top:0">What is the problem?</label>
      <div class="cats">${Object.entries(cfg.categories).map(([k, t], i) => `<label class="cat"><input type="radio" name="cat" value="${esc(k)}" ${i === 0 ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
      <label class="f" for="tm">Message</label><textarea class="in" id="tm" rows="5" maxlength="500" placeholder="Tell the shop what happened"></textarea><div class="small muted right" id="tc">0 / 500</div>
      <div class="err" id="er"></div><button class="btn" style="margin-top:12px">Send to shop</button></form></div>${nav('history')}`);
  const tm = document.getElementById('tm'); tm.oninput = () => { document.getElementById('tc').textContent = tm.value.length + ' / 500'; };
  document.getElementById('tf').onsubmit = async (e) => { e.preventDefault(); const er = document.getElementById('er'); er.textContent = ''; const btn = e.target.querySelector('button'); btn.disabled = true;
    try { const out = await api('/api/tickets', { body: { request_ref: r.ref, category: e.target.cat.value, message: tm.value } }); toast('Sent to the shop ✓'); location.hash = '#/ticket/' + out.ref; } catch (err) { er.textContent = err.message; btn.disabled = false; } };
}
async function viewTickets() {
  const d = await api('/api/tickets');
  render(`${backBar('My problem reports', '#/history')}<div class="list">${d.tickets.length ? d.tickets.map(tkItem).join('') : '<div class="empty">No reports yet. Open a request in History and tap “Report a problem”.</div>'}</div>${nav('history')}`);
}
async function viewTicket(ref) {
  const { ticket: t, request: r } = await api('/api/tickets/' + encodeURIComponent(ref));
  render(`${backBar('Problem report', '#/tickets')}
    <div class="card"><div class="kv"><span>Status</span><b>${tkChip(t.status)}</b></div><div class="kv"><span>Problem</span><b>${esc(t.category_label)}</b></div>
      ${r ? `<div class="kv"><span>Request</span><b><a href="#/request/${esc(r.ref)}">${esc(r.operator_name || r.service_name)} · ${esc(r.account)} · ${rs(r.amount)}</a></b></div>` : ''}<div class="kv"><span>Report ID</span><b>${esc(t.ref)}</b></div></div>
    <div class="thread">${t.messages.map((m) => `<div class="msg ${m.sender === 'customer' ? 'me' : ''}"><div>${esc(m.body)}</div><span>${m.sender === 'admin' ? 'Shop reply' : 'You'} · ${when(m.created_at)}</span></div>`).join('')}</div>
    ${t.status === 'closed' ? '<p class="small muted center pad">This report is closed. Still need help? Open the request and report again, or WhatsApp the shop from Help.</p>'
      : `<div class="card"><form id="rf"><label class="f" for="rm" style="margin-top:0">Add a message</label><textarea class="in" id="rm" rows="3" maxlength="500"></textarea><div class="err" id="er"></div><button class="btn ghost" style="margin-top:10px">Send</button></form></div>`}${nav('history')}`);
  const f = document.getElementById('rf'); if (f) f.onsubmit = async (e) => { e.preventDefault(); const er = document.getElementById('er'); er.textContent = '';
    try { await api(`/api/tickets/${encodeURIComponent(t.ref)}/reply`, { body: { message: f.rm.value } }); toast('Sent ✓'); viewTicket(t.ref); } catch (err) { er.textContent = err.message; } };
}

// ---------------------------------------------------------------- wallet
const WKIND = { cashback: 'Cashback', wallet_used: 'Used for payment', admin_add: 'Added by shop', admin_deduct: 'Deducted by shop', topup: 'Money added' };
async function viewWallet() {
  const w = await api('/api/wallet'); const add = S.config.wallet.add_money;
  render(`${backBar('Wallet')}
    <div class="wallet" style="margin-top:0"><div class="lbl">Available balance</div><div class="bal">${rs(w.available)}</div>
      <div class="row">${w.on_hold > 0 ? `<span class="chip">On hold ${rs(w.on_hold)}</span>` : ''}<span class="chip">Total ${rs(w.balance)}</span></div>
      <div class="wnote">Wallet = cashback store credit. ${S.config.wallet.use_allowed ? 'Use it on your next recharge.' : ''}</div></div>
    ${w.holds.length ? `<div class="sec"><h2>On hold (pending requests)</h2></div><div class="list">${w.holds.map((h) => `<a class="item" href="#/request/${esc(h.ref)}"><div class="ic">${ic('history')}</div><div class="mid"><b>${esc(h.operator_name)} · ${esc(h.account)}</b><span>Returns to wallet if rejected</span></div><div class="end"><b>${rs(h.wallet_used)}</b></div></a>`).join('')}</div>` : ''}
    ${add ? `<div class="pad" style="padding-bottom:0"><a class="btn ghost" href="#/add-money">${ic('wallet')}Add money</a></div>` : ''}
    <div class="sec"><h2>Wallet history</h2></div>
    <div class="list">${w.tx.length ? w.tx.map((t) => `<div class="item"><div class="ic">${ic(t.amount >= 0 ? 'coin' : 'card')}</div><div class="mid"><b>${esc(WKIND[t.kind] || t.kind)}</b><span>${esc(t.note || '')} · ${ago(t.created_at)}</span></div><div class="end"><b style="color:${t.amount >= 0 ? 'var(--ok)' : 'var(--bad)'}">${t.amount >= 0 ? '+' : '−'}${rs(Math.abs(t.amount))}</b></div></div>`).join('') : '<div class="empty">No wallet activity yet. Cashback will show here.</div>'}</div>
    ${w.topups.length ? `<div class="sec"><h2>Add money requests</h2></div><div class="list">${w.topups.map((t) => `<div class="item"><div class="ic">${ic('wallet')}</div><div class="mid"><b>${rs(t.amount)}</b><span>UTR ${esc(t.utr)} · ${ago(t.created_at)}${t.reason ? ' · ' + esc(t.reason) : ''}</span></div><div class="end">${chip(t.status)}</div></div>`).join('')}</div>` : ''}
    ${nav('wallet')}`);
}
function viewAddMoney() {
  const W = S.config.wallet, P = S.config.payment;
  if (!W.add_money) { location.hash = '#/wallet'; return; }
  render(`${backBar('Add money', '#/wallet')}<div class="card">
    <label class="f" for="amt" style="margin-top:0">Amount</label><input class="in big" id="amt" inputmode="decimal" placeholder="₹ 0">
    <div class="small muted" style="margin-top:6px">Min ${rs(W.min_add)} · Max ${rs(W.max_add)}</div>
    <div id="pay"></div>
    <label class="f" for="utr">12-digit UTR after paying</label><input class="in big" id="utr" inputmode="numeric" maxlength="12" autocomplete="off">
    <div class="err" id="er"></div><button class="btn ok" id="sub" style="margin-top:14px">Submit</button></div>`);
  const amt = document.getElementById('amt'), payBox = document.getElementById('pay'), utr = document.getElementById('utr');
  amt.oninput = () => { const p = Math.round(Number(amt.value) * 100); payBox.innerHTML = p > 0 && P.upi_link ? `<a class="btn" style="margin-top:12px" href="${esc(upiLink(p, (S.config.app_name || 'B Pay') + ' wallet'))}">${ic('upi')}Pay ${rs(p)} with UPI</a>` : ''; };
  utr.oninput = () => { utr.value = utr.value.replace(/\D/g, '').slice(0, 12); };
  document.getElementById('sub').onclick = async (e) => {
    const er = document.getElementById('er'); er.textContent = ''; e.target.disabled = true;
    try { await api('/api/wallet/topup', { body: { amount: amt.value, utr: utr.value } }); toast('Sent! Shop will check and add it.'); location.hash = '#/wallet'; }
    catch (err) { er.textContent = err.message; e.target.disabled = false; }
  };
}

// ---------------------------------------------------------------- help + profile
function viewHelp() {
  const c = S.config; const wa = c.support_whatsapp || c.support_phone;
  render(`${backBar('Help')}
    <div class="list">${wa ? `<a class="item" href="https://wa.me/91${esc(wa)}" target="_blank" rel="noopener noreferrer"><div class="ic">${ic('whatsapp')}</div><div class="mid"><b>WhatsApp the shop</b><span>${esc(wa)}</span></div></a>` : ''}
      ${c.support_phone ? `<a class="item" href="tel:+91${esc(c.support_phone)}"><div class="ic">${ic('call')}</div><div class="mid"><b>Call the shop</b><span>${esc(c.support_phone)}</span></div></a>` : ''}</div>
    <div class="card faq" style="margin-top:12px">
      <details><summary>How does it work?</summary><p>Choose a service, pay the shop by UPI, then type the 12-digit UTR. The shop checks the payment and does your recharge. Status changes to Success.</p></details>
      <details><summary>What is UTR?</summary><p>A 12-digit number in your UPI app after payment (also called UPI Ref No. / Transaction ID). Payment details e dekhte paben. Each UTR works only once.</p></details>
      <details><summary>When do I get cashback?</summary><p>Only after the shop marks your request done. Cashback goes to your wallet once the recharge is done.</p></details>
      <details><summary>My request was rejected</summary><p>The reason is shown on the request. If you paid by UPI, contact the shop on WhatsApp for your money back. Wallet money on hold comes back automatically.</p></details>
      <details><summary>Can I add money to the wallet?</summary><p>${c.wallet.add_money ? 'Yes, from Wallet → Add money.' : 'No. The wallet holds only cashback (store credit).'}</p></details>
      <details><summary>OTP login?</summary><p>${c.login.phone_otp ? 'Yes — on the login screen choose "Login with phone OTP".' : 'Mobile OTP is not available yet. ' + (c.login.google ? 'Use Google sign-in or mobile + password.' : 'Use mobile number + password.')}</p></details>
    </div>
    <p class="tiny muted center pad">Operator suggestion uses public number-series data (in-mob-prefix, CC BY 4.0). Ported numbers can differ, so always check.</p>
    ${nav('')}`);
}
async function viewProfile() {
  await loadMe(); const m = S.me;
  render(`${backBar('Profile')}
    <div class="card"><form id="pf"><label class="f" for="nm" style="margin-top:0">Name</label><input class="in" id="nm" value="${esc(m.name)}" maxlength="60">
      <label class="f" for="mb">Mobile number</label><input class="in" id="mb" value="${esc(m.mobile)}" inputmode="numeric" maxlength="10" ${m.mobile ? 'disabled' : ''}>
      ${m.mobile ? '<div class="small muted" style="margin-top:6px">To change your mobile number, please contact the shop.</div>' : ''}
      ${dobField(m.dob)}
      <label class="f" for="em">Email (optional)</label><input class="in" id="em" type="email" maxlength="120" value="${esc(m.email)}">
      ${m.firebase ? '<div class="small muted" style="margin-top:8px">Google login linked ✓</div>' : ''}
      <div class="err" id="er1"></div><button class="btn" style="margin-top:14px">Save</button></form></div>
    ${m.mobile ? `<div class="card"><form id="pw"><b>${m.has_password ? 'Change password' : 'Set a password'}</b>
      ${m.has_password ? `<label class="f" for="cur">Current password</label><input class="in" id="cur" type="password" autocomplete="current-password">` : ''}
      <label class="f" for="nx">New password (10+ characters, not a common one)</label><input class="in" id="nx" type="password" autocomplete="new-password" minlength="10" maxlength="128">
      <div class="err" id="er2"></div><button class="btn ghost" style="margin-top:14px">Update password</button></form></div>` : ''}

    <div class="card" id="dlcard">${dlCardHtml()}</div>
    <div class="list"><a class="item" href="#/numbers"><div class="ic">${ic('star')}</div><div class="mid"><b>My numbers</b><span>Saved numbers with a nickname</span></div></a></div>
    <div class="pad"><button class="btn ghost" id="lo">${ic('logout')}Log out</button></div>
    <nav class="legal" aria-label="Policies" style="margin:4px 0 18px;font-size:13.5px;line-height:2;text-align:center"><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms</a> · <a href="/refund">Refund Policy</a><br><a href="/delete-account">Delete my account / data</a></nav>${nav('profile')}`);
  dlRefresh();
  document.getElementById('pf').onsubmit = async (e) => { e.preventDefault(); const er = document.getElementById('er1'); er.textContent = '';
    try { await api('/api/profile', { body: { name: e.target.nm.value, mobile: e.target.mb.disabled ? undefined : e.target.mb.value, dob: e.target.db.value, email: e.target.em.value } }); toast('Saved ✓'); } catch (err) { er.textContent = err.message; } };
  const pw = document.getElementById('pw'); if (pw) pw.onsubmit = async (e) => { e.preventDefault(); const er = document.getElementById('er2'); er.textContent = '';
    try { await api('/api/password', { body: { current: pw.cur ? pw.cur.value : '', next: pw.nx.value } }); toast('Password updated ✓'); pw.reset(); } catch (err) { er.textContent = err.message; } };
  document.getElementById('lo').onclick = async () => { try { await api('/api/auth/logout', { body: {} }); } catch (_) {} S.me = null; location.hash = '#/login'; };
}

// ---------------------------------------------------------------- router
async function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  try {
    // v21 speed: the shop config and the customer's own data are read at the same time (one round trip, not two)
    if (!S.config) { const cfgP = api('/api/config'); if (!S.me && !h.startsWith('/login')) { S.meP = loadMe(); S.meP.catch(() => {}); } S.config = (await cfgP).config; applyLangAttr(); }
    if (S.config.login.firebase && sessionStorage.getItem('bp_fb_redirect')) { try { const out = await FB.finishRedirect(S.config.login.firebase); if (out) return afterLogin(out); } catch (e) { toast(e.message); } }
    if (!S.me && await adminStillSignedIn()) return location.replace('/admin');
    if (h.startsWith('/login')) return viewLogin();
    if (!S.me) { try { const p = S.meP; S.meP = null; await (p || loadMe()); } catch (_) { return; } }
    if (S.me.need_mobile) return viewAddMobile();
    if (S.me.needs_profile) return viewCompleteProfile();
    let mm;
    if (h === '/') { await viewHome(); showA2hs(); return; }
    if ((mm = /^\/pay\/([a-z0-9_]+)$/.exec(h))) return viewDetails(mm[1]);
    if (h === '/review') return viewReview();
    if (h === '/done') return viewDone();
    if (h === '/history') return viewHistory();
    if ((mm = /^\/request\/([A-Z0-9]+)$/.exec(h))) return viewRequest(mm[1]);
    if ((mm = /^\/report\/([A-Z0-9]+)$/.exec(h))) return viewReport(mm[1]);
    if (h === '/tickets') return viewTickets();
    if (h === '/numbers') return viewNumbers();
    if ((mm = /^\/ticket\/([A-Z0-9]+)$/.exec(h))) return viewTicket(mm[1]);
    if (h === '/wallet') return viewWallet();
    if (h === '/add-money') return viewAddMoney();
    if (h === '/help') return viewHelp();
    if (h === '/profile') return viewProfile();
    location.hash = '#/';
  } catch (e) { if (e.needMobile) return; if (e.status !== 401) render(`<div class="pad"><div class="card"><b>Could not load</b><p class="muted">${esc(e.message)}</p><button class="btn" id="rl">Try again</button></div></div>`); const rl = document.getElementById('rl'); if (rl) rl.onclick = () => location.reload(); }
}
window.addEventListener('hashchange', route);
route();
})();
