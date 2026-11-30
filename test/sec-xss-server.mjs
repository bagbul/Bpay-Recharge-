
// Local server for test/sec-xss-ui.mjs: test/server.mjs with a Gemini mock that answers HTML payloads.
await import('./server.mjs');
const w = await import('../site/_worker.js');
const X = (t) => `"'><b id="xss-${t}">X</b><img src=x id="xssi-${t}">`;
w._internals.setAiFetch(async (u, init) => {
  const B = JSON.parse(init.body); const p = B.contents[0].parts[0].text; let t;
  if (/You are Arjun/.test(p)) t = JSON.stringify({ reply: 'Answer ' + X('gem-chat'), action: null });
  else if (/CEO/.test(p)) t = JSON.stringify({ summary: X('gem-ceo'), actions: [X('gem-act')], warnings: [X('gem-warn')] });
  else if (/support tickets/.test(p)) { const ids = [...p.matchAll(/"id":(\d+)/g)].map((m) => Number(m[1])); t = JSON.stringify({ replies: ids.map((id) => ({ id, reply: X('gem-sup') })) }); }
  else if (/Facebook\/Instagram post/.test(p)) t = JSON.stringify({ caption: X('gem-cap'), hashtags: [X('gem-tag')], headline: X('gem-head'), sub: X('gem-sub'), cta: X('gem-cta') });
  else t = X('gem-text');
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
});
