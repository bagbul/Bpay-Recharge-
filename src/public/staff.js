(() => {
'use strict';
const $ = (id) => document.getElementById(id);
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
  let d = {}; try { d = await r.json(); } catch (_) {}
  if (!r.ok || d.ok === false) throw new Error(d.error || 'Sign-in failed');
  return d;
}
const go = (d) => {
  if (!d) return;
  // Not the admin Google account: nothing admin opens. A customer finishes sign-in in the customer app.
  if (d.step) { $('er').textContent = 'This Google account is not the shop admin. Customers please use the main app.'; return; }
  if (d.admin !== false) { try { localStorage.setItem('bp_admin_dev', '1'); } catch (_) {} }
  location.replace(d.admin === false ? '/' : (d.redirect || '/admin'));
};
async function init() {
  let info = { password_login: true, firebase: null };
  try { $('rem').checked = localStorage.getItem('bp_admin_remember') !== '0'; $('rem').onchange = () => { try { localStorage.setItem('bp_admin_remember', $('rem').checked ? '1' : '0'); } catch (_) {} }; } catch (_) {}
  try { info = await (await fetch('/api/staff/info', { credentials: 'same-origin' })).json(); } catch (_) {}
  if (info.password_login) $('f').hidden = false; else $('off').hidden = false;
  if (info.firebase) {
    const b = $('gbtn'); b.hidden = false;
    b.onclick = async () => { $('er').textContent = ''; b.disabled = true; try { go(await FB.google(info.firebase, { remember: $('rem').checked })); } catch (e) { $('er').textContent = e.message; $('f').hidden = !info.password_login; } b.disabled = false; };
    try { go(await FB.finishRedirect(info.firebase)); } catch (e) { $('er').textContent = e.message; }
  }
  $('f').onsubmit = async (e) => {
    e.preventDefault(); $('er').textContent = ''; $('go').disabled = true;
    try { go(await post('/api/staff/login', { password: $('pw').value, remember: $('rem').checked })); }
    catch (err) { $('er').textContent = err.message; $('go').disabled = false; $('pw').value = ''; }
  };
}
init();
})();
