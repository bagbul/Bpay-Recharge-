// B Pay admin: the AI section (Team, Talk to Arjun, Marketing image/video/voice, Support drafts, AI settings). v21: its own file,
// loaded only when the owner opens the AI section (speed). Uses the admin panel's helpers through window.__bpAdm.
(() => {
const { A, ACTS, api, busy, chip, copy, esc, ic, route, rs, sheet, ticketSheet, toast, when } = window.__bpAdm;
// the AI section's own tabs: Team, Talk to Arjun, Marketing, Support drafts, AI settings
const aiTabs = (cur) => `<nav class="aitabs">${[['ai', '👥', 'Team'], ['aichat', '💬', 'Arjun'], ['aimkt', '📣', 'Marketing'], ['aisupport', '✉️', 'Support'], ['aiset', '⚙️', 'Settings']].map(([k, e, t]) => `<a href="#/${k}" data-go="#/${k}" class="${cur === k ? 'on' : ''}"><span aria-hidden="true">${e}</span><span>${t}</span></a>`).join('')}</nav>`;
async function viewAiSupport(v) {
  const d = await api('/ai/team'); A.ai = d; const r = d.agents.support; const [e, n, role] = AI_WHO.support;
  v.innerHTML = `${aiTabs('aisupport')}<div class="card aisheet" id="ai-support"><div class="aihd"><span class="aiav big" aria-hidden="true">${e}</span><span class="grow"><b data-noi18n>${n}</b><span class="airole">${role}</span></span>${aiBadge(r)}</div>
    <p class="small muted">Reply drafts for open tickets. You check and send.</p>${r ? `<div class="small muted aiwhen">Last run ${when(r.created_at)}</div>` : ''}${aiBody('support', r)}
    <button class="btn" data-act="airun" data-agent="support" style="margin-top:10px">${ic('refresh')}Run now</button></div>
    <a class="btn ghost" href="#/support" data-go="#/support">${ic('chat')}All tickets</a>`;
}
async function viewAiSet(v) {
  v.innerHTML = `${aiTabs('aiset')}<div class="card aiset" id="setai"><b>🤖 AI brain (Gemini)</b><div class="empty">Loading…</div></div>`;
  await aiBox(v.querySelector('#setai'));
}
const AI_AG = [['ceo', '👔', 'CEO', 'Daily briefing: what happened, 3 actions, warnings'], ['report', '📊', 'Report', 'End-of-day summary with numbers'],
  ['pending', '⏰', 'Pending', 'Requests waiting too long + a reminder'], ['support', '💬', 'Support', 'Reply drafts for open tickets. You check and send.'],
  ['marketing', '📣', 'Marketing', 'Facebook / Instagram post, image and video']];
const AI_NOTE = { nokey: 'No Gemini key saved. Built-in text used.', cap: 'Daily AI limit reached (set in Settings). Built-in text used.', invalid: 'Gemini key is invalid. Built-in text used.',
  quota: 'Free limit reached, try later. Built-in text used.', billing: 'Gemini is not available on the free plan for this request. Built-in text used.', blocked: 'Gemini refused this text. Built-in text used.', error: 'Gemini did not answer. Built-in text used.' };
const aiTxt = (s) => `<div class="aiout" data-noi18n>${esc(s || '').replace(/\n/g, '<br>')}</div>`;
const aiBadge = (r) => r ? (r.ai ? '<span class="chip st-success">✨ Gemini</span>' : '<span class="chip">Built-in</span>') : '';
function aiBody(k, r) {
  if (!r || !r.output) return '<p class="small muted">Not run yet. Tap Run now.</p>';
  const o = r.output;
  if (k === 'ceo') return `${aiTxt(o.summary)}${o.warnings && o.warnings.length ? `<div class="warnbox aiw"><b>⚠ Warnings</b><ul data-noi18n>${o.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    ${o.actions && o.actions.length ? `<b class="small">Suggested actions</b><ol class="aiact" data-noi18n>${o.actions.map((w) => `<li>${esc(w)}</li>`).join('')}</ol>` : ''}`;
  if (k === 'report') return aiTxt(o.text);
  if (k === 'pending') return `${aiTxt(o.reminder)}${o.items && o.items.length ? `<div class="ailist">${o.items.slice(0, 8).map((i) => `<a class="airow" href="#/pending" data-go="#/pending"><span data-noi18n>${esc(i.operator)} · ${rs(i.amount)}</span><b>${i.minutes} min</b></a>`).join('')}</div>` : ''}
    ${o.items && o.items.length ? `<button class="btn ghost sm" data-act="aicopy" data-text="${esc(o.reminder)}">${ic('copy')}Copy reminder</button>` : ''}`;
  if (k === 'support') return o.drafts && o.drafts.length ? `<div class="aidrafts">${o.drafts.map((d, i) => `<div class="aidraft"><div class="small muted"><span data-noi18n>${esc(d.customer || '')} · ${esc(d.request_ref || '')}</span> ${d.ai ? '✨' : ''}</div>
      ${d.last ? `<div class="small aiq" data-noi18n>“${esc(d.last)}”</div>` : ''}${aiTxt(d.reply)}<button class="btn sm" data-act="aiuse" data-i="${i}">${ic('chat')}Use this reply</button></div>`).join('')}</div>
      <p class="small muted">Nothing is sent by itself. "Use this reply" puts the text in the ticket reply box; you check it and tap Send.</p>` : '<p class="small muted">No open tickets. 🎉</p>';
  if (k === 'marketing') return `${aiTxt(o.caption)}<div class="small muted" data-noi18n>${esc((o.hashtags || []).join(' '))}</div>`;
  return '';
}
// the team, reel-style: a CEO card on top, then a grid of agent cards (avatar, name · role, status, preview, Run)
const AI_WHO = { ceo: ['👔', 'Arjun', 'CEO'], report: ['📊', 'Mitali', 'Accounts'], pending: ['⏰', 'Sourav', 'Operations'], support: ['💬', 'Priya', 'Support'], marketing: ['📣', 'Rana', 'Marketing'] };
const AI_BUSY = {};
const aiShortWhen = (iso) => { if (!iso) return ''; const d = new Date(iso); const today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : when(iso); };
const aiStatus = (k, r) => AI_BUSY[k] ? '<span class="aist busy">Working</span>' : r ? `<span class="aist done">Done · ${aiShortWhen(r.created_at)}</span>` : '<span class="aist idle">Idle</span>';
const aiPreview = (r) => { const o = r && r.output; if (!o) return ''; return String(o.summary || o.reminder || o.caption || '').split('\n')[0].slice(0, 120); };
async function viewAi(v) {
  const d = await api('/ai/team'); A.ai = d; const s = d.ai; const ceo = d.agents.ceo; const [ce, cn] = AI_WHO.ceo;
  const others = AI_AG.filter(([k]) => k !== 'ceo');
  v.innerHTML = `${aiTabs('ai')}${s.team_on ? '' : aiOffCard()}<div class="aiwrap"><div class="aitopbar"><h2 class="t">🤖 AI Team</h2><a class="aiset" href="#/aiset" data-go="#/aiset" aria-label="AI settings (Gemini key)">${ic('gear')}</a></div>
    <div class="aistat">${s.key_saved ? `<span class="chip st-success">Gemini ON</span> <span class="small" data-noi18n>${esc(s.model)}</span>` : '<span class="chip st-pending">No Gemini key</span> <span class="small">Built-in text until you add a key</span>'}</div>
    <div class="small aisub">Today ${s.used_today} / ${s.cap} AI calls${s.auto ? ' · Daily CEO + Report ON' : ''}</div>
    <div class="aiceo ${AI_BUSY.ceo ? 'busy' : ''}" id="ai-ceo"><div class="aihd"><span class="aiav big" aria-hidden="true">${ce}</span><span class="grow"><b data-noi18n>${cn}</b><span class="airole">CEO · Daily briefing</span></span>${aiStatus('ceo', ceo)}</div>
      ${aiBody('ceo', ceo)}
      <div class="aiteamrow">${others.map(([k]) => { const [e, n] = AI_WHO[k]; const r = d.agents[k]; return `<span class="aimini ${AI_BUSY[k] ? 'busy' : r ? 'done' : 'idle'}" title="${n}"><span aria-hidden="true">${e}</span><i data-noi18n>${n}</i></span>`; }).join('')}</div>
      <div class="aibar"><i style="width:${ceo ? 100 : 0}%"></i></div>
      <button class="btn aibtn" data-act="airun" data-agent="ceo">${ic('refresh')}Run now</button></div>
    <div class="aigridhd small">Your team</div>
    <div class="aigrid">${others.map(([k, , , desc]) => { const [e, n, role] = AI_WHO[k]; const r = d.agents[k];
      return `<div class="aicard ai-${k} ${AI_BUSY[k] ? 'busy' : ''}" id="ai-${k}"><div class="aihd"><span class="aiav" aria-hidden="true">${e}</span><span class="grow"><b data-noi18n>${n}</b><span class="airole">${role}</span></span></div>
        ${aiStatus(k, r)}<div class="aiprev" data-noi18n>${esc(aiPreview(r)) || `<span class="muted">${esc(BPL.tr(desc))}</span>`}</div>
        <div class="aibar"><i style="width:${r ? 100 : 0}%"></i></div>
        <div class="aicbtns">${k === 'marketing' ? `<a class="btn sm aibtn" href="#/aimkt" data-go="#/aimkt">${ic('star')}Open</a>` : `<button class="btn sm aibtn" data-act="airun" data-agent="${k}">Run</button><button class="btn sm ghost" data-act="aiopen" data-agent="${k}">View</button>`}</div></div>`; }).join('')}</div>
    <p class="small ainote">Free Gemini plan: Google may see the text sent to AI (totals and ticket text).</p>
    <p class="small aifoot">AI only reads your numbers. It never changes requests, wallets or settings, and never sends a message by itself.</p></div>`;
}
ACTS.aiopen = (el) => {
  const k = el.getAttribute('data-agent'); const r = A.ai && A.ai.agents[k]; const [e, n, role] = AI_WHO[k]; const desc = (AI_AG.find((x) => x[0] === k) || [])[3] || '';
  sheet(`<div class="aisheet"><div class="aihd"><span class="aiav big" aria-hidden="true">${e}</span><span class="grow"><b data-noi18n>${n}</b><span class="airole">${role}</span></span>${aiBadge(r)}</div>
    <p class="small muted">${desc}</p>${r ? `<div class="small muted aiwhen">Last run ${when(r.created_at)}${r.auto ? ' · daily run' : ''}</div>` : ''}${aiBody(k, r)}
    <div class="grid2" style="margin-top:10px"><button class="btn" data-act="airun" data-agent="${k}">${ic('refresh')}Run now</button><button class="btn ghost" data-close>Back</button></div></div>`);
};
ACTS.airun = async (el) => {
  const k = el.getAttribute('data-agent'); const inSheet = !!el.closest('#sheet'); if (AI_BUSY[k]) return;
  AI_BUSY[k] = true; el.disabled = true; el.textContent = BPL.tr('Working…');
  const card = document.getElementById('ai-' + k); if (card) { card.classList.add('busy'); const st = card.querySelector('.aist'); if (st) { st.className = 'aist busy'; st.textContent = BPL.tr('Working'); } }
  try { const r = await api('/ai/run', { body: { agent: k } }); toast(r.gemini === 'ok' ? BPL.tr('Done ✓') : BPL.tr(AI_NOTE[r.gemini] || 'Done ✓')); }
  catch (e) { toast(e.message); }
  AI_BUSY[k] = false; if (AI_VIEWS.includes(A.view)) { const y = window.scrollY; await route(); window.scrollTo(0, y); if (inSheet && A.view === 'ai') ACTS.aiopen({ getAttribute: () => k }); }
};
ACTS.aicopy = async (el) => { const t = el.getAttribute('data-text') || ''; try { await navigator.clipboard.writeText(t); toast(BPL.tr('Copied ✓')); } catch (_) { aiCopyFallback(t); } };
function aiCopyFallback(t) { const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(BPL.tr('Copied ✓')); } catch (_) { toast(BPL.tr('Could not copy')); } ta.remove(); }
// Support: fills the existing ticket reply box. It never sends; the owner taps Send in the ticket.
ACTS.aiuse = async (el) => {
  const run = A.ai && A.ai.agents.support; const dft = run && run.output && run.output.drafts[Number(el.getAttribute('data-i'))]; if (!dft) return;
  await ticketSheet(dft.ticket_id, () => route());
  const tr = $sheet.querySelector('#tr'); if (!tr) { toast(BPL.tr('This ticket is closed')); return; }
  tr.value = dft.reply.slice(0, 1000); tr.dispatchEvent(new Event('input')); tr.focus(); toast(BPL.tr('Reply filled. Check it, then tap Send.'));
};

// ----- Marketing: captions from the server, the IMAGE and the VIDEO drawn here in the browser (canvas + MediaRecorder)
const MK = { out: null, img: null, imgUrl: '', vid: null, vidUrl: '', vidType: '', fmt: 'square', logo: null, keys: {} };
const MK_FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Bengali","Noto Sans Devanagari",Arial,sans-serif';
function mkLogo() { return new Promise((res) => { if (MK.logo) return res(MK.logo); const im = new Image(); im.onload = () => { MK.logo = im; res(im); }; im.onerror = () => res(null); im.src = '/logo.png'; }); }
function mkWrap(c, text, maxW) { const words = String(text || '').split(/\s+/).filter(Boolean); const lines = []; let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (c.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; } if (line) lines.push(line); return lines; }
function mkFit(c, text, maxW, size, weight, maxLines) { let s = size; for (; s > 24; s -= 4) { c.font = `${weight} ${s}px ${MK_FONT}`; if (mkWrap(c, text, maxW).length <= maxLines) break; } c.font = `${weight} ${s}px ${MK_FONT}`; return { size: s, lines: mkWrap(c, text, maxW).slice(0, maxLines) }; }
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const back = (x) => { x = Math.min(1, Math.max(0, x)); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
// One frame. t = seconds into the video (null = the finished still image).
function mkDraw(cv, o, t) {
  const c = cv.getContext('2d'); const W = cv.width, H = cv.height; const u = W / 1080; const still = t === null; const T = still ? 99 : t;
  const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#4F46E5'); g.addColorStop(1, '#7C3AED'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  // soft moving circles
  c.save(); c.globalAlpha = 0.14; c.fillStyle = '#A5F3FC';
  for (let i = 0; i < 5; i++) { const a = (still ? 0 : T * 0.6) + i * 1.3; c.beginPath(); c.arc(W * (0.15 + 0.18 * i) + Math.cos(a) * 40 * u, H * (0.2 + 0.15 * ((i * 7) % 5)) + Math.sin(a) * 40 * u, (90 + 30 * (i % 3)) * u, 0, Math.PI * 2); c.fill(); }
  c.restore();
  const cx = W / 2; const tall = H > W * 1.3; const top = tall ? 400 * u : 60 * u;
  // logo + shop name
  const lp = still ? 1 : back(T / 0.9); const ls = (tall ? 170 : 130) * u * lp;
  if (MK.logo && ls > 1) { c.save(); c.shadowColor = 'rgba(0,0,0,.25)'; c.shadowBlur = 24 * u; c.drawImage(MK.logo, cx - ls / 2, top, ls, ls); c.restore(); }
  c.globalAlpha = still ? 1 : ease((T - 0.5) / 0.6); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  c.font = `800 ${48 * u}px ${MK_FONT}`; c.fillText(o.shop || 'B Pay', cx, top + (tall ? 170 : 130) * u + 62 * u); c.globalAlpha = 1;
  // headline (slides up)
  let y = top + (tall ? 330 : 245) * u + (tall ? 80 * u : 0);
  const hp = still ? 1 : ease((T - 1.4) / 0.7);
  if (hp > 0) { c.globalAlpha = hp; const f = mkFit(c, o.headline, W - 140 * u, 104 * u, 900, 2); f.lines.forEach((ln, i) => { c.fillText(ln, cx, y + (1 - hp) * 60 * u + i * f.size * 1.12 + f.size * 0.8); }); y += f.lines.length * f.size * 1.12 + 20 * u; c.globalAlpha = 1; }
  else y += 130 * u;
  // sub line
  const sp = still ? 1 : ease((T - 2.3) / 0.7);
  if (sp > 0) { c.globalAlpha = sp; c.fillStyle = '#E0E7FF'; const f = mkFit(c, o.sub, W - 160 * u, 50 * u, 600, 3); f.lines.forEach((ln, i) => c.fillText(ln, cx, y + i * f.size * 1.25 + f.size)); y += f.lines.length * f.size * 1.25 + 30 * u; c.globalAlpha = 1; c.fillStyle = '#fff'; }
  else y += 100 * u;
  // the offer badge (₹ amount, or the % from the text), pops in; sized to the room left above the button and the footer
  const pm = /(\d+(?:\.\d+)?)\s?%/.exec([o.headline, o.sub, o.brief].join(' '));
  const badge = o.amount ? '₹' + Number(o.amount).toLocaleString('en-IN') : pm ? pm[1] + '%' : '🔥';
  const room = H - 150 * u - y - (110 + 40 + 30) * u; const r = Math.max(60 * u, Math.min((tall ? 210 : 125) * u, room / 2));
  const by = y + r + 10 * u; const bp = still ? 1 : back((T - 3.6) / 0.6);
  if (bp > 0.01) { const rr = r * bp; c.save(); c.fillStyle = '#FDE047'; c.shadowColor = 'rgba(0,0,0,.25)'; c.shadowBlur = 30 * u; c.beginPath(); c.arc(cx, by, rr, 0, Math.PI * 2); c.fill(); c.restore();
    c.fillStyle = '#3730A3'; const f = mkFit(c, badge, rr * 1.55, rr * 0.8, 900, 1); c.fillText(f.lines[0] || '', cx, by + f.size * 0.36); c.fillStyle = '#fff'; }
  y = by + r + 30 * u;
  // call to action (pulses), footer
  const cp = still ? 1 : ease((T - 5.2) / 0.5);
  if (cp > 0) { const pulse = still ? 1 : 1 + 0.04 * Math.sin((T - 5.2) * 8); c.globalAlpha = cp; c.font = `800 ${52 * u}px ${MK_FONT}`; const tw = Math.min(W - 160 * u, c.measureText(o.cta).width + 120 * u); const bh = 104 * u * pulse, bw = tw * pulse;
    const byy = Math.min(H - 150 * u - bh, y); c.fillStyle = '#fff'; c.beginPath(); if (c.roundRect) c.roundRect(cx - bw / 2, byy, bw, bh, bh / 2); else c.rect(cx - bw / 2, byy, bw, bh); c.fill();
    c.fillStyle = '#4F46E5'; c.fillText(o.cta, cx, byy + bh / 2 + 18 * u); c.globalAlpha = 1; c.fillStyle = '#fff'; }
  const fp = still ? 1 : ease((T - 6) / 0.6);
  if (fp > 0) { c.globalAlpha = fp; c.font = `600 ${38 * u}px ${MK_FONT}`; c.fillStyle = '#E0E7FF'; c.fillText([o.phone ? '📞 ' + o.phone : '', 'bpay.sites.tab.bot'].filter(Boolean).join('  ·  '), cx, H - 80 * u); c.globalAlpha = 1; }
}
function mkData() {
  const o = MK.out || {}; const v = (id) => { const e = document.getElementById(id); return e ? e.value : ''; };
  return { shop: (A.ai && A.ai.shop.name) || 'B Pay', phone: (A.ai && A.ai.shop.phone) || '', headline: v('mkhead') || o.headline || 'B Pay', sub: v('mksub') || o.sub || '', cta: v('mkcta') || o.cta || 'Recharge now', amount: o.amount || 0, brief: o.brief || '' };
}
async function mkImage() {
  await mkLogo(); const cv = document.getElementById('mkcv'); if (!cv) return null; cv.width = 1080; cv.height = 1080; mkDraw(cv, mkData(), null);
  return new Promise((res) => cv.toBlob((b) => { MK.img = b; if (MK.imgUrl) URL.revokeObjectURL(MK.imgUrl); MK.imgUrl = b ? URL.createObjectURL(b) : ''; MK.keys.img = ''; res(b); }, 'image/jpeg', 0.92));
}
// MP4 (H.264 + AAC) first: it plays in WhatsApp, Facebook and Instagram. WebM only when this browser cannot record MP4.
function mkPickType(audio) {
  if (!window.MediaRecorder) return '';
  const list = audio ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const t of list) { try { if (MediaRecorder.isTypeSupported(t)) return t; } catch (_) {} }
  return '';
}
let MK_SECS = 8;
// v21: the video's sound = the owner's recorded voice or the AI voice (Gemini TTS), plus optional soft music made here with WebAudio.
// Everything goes through one AudioContext into a MediaStream track recorded together with the canvas, so it stays in sync.
const MK_VOICE_AT = 0.6; // the voice starts 0.6 s in
function mkSecsFor() { const d = MK.voiceBuf ? MK.voiceBuf.duration : 0; return d ? Math.min(12, Math.max(8, Math.ceil(d + MK_VOICE_AT + 1.2))) : 8; }
function mkMusic(ac, dest, secs) {
  const g = ac.createGain(); g.gain.value = 0.0001; g.connect(dest); const t0 = ac.currentTime;
  g.gain.exponentialRampToValueAtTime(0.05, t0 + 0.8); g.gain.setValueAtTime(0.05, t0 + secs - 1); g.gain.exponentialRampToValueAtTime(0.0001, t0 + secs);
  const notes = [261.63, 329.63, 392.0, 523.25, 392.0, 329.63]; // a soft C-major arpeggio loop
  for (let i = 0, t = 0; t < secs; i++, t += 0.4) { const o = ac.createOscillator(); const e = ac.createGain(); o.type = 'sine'; o.frequency.value = notes[i % notes.length] / (i % 12 < 6 ? 1 : 1.122);
    e.gain.setValueAtTime(0.0001, t0 + t); e.gain.exponentialRampToValueAtTime(1, t0 + t + 0.03); e.gain.exponentialRampToValueAtTime(0.0001, t0 + t + 0.38); o.connect(e); e.connect(g); o.start(t0 + t); o.stop(t0 + t + 0.4); }
}
async function mkVideo(onProgress, ac) {
  await mkLogo(); const withAudio = !!(MK.voiceBuf || MK.music); const type = mkPickType(withAudio); if (!type) throw new Error(BPL.tr('This phone cannot make videos here. Use the image.'));
  MK_SECS = mkSecsFor();
  const cv = document.createElement('canvas'); cv.width = 1080; cv.height = MK.fmt === 'vertical' ? 1920 : 1080; const o = mkData(); mkDraw(cv, o, 0);
  const vstream = cv.captureStream(30); let stream = vstream; let dest = null;
  if (withAudio) {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') await ac.resume();
    dest = ac.createMediaStreamDestination(); stream = new MediaStream([...vstream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  }
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5000000, ...(withAudio ? { audioBitsPerSecond: 128000 } : {}) }); const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise((res) => { rec.onstop = res; });
  rec.start(250); const t0 = performance.now();
  if (withAudio) {
    if (MK.voiceBuf) { const src = ac.createBufferSource(); src.buffer = MK.voiceBuf; const g = ac.createGain(); g.gain.value = 1; src.connect(g); g.connect(dest); src.start(ac.currentTime + MK_VOICE_AT); }
    if (MK.music) mkMusic(ac, dest, MK_SECS);
  }
  await new Promise((res) => { const step = () => { const t = (performance.now() - t0) / 1000; mkDraw(cv, o, Math.min(t, MK_SECS)); if (onProgress) onProgress(Math.min(1, t / MK_SECS));
    if (t >= MK_SECS) return res(); (document.hidden ? setTimeout(step, 33) : requestAnimationFrame(step)); }; step(); });
  rec.stop(); await done; stream.getTracks().forEach((tr) => tr.stop());
  const base = type.split(';')[0]; const blob = new Blob(chunks, { type: base });
  MK.vid = blob; MK.vidType = base; MK.vidMime = type; MK.vidAudio = withAudio; if (MK.vidUrl) URL.revokeObjectURL(MK.vidUrl); MK.vidUrl = URL.createObjectURL(blob); MK.keys.vid = '';
  return blob;
}
window.__bpMk = { mkDraw, mkVideo, mkImage, MK }; // used by the local screenshot / sample-video script
const mkExt = (b) => (b.type.includes('mp4') ? 'mp4' : b.type.includes('webm') ? 'webm' : 'jpg');
function mkDownload(blob, name) { const a = document.createElement('a'); const u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(u); a.remove(); }, 4000); }
const mkCaption = () => { const c = document.getElementById('mkcap'); return c ? c.value : ''; };
async function mkCopyCaption(silent) { const t = mkCaption(); try { await navigator.clipboard.writeText(t); if (!silent) toast(BPL.tr('Caption copied ✓')); return true; } catch (_) { if (!silent) aiCopyFallback(t); return false; } }
async function mkShare(blob, name) {
  const f = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    await mkCopyCaption(true);
    try { await navigator.share({ files: [f], text: mkCaption(), title: 'B Pay' }); toast(BPL.tr('Caption copied: paste it in your post')); } catch (e) { if (e && e.name !== 'AbortError') toast(e.message); }
  } else { mkDownload(blob, name); toast(BPL.tr('Sharing files is not supported here. Downloaded instead.')); }
}
async function mkUpload(blob) {
  const res = await fetch('/admin/api/ai/media', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': blob.type.split(';')[0] }, body: blob });
  let d = null; try { d = await res.json(); } catch (_) {} if (!res.ok || !d || !d.ok) throw new Error((d && d.error) || 'Upload failed'); return d.key;
}
async function viewAiMkt(v) {
  if (!A.ai) A.ai = await api('/ai/team');
  const d = A.ai; const last = d.agents.marketing; if (!MK.out && last && last.output) MK.out = last.output;
  const o = MK.out; const meta = d.ai.meta; const lang = (o && o.lang) || d.ai.ai_lang || 'bn'; // v21: posts default to the AI language (Bangla)
  v.innerHTML = `${aiTabs('aimkt')}<h2 class="t">📣 Marketing</h2>
    <div class="card"><b>Post brief</b><p class="small muted" style="margin:4px 0 8px">Write the offer in a few words, or tap an active offer. Empty = your active offers.</p>
      ${d.offers.length ? `<div class="mkoffers">${d.offers.map((t, i) => `<button class="mini" data-act="mkoffer" data-i="${i}"><span data-noi18n>${esc(t)}</span></button>`).join('')}</div>` : ''}
      <div class="mkoffers"><button class="mini hotchip" data-act="mkchip" data-t="Upto 5% cashback">⚡ Upto 5% cashback</button></div>
      <textarea class="in" id="mkbrief" rows="2" maxlength="300" placeholder="e.g. Diwali offer: 5% cashback on every Jio recharge">${esc((o && o.brief) || '')}</textarea><div id="mkwarn"></div>
      <div class="grid2"><div><label class="f" for="mkamt">₹ amount (optional)</label><input class="in" id="mkamt" inputmode="numeric" maxlength="6" value="${o && o.amount ? esc(o.amount) : ''}"></div>
        <div><label class="f" for="mkop">Operator (optional)</label><select class="in" id="mkop">${['', 'Jio', 'Airtel', 'Vi', 'BSNL', 'DTH'].map((x) => `<option value="${x}" ${o && o.operator === x ? 'selected' : ''}>${x || '—'}</option>`).join('')}</select></div></div>
      <label class="f" for="mklang">Post language</label><select class="in" id="mklang" data-noi18n>${[['bn', ' (Bengali)'], ['en', ''], ['hi', ' (Hindi)']].map(([k, t]) => `<option value="${k}" ${lang === k ? 'selected' : ''}>${esc(BPL.LABEL[k] + t)}</option>`).join('')}</select>
      ${d.ai.team_on ? '<button class="btn" data-act="mkrun" style="margin-top:10px">✨ Write post</button>' : '<button class="btn" data-act="mkrun" data-builtin="1" style="margin-top:10px">Make image + video (AI Team is off: built-in text)</button>'}<div class="small muted" id="mknote"></div></div>
    <div id="mkout">${o ? '' : '<p class="small muted">Tap ✨ Write post to make the caption, the image and the video.</p>'}</div>`;
  const br = document.getElementById('mkbrief'); if (br) br.addEventListener('input', mkWarn);
  mkWarn(); if (o) await mkRender();
}
async function mkRender() {
  const box = document.getElementById('mkout'); if (!box) return; const o = MK.out; const meta = A.ai.ai.meta;
  box.innerHTML = `<div class="card"><b>Caption</b><textarea class="in" id="mkcap" rows="6" maxlength="2200" data-noi18n>${esc(o.caption + '\n\n' + (o.hashtags || []).join(' '))}</textarea>
      <button class="btn ghost" data-act="mkcopy" style="margin-top:8px">${ic('copy')}Copy caption</button></div>
    <div class="card"><b>Image (square)</b><div class="grid2 mkedit"><div><label class="f" for="mkhead">Big text</label><input class="in" id="mkhead" maxlength="60" value="${esc(o.headline)}" data-noi18n></div><div><label class="f" for="mkcta">Button text</label><input class="in" id="mkcta" maxlength="30" value="${esc(o.cta)}" data-noi18n></div></div>
      <label class="f" for="mksub">Small text</label><input class="in" id="mksub" maxlength="90" value="${esc(o.sub)}" data-noi18n>
      <canvas id="mkcv" class="mkcv" width="1080" height="1080"></canvas>
      <div class="grid2"><button class="btn ghost" data-act="mkimgdl">${ic('download')}Download image</button><button class="btn" data-act="mkimgshare">${ic('upload')}Share</button></div>
      <button class="btn ghost sm" data-act="mkredraw" style="margin-top:6px">${ic('refresh')}Redraw image</button></div>
    <div class="card"><b>Video (8–12 seconds)</b><div class="filters" id="mkfmt">${[['square', 'Square 1080×1080'], ['vertical', 'Vertical 1080×1920 (Reels / Status)']].map(([k, t]) => `<button data-act="mkfmt" data-f="${k}" class="${MK.fmt === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      ${mkVoiceHtml()}
      <button class="btn" data-act="mkvid" id="mkvidbtn">🎬 Make video</button><div class="small muted" id="mkvp"></div>
      <div id="mkvbox">${MK.vidUrl ? mkVidHtml() : ''}</div></div>
    <div class="card"><b>Auto-post</b>${meta.enabled ? `<div class="grid2" style="margin-top:8px"><button class="btn ghost" data-act="mkfb" data-what="img">Post image to Facebook Page</button><button class="btn ghost" data-act="mkfb" data-what="vid">Post video to Facebook Page</button></div>
      ${meta.ig_saved ? `<div class="grid2" style="margin-top:8px"><button class="btn ghost" data-act="mkig" data-what="img">Post image to Instagram</button><button class="btn ghost" data-act="mkig" data-what="vid">Post video to Instagram (Reel)</button></div>` : '<p class="small muted">Instagram auto-post: add the Instagram business ID in Settings. Until then use Share.</p>'}
      <div class="small" id="mkpost"></div>`
      : '<p class="small muted">Posting straight to your Facebook Page / Instagram is OFF. Use Share: on your phone pick Facebook, Instagram or WhatsApp. To turn auto-post on, add your Page ID and Page access token in Settings → AI brain.</p>'}</div>`;
  await mkImage();
  for (const id of ['mkhead', 'mksub', 'mkcta']) { const e = document.getElementById(id); if (e) e.onchange = () => { mkImage(); MK.vid = null; mkWarn(); }; }
  mkWarn();
}
const mkVidHtml = () => `<video class="mkvid" src="${MK.vidUrl}" controls playsinline loop ${MK.vidAudio ? '' : 'muted'}></video><div class="small muted">${MK.vidType.includes('mp4') ? 'MP4' : 'WebM'} · ${MK_SECS} s · ${(MK.vid.size / 1048576).toFixed(1)} MB${MK.vidAudio ? ' · 🔊 with sound' : ''}</div>
  ${MK.vidType.includes('mp4') && MK.vidAudio && !/mp4a/.test(MK.vidMime || '') ? '<div class="small muted">Sound saved as Opus. If WhatsApp plays it without sound on some phone, share it to Facebook / Instagram, or send the image + caption.</div>' : ''}
  ${MK.vidType.includes('mp4') ? '' : '<div class="warnbox small">This phone made a WebM video. WhatsApp and Instagram may not play WebM: open B Pay in Chrome on Android to get MP4, or share the image.</div>'}
  <div class="grid2"><button class="btn ghost" data-act="mkviddl">${ic('download')}Download video</button><button class="btn" data-act="mkvidshare">${ic('upload')}Share</button></div>`;
ACTS.mkoffer = (el) => { const t = A.ai.offers[Number(el.getAttribute('data-i'))]; const b = document.getElementById('mkbrief'); if (b && t) b.value = t; };
ACTS.mkrun = async (el) => {
  if (el.getAttribute('data-builtin')) { MK.out = mkBuiltin(); MK.vid = null; if (MK.vidUrl) URL.revokeObjectURL(MK.vidUrl); MK.vidUrl = ''; await mkRender(); return; }
  el.disabled = true; const note = document.getElementById('mknote'); note.textContent = BPL.tr('Writing…');
  try {
    const r = await api('/ai/run', { body: { agent: 'marketing', lang: document.getElementById('mklang').value, brief: document.getElementById('mkbrief').value, amount: document.getElementById('mkamt').value, operator: document.getElementById('mkop').value } });
    MK.out = r.run.output; MK.vid = null; if (MK.vidUrl) URL.revokeObjectURL(MK.vidUrl); MK.vidUrl = ''; A.ai.agents.marketing = r.run; A.ai.ai = r.ai;
    note.textContent = r.gemini === 'ok' ? BPL.tr('✨ Written by Gemini') : BPL.tr(AI_NOTE[r.gemini] || ''); await mkRender();
  } catch (e) { note.textContent = e.message; }
  el.disabled = false;
};
ACTS.mkcopy = () => mkCopyCaption(false);
ACTS.mkredraw = () => { mkImage(); MK.vid = null; };
ACTS.mkimgdl = async () => { const b = MK.img || await mkImage(); if (b) mkDownload(b, 'bpay-offer.jpg'); };
ACTS.mkimgshare = async () => { const b = MK.img || await mkImage(); if (b) await mkShare(b, 'bpay-offer.jpg'); };
ACTS.mkfmt = (el) => { MK.fmt = el.getAttribute('data-f'); document.querySelectorAll('#mkfmt button').forEach((b) => b.classList.toggle('on', b === el)); };
ACTS.mkvid = async (el) => {
  let ac = null; if (MK.voiceBuf || MK.music) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch (_) { ac = null; } } // made inside the tap so the phone allows sound
  el.disabled = true; const p = document.getElementById('mkvp');
  try { await mkVideo((x) => { p.textContent = BPL.tr('Making video…') + ' ' + Math.round(x * 100) + '%'; }, ac); p.textContent = ''; document.getElementById('mkvbox').innerHTML = mkVidHtml(); }
  catch (e) { p.textContent = e.message; }
  el.disabled = false;
};
ACTS.mkviddl = () => { if (MK.vid) mkDownload(MK.vid, 'bpay-offer.' + mkExt(MK.vid)); };
ACTS.mkvidshare = async () => { if (MK.vid) await mkShare(MK.vid, 'bpay-offer.' + mkExt(MK.vid)); };
async function mkPost(el, where) {
  const what = el.getAttribute('data-what'); const out = document.getElementById('mkpost');
  const blob = what === 'vid' ? MK.vid : (MK.img || await mkImage()); if (!blob) { out.textContent = BPL.tr('Make the video first'); return; }
  if (!confirm(BPL.tr(where === 'fb' ? 'Post this to your Facebook Page now?' : 'Post this to Instagram now?'))) return;
  el.disabled = true; out.textContent = BPL.tr('Posting…');
  try {
    const kk = what === 'vid' ? 'vid' : 'img'; if (!MK.keys[kk]) MK.keys[kk] = await mkUpload(blob);
    let r = await api('/ai/social/' + where, { body: { media_key: MK.keys[kk], caption: mkCaption() } });
    for (let i = 0; r.pending && i < 36; i++) { out.textContent = BPL.tr('Instagram is processing the video…'); await new Promise((z) => setTimeout(z, 5000)); r = await api('/ai/social/ig-publish', { body: { container: r.container }, quiet: true }); }
    out.textContent = r.posted ? BPL.tr('Posted ✓') : BPL.tr('Still processing. Check Instagram in a few minutes.');
  } catch (e) { out.textContent = e.message; }
  el.disabled = false;
}
ACTS.mkfb = (el) => mkPost(el, 'fb');
ACTS.mkig = (el) => mkPost(el, 'ig');

// ----- Settings → AI brain (Gemini) + Facebook / Instagram (owner only; the key and the token are write-only)
const AI_HELP_EN = `<ol class="small bphelp"><li>Open <b>aistudio.google.com</b> and sign in with your Gmail.</li><li>Tap <b>Get API key</b>.</li><li>Tap <b>Create API key</b>.</li><li>Copy the key.</li><li>Paste it here and tap Save, then Test.</li></ol><p class="small muted">The free plan is enough for a small shop (this app stops at your daily limit). Never send the key to anyone. Images and videos are made in this app, so no paid image plan is needed.</p>`;
const META_HELP_EN = `<p class="small muted">Optional. Needs a Facebook Page, an Instagram Business account linked to it, and a Page access token with permission to post (from Meta's developer tools). Without it, use Share and pick Facebook or Instagram on your phone.</p>`;
// the Bengali / Hindi help sits in i18n-admin.js (window.BP_AI_HELP) with the other translations
const AIH = () => window.BP_AI_HELP || { gemini: {}, meta: {} };
const aiHelp = () => `<div data-noi18n>${(BPL.lang !== 'en' && AIH().gemini[BPL.lang]) || AI_HELP_EN}</div>`;
const metaHelp = () => `<div data-noi18n>${(BPL.lang !== 'en' && AIH().meta[BPL.lang]) || META_HELP_EN}</div>`;
const AI_TEST = { ok: 'OK', invalid: 'Invalid key', quota: 'Free limit reached, try later', cap: 'Daily AI limit reached', billing: 'Not available on the free plan', blocked: 'Refused', error: 'Error, try again later', nokey: 'No key' };
async function aiBox(box) {
  if (!box) return;
  let s; try { s = (await api('/ai/settings')).ai; } catch (e) { box.innerHTML = `<b>🤖 AI brain (Gemini)</b><div class="warnbox">${esc(e.message)}</div>`; return; }
  const mt = s.meta;
  box.innerHTML = `<div class="setrow aimaster"><div class="mid"><b>🤖 AI Team</b><span>${s.team_on ? 'ON: agents, chat and AI voice can run' : 'OFF: no agent runs and no Gemini call. The built-in image and video still work.'}</span></div><label class="sw"><input type="checkbox" id="aion" role="switch" aria-label="AI Team ON or OFF" ${s.team_on ? 'checked' : ''}><span></span></label></div>
    <label class="f" for="ailang">AI language (what Arjun and the team speak)</label><select class="in" id="ailang">${[['bn', 'Bangla (default)'], ['en', 'English'], ['hi', 'Hindi']].map(([k, t]) => `<option value="${k}" ${s.ai_lang === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <b style="display:block;margin-top:12px">🤖 AI brain (Gemini)</b><p class="small muted" style="margin:4px 0 8px">The AI Team uses your own free Google Gemini key. Without a key it still works with built-in text.</p>
    <label class="f" for="aikey">Gemini API key ${s.key_saved ? `<span class="chip st-success">saved · …${esc(s.key_last4)}</span>` : '<span class="chip st-pending">not saved</span>'}</label>
    <input class="in mono" id="aikey" type="password" value="" autocomplete="new-password" spellcheck="false" placeholder="${s.key_saved ? 'paste a new key to replace it' : 'paste the key here'}">
    <div class="grid2"><div><label class="f" for="aimodel">Model</label><select class="in" id="aimodel" data-noi18n>${s.models.map((x) => `<option value="${x}" ${x === s.model ? 'selected' : ''}>${x}${x === s.default_model ? ' (default)' : x === 'gemini-3.5-flash-lite' ? ' (lite)' : x === 'gemini-flash-latest' ? ' (auto newest)' : ''}</option>`).join('')}</select></div>
      <div><label class="f" for="aicap">AI calls per day (max)</label><input class="in" id="aicap" inputmode="numeric" maxlength="4" value="${s.cap}"></div></div>
    <label class="f" for="aipmin">Pending agent: waiting more than (minutes)</label><input class="in" id="aipmin" inputmode="numeric" maxlength="4" value="${s.pending_min}">
    <div class="setrow"><div class="mid"><b>Daily CEO + Report</b><span>CEO after 8 AM, Report after 9 PM, the first time you open the admin</span></div><label class="sw"><input type="checkbox" id="aiauto" ${s.auto ? 'checked' : ''}><span></span></label></div>
    <div class="err" id="aier"></div>
    <div class="grid2" style="margin-top:8px"><button class="btn ghost" id="aitest" ${s.key_saved ? '' : 'disabled'}>Test</button><button class="btn" id="aisave">Save</button></div>
    <div id="aires" class="small" style="margin-top:6px"></div>
    ${s.last_test ? `<div class="small muted">Last test: <b>${AI_TEST[s.last_test.result] || s.last_test.result}</b> · ${when(s.last_test.at)}</div>` : ''}
    <div class="small muted">Today ${s.used_today} / ${s.cap} AI calls</div>
    ${s.key_saved ? '<button class="mini" id="aidel" style="margin-top:6px">Remove key</button>' : ''}
    <details class="bpdet" style="margin-top:10px"><summary><b>How to get a free Gemini key</b></summary>${aiHelp()}</details>
    <details class="bpdet" style="margin-top:10px" ${mt.enabled ? 'open' : ''}><summary><b>Facebook / Instagram auto-post</b> <span class="small muted">${mt.enabled ? 'ON' : 'OFF'}</span></summary>${metaHelp()}
      <div class="setrow"><div class="mid"><b>Auto-post</b><span>${mt.enabled ? 'ON' : 'OFF'}</span></div><label class="sw"><input type="checkbox" id="mten" ${mt.enabled ? 'checked' : ''} ${mt.page_saved && mt.token_saved ? '' : 'disabled'}><span></span></label></div>
      <label class="f" for="mtpage">Facebook Page ID ${mt.page_saved ? `<span class="chip st-success">saved · …${esc(mt.page_last4)}</span>` : ''}</label><input class="in mono" id="mtpage" inputmode="numeric" autocomplete="off" value="" placeholder="${mt.page_saved ? 'type to replace' : 'numbers only'}">
      <label class="f" for="mttok">Page access token ${mt.token_saved ? `<span class="chip st-success">saved · …${esc(mt.token_last4)}</span>` : ''}</label><input class="in mono" id="mttok" type="password" autocomplete="new-password" spellcheck="false" value="" placeholder="${mt.token_saved ? 'paste a new token to replace it' : 'paste the token here'}">
      <label class="f" for="mtig">Instagram business ID ${mt.ig_saved ? `<span class="chip st-success">saved · …${esc(mt.ig_last4)}</span>` : ''}</label><input class="in mono" id="mtig" inputmode="numeric" autocomplete="off" value="" placeholder="${mt.ig_saved ? 'type to replace' : 'numbers only (optional)'}">
      <div class="err" id="mter"></div><div class="grid2" style="margin-top:8px"><button class="btn ghost" id="mtdel" ${mt.page_saved || mt.token_saved || mt.ig_saved ? '' : 'disabled'}>Remove</button><button class="btn" id="mtsave">Save</button></div></details>`;
  const er = box.querySelector('#aier');
  box.querySelector('#aion').onchange = async (ev) => { const en = ev.target.checked; try { await aiSetOn(en); aiBox(box); } catch (err) { ev.target.checked = !en; er.textContent = err.message; } };
  box.querySelector('#ailang').onchange = async (ev) => { try { await api('/ai/settings', { body: { ai_lang: ev.target.value } }); if (A.ai) A.ai.ai.ai_lang = ev.target.value; toast('Saved ✓'); } catch (err) { er.textContent = err.message; } };
  box.querySelector('#aisave').onclick = async (e) => {
    const body = { model: box.querySelector('#aimodel').value, cap: box.querySelector('#aicap').value, pending_min: box.querySelector('#aipmin').value, auto: box.querySelector('#aiauto').checked, ai_lang: box.querySelector('#ailang').value };
    const k = box.querySelector('#aikey').value.trim(); if (k) body.key = k;
    e.target.disabled = true; er.textContent = '';
    try { const r = await api('/ai/settings', { body }); box.querySelector('#aikey').value = ''; toast(r.changed.length ? BPL.tr('Saved ✓') : BPL.tr('No changes')); aiBox(box); } catch (err) { er.textContent = err.message; e.target.disabled = false; }
  };
  box.querySelector('#aitest').onclick = async (e) => {
    e.target.disabled = true; const out = box.querySelector('#aires'); out.textContent = BPL.tr('Testing…');
    try { const r = await api('/ai/test', { body: {} }); out.innerHTML = `<b style="color:var(${r.result === 'ok' ? '--ok' : '--bad'})">${esc(BPL.tr(AI_TEST[r.result] || r.result))}</b>${r.result === 'ok' ? ` · <span data-noi18n>${esc(r.model)}</span>` : ''}`; } catch (err) { out.textContent = err.message; }
    e.target.disabled = false;
  };
  const del = box.querySelector('#aidel'); if (del) del.onclick = async () => { if (!confirm(BPL.tr('Remove the Gemini key? The AI Team goes back to built-in text.'))) return; try { await api('/ai/settings', { body: { remove_key: true } }); toast(BPL.tr('Key removed')); aiBox(box); } catch (err) { er.textContent = err.message; } };
  const mer = box.querySelector('#mter');
  box.querySelector('#mtsave').onclick = async (e) => {
    const body = {}; for (const [id, f] of [['mtpage', 'page_id'], ['mttok', 'token'], ['mtig', 'ig_id']]) { const x = box.querySelector('#' + id).value.trim(); if (x) body[f] = x; }
    e.target.disabled = true; mer.textContent = '';
    try { const r = await api('/ai/meta', { body }); toast(r.changed.length ? BPL.tr('Saved ✓') : BPL.tr('No changes')); aiBox(box); } catch (err) { mer.textContent = err.message; e.target.disabled = false; }
  };
  box.querySelector('#mtdel').onclick = async () => { if (!confirm(BPL.tr('Remove the Facebook / Instagram details?'))) return; try { await api('/ai/meta', { body: { remove: true } }); aiBox(box); } catch (err) { mer.textContent = err.message; } };
  box.querySelector('#mten').onchange = async (ev) => { const en = ev.target.checked; try { await api('/ai/meta', { body: { enabled: en } }); toast(BPL.tr(en ? 'Auto-post ON' : 'Auto-post OFF')); aiBox(box); } catch (err) { ev.target.checked = !en; mer.textContent = err.message; } };
}

// ----- v21 AI Team master switch (also on the Home card)
const aiOffCard = () => `<div class="card aioff"><b>⏸ AI Team is off</b><p class="small muted">No agent runs and no Gemini call while it is off. The built-in image and video in Marketing still work.</p><button class="btn" data-act="aion">Turn it on</button></div>`;
async function aiSetOn(en) { const r = await api('/ai/settings', { body: { team_on: !!en } }); if (A.ai) A.ai.ai = r.ai; try { localStorage.setItem('bp_ai_on', en ? '1' : '0'); } catch (_) {} toast(en ? 'AI Team ON' : 'AI Team OFF'); return r; }
ACTS.aion = async () => { await aiSetOn(true); A.ai = null; await route(); };

// ----- v21 Marketing: quick chip, cashback check, built-in post, voice for the video
ACTS.mkchip = (el) => { const b = document.getElementById('mkbrief'); if (b) { b.value = el.getAttribute('data-t'); mkWarn(); } };
// If the post promises more cashback than the shop gives now, say so before posting (customers would be upset).
function mkWarn() {
  const box = document.getElementById('mkwarn'); if (!box || !A.ai || !A.ai.cashback) return;
  const txt = [(document.getElementById('mkbrief') || {}).value, (document.getElementById('mkhead') || {}).value, (document.getElementById('mksub') || {}).value, (document.getElementById('mkcap') || {}).value].join(' ');
  const claims = [...txt.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => Number(m[1])).filter((x) => x > 0 && x <= 100);
  const claim = claims.length ? Math.max(...claims) : 0; const cb = A.ai.cashback; const have = cb.max_total_pct || 0;
  box.innerHTML = claim > have ? `<div class="warnbox mkwarn"><b>⚠ Your cashback is set to ${cb.max_pct}%${cb.offer_max_pct ? ` (+${cb.offer_max_pct}% offer)` : ''}. Change it in Settings before posting.</b><div class="small">This post says ${claim}%.</div><a class="btn sm" href="#/rates" data-go="#/rates">Open cashback setting</a></div>` : '';
}
function mkBuiltin() {
  const brief = ((document.getElementById('mkbrief') || {}).value || '').trim(); const amount = Number((document.getElementById('mkamt') || {}).value) || 0;
  const headline = brief ? brief.split(/[.!\n]/)[0].slice(0, 40) : 'Recharge in seconds';
  return { lang: 'en', brief, amount, operator: '', headline, sub: brief.length > 40 ? brief.slice(0, 90) : 'Mobile, DTH & bills · cashback every time', cta: 'Recharge now',
    caption: (brief ? '🔥 ' + brief + '\n' : '⚡ Fast & safe mobile recharge.\n') + '📲 Open the B Pay app and recharge now!', hashtags: ['#BPay', '#Recharge', '#Cashback', '#MobileRecharge'] };
}
// what the voice says by default: the offer in the post language ("Upto 5% cashback" in Bangla by default)
function mkVoiceText() {
  const lang = (document.getElementById('mklang') || {}).value || (MK.out && MK.out.lang) || 'bn'; const t = [(document.getElementById('mkbrief') || {}).value, MK.out && MK.out.headline, MK.out && MK.out.sub].join(' ');
  const m = /up\s*to\s*(\d+(?:\.\d+)?)\s?%/i.exec(t) || /(\d+(?:\.\d+)?)\s?%/.exec(t); const n = m ? m[1] : '5';
  const shop = (A.ai && A.ai.shop.name) || 'B Pay'; const bshop = shop === 'B Pay' ? 'বি পে' : shop, hshop = shop === 'B Pay' ? 'बी पे' : shop;
  return { bn: `আপ টু ${n.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d])}% ক্যাশব্যাক! ${bshop} অ্যাপে এখনই রিচার্জ করুন।`, en: `Up to ${n}% cashback! Recharge now in the ${shop} app.`, hi: `अप टू ${n}% कैशबैक! ${hshop} ऐप में अभी रिचार्ज करें।` }[lang] || '';
}
const MK_VOICES = [['Puck', 'Upbeat'], ['Kore', 'Firm'], ['Achird', 'Friendly'], ['Zephyr', 'Bright']];
function mkVoiceHtml() {
  const mode = MK.voiceMode || 'none'; const on = A.ai && A.ai.ai.team_on;
  return `<div class="mkvoice"><b class="small">🔊 Voice in the video</b><div class="filters" id="mkvm">${[['none', 'No voice'], ['rec', '🎙️ Record my voice'], ['ai', '🤖 AI voice']].map(([k, t]) => `<button data-act="mkvm" data-m="${k}" class="${mode === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div id="mkvpanel">${mkVoicePanel()}</div>
    <div class="setrow"><div class="mid"><b>🎵 Soft background music</b><span>A gentle tune made on your phone</span></div><label class="sw"><input type="checkbox" id="mkmusic" ${MK.music ? 'checked' : ''}><span></span></label></div></div>`;
}
function mkVoicePanel() {
  const mode = MK.voiceMode || 'none'; const ready = MK.voiceBuf ? `<div class="okbox small">✓ ${MK.voiceSrc === 'ai' ? 'AI voice' : 'Your voice'} ready · ${MK.voiceBuf.duration.toFixed(1)} s <button class="mini" data-act="mkvplay">▶ Play</button> <button class="mini" data-act="mkvdel">✖ Remove</button></div>` : '';
  if (mode === 'rec') return `<p class="small muted">Say the offer, e.g. “Upto 5% cashback! B Pay app e recharge korun”. Up to 10 seconds.</p>
    ${navigator.mediaDevices && window.MediaRecorder ? `<button class="btn ghost" data-act="mkrec" id="mkrecbtn">${MK.recOn ? '⏹ Stop' : '⏺ Record'}</button>` : '<div class="warnbox small">This browser cannot record from the mic. Open B Pay in Chrome.</div>'}<div class="small" id="mkrecst"></div>${MK.voiceSrc === 'rec' ? ready : ''}`;
  if (mode === 'ai') return `<label class="f" for="mkvtext">What the voice says</label><textarea class="in" id="mkvtext" rows="2" maxlength="200" data-noi18n>${esc(MK.voiceText || mkVoiceText())}</textarea>
    <label class="f" for="mkvv">Voice</label><select class="in" id="mkvv">${MK_VOICES.map(([k, t]) => `<option value="${k}" ${MK.voiceName === k ? 'selected' : ''}>${t} (${k})</option>`).join('')}</select>
    <button class="btn ghost" data-act="mkai" style="margin-top:8px" ${A.ai && A.ai.ai.team_on ? '' : 'disabled'}>🤖 Make AI voice</button><div class="small" id="mkaist">${A.ai && !A.ai.ai.team_on ? 'AI Team is off. Turn it on, or use Record my voice.' : A.ai && !A.ai.ai.key_saved ? 'Needs your free Gemini key (AI → Settings). Free plan: a few voices a day.' : 'Free Gemini plan: a few voices a day.'}</div>${MK.voiceSrc === 'ai' ? ready : ''}`;
  return '<p class="small muted">The video is silent. Pick Record my voice or AI voice to make it say the offer.</p>';
}
const mkVPaint = () => { const p = document.getElementById('mkvpanel'); if (p) p.innerHTML = mkVoicePanel(); document.querySelectorAll('#mkvm button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-m') === (MK.voiceMode || 'none'))); };
ACTS.mkvm = (el) => { const m = el.getAttribute('data-m'); MK.voiceMode = m; if (m === 'none' || (MK.voiceSrc && MK.voiceSrc !== m)) { MK.voiceBuf = null; MK.voiceSrc = ''; } MK.vid = null; mkVPaint(); };
async function mkDecode(blob) { const ac = new (window.AudioContext || window.webkitAudioContext)(); try { return await ac.decodeAudioData(await blob.arrayBuffer()); } finally { try { ac.close(); } catch (_) {} } }
ACTS.mkrec = async (el) => {
  const st = document.getElementById('mkrecst');
  if (MK.recOn && MK.rec) { MK.rec.stop(); return; }
  let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) { st.textContent = 'Mic not allowed. Allow the microphone for B Pay and try again.'; return; }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch (_) { return false; } }) || '';
  const rec = new MediaRecorder(s, type ? { mimeType: type } : {}); const parts = []; MK.rec = rec; MK.recOn = true; el.textContent = '⏹ Stop';
  rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
  const t0 = Date.now(); const tick = setInterval(() => { const sec = (Date.now() - t0) / 1000; st.textContent = '● Recording… ' + sec.toFixed(0) + ' s'; if (sec >= 10) rec.stop(); }, 250);
  rec.onstop = async () => { clearInterval(tick); s.getTracks().forEach((t) => t.stop()); MK.recOn = false; MK.rec = null;
    try { const buf = await mkDecode(new Blob(parts, { type: rec.mimeType || type || 'audio/webm' })); MK.voiceBuf = buf; MK.voiceSrc = 'rec'; MK.vid = null; } catch (e) { st.textContent = 'Could not read the recording. Try again.'; }
    mkVPaint(); };
  rec.start(200);
};
ACTS.mkai = async (el) => {
  const st = document.getElementById('mkaist'); const text = (document.getElementById('mkvtext') || {}).value || mkVoiceText(); const voice = (document.getElementById('mkvv') || {}).value || 'Puck';
  MK.voiceText = text; MK.voiceName = voice; el.disabled = true; st.textContent = 'Making the AI voice…';
  try {
    const res = await fetch('/admin/api/ai/voice', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, voice }) });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('audio')) { let d = null; try { d = await res.json(); } catch (_) {} throw new Error((d && d.error) || 'AI voice did not answer. Try again, or use Record my voice.'); }
    MK.voiceBuf = await mkDecode(await res.blob()); MK.voiceSrc = 'ai'; MK.vid = null; mkVPaint();
  } catch (e) { st.textContent = e.message; el.disabled = false; }
};
ACTS.mkvplay = async () => { if (!MK.voiceBuf) return; const ac = new (window.AudioContext || window.webkitAudioContext)(); const s = ac.createBufferSource(); s.buffer = MK.voiceBuf; s.connect(ac.destination); s.onended = () => ac.close(); s.start(); };
ACTS.mkvdel = () => { MK.voiceBuf = null; MK.voiceSrc = ''; MK.vid = null; mkVPaint(); };
document.addEventListener('change', (e) => { if (e.target && e.target.id === 'mkmusic') { MK.music = e.target.checked; MK.vid = null; } });

// ----- v21 Talk to Arjun (CEO chat): type or speak; Arjun answers in the AI language and can read the answer aloud
const SPEECH = { bn: 'bn-IN', en: 'en-IN', hi: 'hi-IN' };
const CH = { list: [], busy: false, rec: null, listening: false };
const aiLangNow = () => (A.ai && A.ai.ai && A.ai.ai.ai_lang) || 'bn';
const chatSpeak = () => { try { return localStorage.getItem('bp_ai_speak') === '1'; } catch (_) { return false; } };
const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
const CHIPS = [["Today's income?", "💰 Today's income?"], ['How many pending?', '⏰ How many pending?'], ['Lapu balance?', '🏦 Lapu balance?'], ['Make a post: upto 5% cashback', '📣 Post: upto 5% cashback'], ["Today's report", "📊 Today's report"], ['Draft replies to tickets', '✉️ Draft ticket replies']];
async function viewAiChat(v) {
  const [c, t] = await Promise.all([api('/ai/chat'), A.ai ? Promise.resolve(A.ai) : api('/ai/team')]); A.ai = t; CH.list = c.chat;
  const [e, n] = AI_WHO.ceo; const sr = !!SR();
  v.innerHTML = `${aiTabs('aichat')}${c.team_on ? '' : aiOffCard()}<div class="aichat">
    <div class="aichd"><span class="aiav big" aria-hidden="true">${e}</span><span class="grow"><b data-noi18n>${n}</b><span class="airole">CEO · speaks ${({ bn: 'Bangla', en: 'English', hi: 'Hindi' })[aiLangNow()]}${c.key_saved ? ' · ✨ Gemini' : ' · built-in answers'}</span></span>
      <label class="spk" title="Read answers aloud"><input type="checkbox" id="chspk" ${chatSpeak() ? 'checked' : ''}> 🔊 Auto</label></div>
    <div class="chchips">${CHIPS.map(([q, l]) => `<button class="mini" data-act="chq" data-q="${esc(q)}">${l}</button>`).join('')}</div>
    <div class="chlist" id="chlist">${chatHtml()}</div>
    ${CH.list.length ? '<button class="mini chclear" data-act="chclear">Clear chat</button>' : ''}
    <p class="small muted chnote">Arjun can propose only: cashback %, offers on/off, the daily AI schedule. Nothing changes until you tap Confirm. He never touches requests, wallets, balances, UTRs, customers, staff, passwords, keys or BharatPe.</p></div>
    <div class="chbar"><textarea id="chin" rows="1" maxlength="400" placeholder="Type, or tap 🎤 and speak" ${c.team_on ? '' : 'disabled'}></textarea>
      ${sr ? `<button class="chmic" data-act="chmic" id="chmic" aria-label="Speak" ${c.team_on ? '' : 'disabled'}>🎤</button>` : ''}<button class="chsend" data-act="chsend" aria-label="Send" ${c.team_on ? '' : 'disabled'}>➤</button></div>
    ${sr ? '' : '<p class="small muted chnosr">Voice typing is not available in this browser: use the keyboard mic 🎤 on your phone keyboard.</p>'}`;
  const sp = document.getElementById('chspk'); if (sp) sp.onchange = () => { try { localStorage.setItem('bp_ai_speak', sp.checked ? '1' : '0'); } catch (_) {} if (sp.checked) speakPrime(); };
  const inp = document.getElementById('chin'); if (inp) inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); chatSend(); } });
  chatScroll();
}
function chatHtml() {
  if (!CH.list.length) return `<div class="chempty"><b>নমস্কার! I am Arjun, your CEO.</b><p class="small muted">Ask about today's income, pending, Lapu balance or commission. Or give me a job: “make a post: upto 5% cashback”, “today's report”, “set cashback 5%”, “offers off”.</p></div>`;
  return CH.list.map((m) => {
    if (m.role === 'owner') return `<div class="chm me"><div class="bub" data-noi18n>${esc(m.text)}</div></div>`;
    const d = m.data || {}; let extra = '';
    if (m.kind === 'proposal' && d.proposal) {
      const p = d.proposal; const st = m.status;
      extra = `<div class="chprop ${st}"><b>${esc(p.title)}</b><table>${p.lines.map((l) => `<tr><td data-noi18n>${esc(l.label)}</td><td class="from">${esc(l.from)}</td><td>→</td><td class="to">${esc(l.to)}</td></tr>`).join('')}</table>
        ${st === 'pending' ? `<div class="grid2"><button class="btn ghost sm" data-act="chcancel" data-id="${m.id}">Cancel</button><button class="btn sm" data-act="chconfirm" data-id="${m.id}">✅ Confirm</button></div><div class="small muted">Nothing changes until you tap Confirm.</div>`
          : `<div class="small"><b>${({ confirmed: '✅ Confirmed', cancelled: 'Cancelled: nothing changed', expired: 'Expired: ask again', failed: 'Not changed', partly: 'Partly changed', working: 'Working…' })[st] || esc(st)}</b></div>`}</div>`;
    }
    if (m.kind === 'task' && d.go) extra = `<a class="btn ghost sm" href="${esc(d.go)}" data-go="${esc(d.go)}" ${d.agent === 'marketing' ? 'data-mkfrom="1"' : ''}>Open ${({ marketing: 'Marketing', support: 'Support drafts', pending: 'Pending', report: 'AI Team', ceo: 'AI Team' })[d.agent] || ''} ›</a>`;
    if (m.kind === 'refuse') extra = '<div class="small muted">🔒 Only you can do this, in the app.</div>';
    return `<div class="chm ai ${m.kind}"><span class="aiav" aria-hidden="true">👔</span><div class="bub"><div data-noi18n>${esc(m.text).replace(/\n/g, '<br>')}</div>${extra}
      <button class="spk1" data-act="chsay" data-id="${m.id}" aria-label="Read aloud">🔊</button>${d.ai ? ' <span class="small muted">✨</span>' : ''}</div></div>`;
  }).join('') + (CH.busy ? '<div class="chm ai"><span class="aiav">👔</span><div class="bub typing"><i></i><i></i><i></i></div></div>' : '');
}
const chatPaint = () => { const l = document.getElementById('chlist'); if (l) { l.innerHTML = chatHtml(); chatScroll(); } };
const chatScroll = () => { const l = document.getElementById('chlist'); if (l && l.lastElementChild) l.lastElementChild.scrollIntoView({ block: 'end' }); window.scrollTo(0, document.body.scrollHeight); };
async function chatSend(text) {
  const inp = document.getElementById('chin'); const t = String(text || (inp && inp.value) || '').trim(); if (!t || CH.busy) return;
  if (inp) inp.value = ''; CH.list.push({ id: 0, role: 'owner', text: t, kind: 'msg', data: {} }); CH.busy = true; chatPaint();
  try { const r = await api('/ai/chat', { body: { text: t } }); CH.list = r.chat; if (r.off) toast('AI Team is off. Turn it on'); if (r.ai && A.ai) A.ai.ai = r.ai; }
  catch (e) { toast(e.message); }
  CH.busy = false; chatPaint();
  const last = CH.list[CH.list.length - 1]; if (last && last.role === 'arjun' && chatSpeak()) say(last.text);
  if (last && last.kind === 'task' && last.data.agent === 'marketing') { MK.out = null; MK.vid = null; if (MK.vidUrl) URL.revokeObjectURL(MK.vidUrl); MK.vidUrl = ''; A.ai = null; }
}
ACTS.chsend = () => chatSend();
ACTS.chq = (el) => chatSend(el.getAttribute('data-q'));
ACTS.chclear = async () => { if (!confirm('Clear the chat with Arjun?')) return; await api('/ai/chat/clear', { body: {} }); CH.list = []; await route(); };
ACTS.chconfirm = async (el) => { el.disabled = true; try { const r = await api('/ai/confirm', { body: { id: Number(el.getAttribute('data-id')) } }); CH.list = r.chat; toast(r.done ? 'Done ✓' : (r.error || 'Not changed')); A.ai = null; } catch (e) { toast(e.message); try { CH.list = (await api('/ai/chat')).chat; } catch (_) {} } chatPaint(); };
ACTS.chcancel = async (el) => { el.disabled = true; try { CH.list = (await api('/ai/cancel', { body: { id: Number(el.getAttribute('data-id')) } })).chat; } catch (e) { toast(e.message); } chatPaint(); };
ACTS.chsay = (el) => { const m = CH.list.find((x) => x.id === Number(el.getAttribute('data-id'))); if (m) say(m.text); };
// speak aloud: a bn-IN / hi-IN / en-IN voice when the phone has one
function pickVoice(tag) { const vs = (window.speechSynthesis && speechSynthesis.getVoices()) || []; return vs.find((v) => v.lang === tag) || vs.find((v) => v.lang && v.lang.replace('_', '-').toLowerCase() === tag.toLowerCase()) || vs.find((v) => v.lang && v.lang.slice(0, 2) === tag.slice(0, 2)) || null; }
function speakPrime() { try { if (window.speechSynthesis) speechSynthesis.getVoices(); } catch (_) {} }
function say(text) {
  if (!window.speechSynthesis) { toast('This phone cannot read aloud.'); return; }
  const lang = SPEECH[aiLangNow()] || 'bn-IN'; const u = new SpeechSynthesisUtterance(String(text).replace(/[*#_`]/g, '').slice(0, 600)); u.lang = lang; const v = pickVoice(lang); if (v) u.voice = v; u.rate = 1;
  try { speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (_) {}
  if (!v && aiLangNow() !== 'en') toast('No ' + ({ bn: 'Bangla', hi: 'Hindi' })[aiLangNow()] + ' voice on this phone: install it in Android Settings → Text-to-speech.');
}
// the mic: Web Speech API, in the AI language (bn-IN by default)
ACTS.chmic = (el) => {
  const R = SR(); if (!R) return;
  if (CH.listening && CH.rec) { CH.rec.stop(); return; }
  const rec = new R(); rec.lang = SPEECH[aiLangNow()] || 'bn-IN'; rec.interimResults = true; rec.maxAlternatives = 1; rec.continuous = false;
  const inp = document.getElementById('chin'); let finalText = '';
  rec.onresult = (e) => { let t = ''; for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else t += e.results[i][0].transcript; } if (inp) inp.value = (finalText + ' ' + t).trim(); };
  rec.onerror = (e) => { toast(e.error === 'not-allowed' ? 'Mic not allowed. Allow the microphone for B Pay.' : e.error === 'no-speech' ? 'I did not hear anything. Try again.' : 'Voice typing stopped. Use the keyboard mic 🎤.'); };
  rec.onend = () => { CH.listening = false; CH.rec = null; el.classList.remove('on'); if (finalText.trim()) chatSend(finalText.trim()); };
  try { rec.start(); CH.rec = rec; CH.listening = true; el.classList.add('on'); toast('Listening… speak now'); } catch (_) { toast('Voice typing is busy. Try again.'); }
};
window.__bpAi = { viewAi, viewAiChat, viewAiMkt, viewAiSupport, viewAiSet, mkWarn, MK, chat: () => CH };
})();
