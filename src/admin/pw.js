(() => {
const $ = (id) => document.getElementById(id);
const nx = $('nx');
nx.oninput = () => { const n = nx.value.length; $('len').textContent = n + ' / 12'; $('bar').style.width = Math.min(100, n / 16 * 100) + '%'; $('bar').className = n >= 12 ? 'good' : ''; };
async function post(p, b) { const r = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(b) }); let d = {}; try { d = await r.json(); } catch (_) {} if (!r.ok || d.ok === false) throw new Error(d.error || 'Failed'); return d; }
$('f').onsubmit = async (e) => {
  e.preventDefault(); $('er').textContent = '';
  if (nx.value.length < 12) { $('er').textContent = 'At least 12 characters, please.'; return; }
  if (nx.value !== $('nx2').value) { $('er').textContent = 'The two new passwords do not match.'; return; }
  $('go').disabled = true;
  try { await post('/admin/api/password', { current: $('cur').value, next: nx.value }); location.replace('/admin'); }
  catch (err) { $('er').textContent = err.message; $('go').disabled = false; }
};
$('lo').onclick = async () => { try { await post('/admin/api/logout', {}); } catch (_) {} location.replace('/staff-login'); };
})();
