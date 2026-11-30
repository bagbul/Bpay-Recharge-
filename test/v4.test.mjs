// v4 feature tests: support tickets (incl. isolation), provider balance, WhatsApp templates, daily closing report,
// and that all of them are in backup / restore / reset / Excel exports with audit entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshEnv, Client, signup, adminLogin, nextUtr } from './helpers.mjs';

async function submit(c, extra = {}) {
  const r = await c.post('/api/requests', { service: 'mobile', operator: 'JIO', circle: 'West Bengal', account: '9876543210', amount: '299', utr: nextUtr(), ...extra });
  assert.equal(r.status, 200, r.text); return r.json.request;
}
const auditActions = (DB) => DB.raw.prepare('SELECT action FROM audit ORDER BY id').all().map((r) => r.action);
const reqId = (DB, ref) => DB.raw.prepare('SELECT id FROM requests WHERE ref=?').get(ref).id;

test('tickets: customer opens, sees status and the shop reply; admin Support tab, unread badge, reply, close', async () => {
  const { env, DB } = await freshEnv();
  const A = await signup(env, '9000000101', 'Alice'); const admin = await adminLogin(env);
  const r = await submit(A);
  const cr = await A.post('/api/tickets', { request_ref: r.ref, category: 'not_received', message: 'Recharge not received <script>alert(1)</script>' });
  assert.equal(cr.status, 200, cr.text); const ref = cr.json.ref;
  let me = await admin.get('/admin/api/me'); assert.equal(me.json.tickets_unread, 1);
  assert.equal((await admin.get('/admin/api/queue')).json.tickets_unread, 1);
  const list = await admin.get('/admin/api/tickets'); assert.equal(list.json.tickets.length, 1); assert.equal(list.json.tickets[0].account, '9876543210');
  const id = list.json.tickets[0].id;
  const one = await admin.get('/admin/api/tickets/' + id);
  assert.equal(one.json.request.ref, r.ref); assert.equal(one.json.request.utr, r.utr); assert.equal(one.json.messages[0].body, 'Recharge not received <script>alert(1)</script>');
  assert.equal((await admin.get('/admin/api/me')).json.tickets_unread, 0); // opening it marks it read
  const rep = await admin.post(`/admin/api/tickets/${id}/reply`, { message: 'Done now, please check.' }); assert.equal(rep.status, 200, rep.text);
  let mine = await A.get('/api/tickets'); assert.equal(mine.json.tickets[0].status, 'replied'); assert.equal(mine.json.unread, 1);
  assert.deepEqual(mine.json.tickets[0].messages.map((x) => x.sender), ['customer', 'admin']); assert.equal(mine.json.tickets[0].messages[1].body, 'Done now, please check.');
  assert.ok(!('by' in mine.json.tickets[0].messages[1]), 'customer does not see which admin login replied');
  const det = await A.get('/api/tickets/' + ref); assert.equal(det.json.request.ref, r.ref);
  assert.equal((await A.get('/api/tickets')).json.unread, 0);
  assert.equal((await A.post(`/api/tickets/${ref}/reply`, { message: 'Still not received' })).status, 200);
  assert.equal((await admin.get('/admin/api/me')).json.tickets_unread, 1); // customer reply → unread again, status open
  assert.equal((await A.get('/api/tickets/' + ref)).json.ticket.status, 'open');
  assert.equal((await admin.post(`/admin/api/tickets/${id}/close`, {})).status, 200);
  assert.equal((await A.get('/api/tickets/' + ref)).json.ticket.status, 'closed');
  assert.equal((await A.post(`/api/tickets/${ref}/reply`, { message: 'more' })).status, 409);
  assert.equal((await admin.post(`/admin/api/tickets/${id}/close`, {})).status, 409);
  assert.equal((await admin.get('/admin/api/tickets')).json.tickets.length, 0); // Support tab shows open tickets
  assert.equal((await admin.get('/admin/api/tickets?status=closed')).json.tickets.length, 1);
  const acts = auditActions(DB);
  for (const a of ['ticket.create', 'ticket.reply', 'ticket.customer_reply', 'ticket.close']) assert.ok(acts.includes(a), a);
});

test('tickets: validation — category, 500-character limit, one open per request, max 5 open, rate limit', async () => {
  const { env } = await freshEnv();
  const A = await signup(env, '9000000102', 'Alice');
  const reqs = []; for (let i = 0; i < 7; i++) reqs.push(await submit(A, { account: '98765432' + (10 + i) }));
  assert.equal((await A.post('/api/tickets', { request_ref: reqs[0].ref, category: 'bogus', message: 'x' })).status, 400);
  assert.equal((await A.post('/api/tickets', { request_ref: reqs[0].ref, category: 'other', message: '   ' })).status, 400);
  assert.equal((await A.post('/api/tickets', { request_ref: reqs[0].ref, category: 'other', message: 'a'.repeat(501) })).status, 400);
  assert.equal((await A.post('/api/tickets', { request_ref: reqs[0].ref, category: 'other', message: 'a'.repeat(500) })).status, 200);
  assert.equal((await A.post('/api/tickets', { request_ref: reqs[0].ref, category: 'other', message: 'again' })).status, 409); // one open per request
  for (let i = 1; i < 5; i++) assert.equal((await A.post('/api/tickets', { request_ref: reqs[i].ref, category: 'payment', message: 'help ' + i })).status, 200);
  const sixth = await A.post('/api/tickets', { request_ref: reqs[5].ref, category: 'payment', message: 'six' });
  assert.equal(sixth.status, 409); assert.match(sixth.json.error, /5 open tickets/);
  // rate limit: 10 ticket attempts per customer per hour (the 7 above that passed validation counted)
  const admin = await adminLogin(env);
  for (const t of (await admin.get('/admin/api/tickets')).json.tickets) await admin.post(`/admin/api/tickets/${t.id}/close`, {});
  let last; for (let i = 0; i < 6; i++) last = await A.post('/api/tickets', { request_ref: reqs[i % 7].ref, category: 'other', message: 'r' + i });
  assert.equal(last.status, 429);
});

test('ticket isolation: A cannot read or reply to B\'s ticket, or open a ticket on B\'s request; admin APIs stay 404 for customers', async () => {
  const { env, DB } = await freshEnv();
  const A = await signup(env, '9000000111', 'Alice'); const B = await signup(env, '9000000222', 'Bob');
  const rb = await submit(B, { account: '9123456780' });
  const tb = await B.post('/api/tickets', { request_ref: rb.ref, category: 'not_received', message: 'Bob private problem' });
  assert.equal(tb.status, 200);
  assert.equal((await A.get('/api/tickets/' + tb.json.ref)).status, 404);
  assert.equal((await A.post(`/api/tickets/${tb.json.ref}/reply`, { message: 'hijack' })).status, 404);
  assert.equal((await A.post('/api/tickets', { request_ref: rb.ref, category: 'other', message: 'ticket on B request' })).status, 404);
  const la = await A.get('/api/tickets?customer_id=2'); assert.equal(la.json.tickets.length, 0);
  assert.ok(!la.text.includes('Bob private problem'));
  for (const p of ['/admin/api/tickets', '/admin/api/tickets/1']) assert.equal((await A.get(p)).status, 404);
  assert.equal((await A.post('/admin/api/tickets/1/reply', { message: 'x' })).status, 404);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM ticket_msgs').get().n, 1); // nothing was added to B's ticket
  const acts = auditActions(DB); assert.ok(acts.includes('ticket.create.refused')); assert.ok(acts.includes('ticket.access.refused'));
  assert.equal((await new Client(env).get('/api/tickets')).status, 401);
});

test('provider balance: set, top up, each Done reduces it by amount − commission; switches; low and negative never block', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env); const A = await signup(env, '9000000301', 'Alice');
  await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' });
  // not tracking yet: a Done writes nothing
  let r = await submit(A); await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, {});
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM provider_ledger').get().n, 0);
  assert.equal((await admin.post('/admin/api/provider/set', { balance: 'abc' })).status, 400);
  let s = await admin.post('/admin/api/provider/set', { balance: '1000', note: 'Lapu opening' }); assert.equal(s.status, 200, s.text); assert.equal(s.json.balance, 100000);
  s = await admin.post('/admin/api/provider/topup', { amount: '500', date: '2026-10-20', note: 'wholesale top up' }); assert.equal(s.json.balance, 150000);
  assert.equal((await admin.post('/admin/api/provider/topup', { amount: '0' })).status, 400);
  r = await submit(A); const dn = await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, {}); // ₹299, commission 3% = 8.97
  assert.equal(dn.json.provider.balance, 150000 - (29900 - 897));
  await admin.post('/admin/api/provider/settings', { provider_minus_commission: false });
  r = await submit(A); await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, { earned: '5' });
  let p = await admin.get('/admin/api/provider'); assert.equal(p.json.balance, 150000 - 29003 - 29900);
  await admin.post('/admin/api/provider/settings', { provider_auto_deduct: false });
  r = await submit(A); await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, {});
  p = await admin.get('/admin/api/provider'); assert.equal(p.json.balance, 150000 - 29003 - 29900); assert.equal(p.json.history.length, 4);
  // goes below the limit and then negative: still allowed, flagged
  await admin.post('/admin/api/provider/settings', { provider_auto_deduct: true, provider_minus_commission: true, provider_low_limit: '1000' });
  assert.equal((await admin.get('/admin/api/provider')).json.low, true);
  await admin.post('/admin/api/provider/set', { balance: '100', note: 'real balance' });
  r = await submit(A); const neg = await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, {});
  assert.equal(neg.status, 200); assert.equal(neg.json.request.status, 'success'); assert.ok(neg.json.provider.negative); assert.equal(neg.json.provider.balance, 10000 - 29003);
  // a rejected request never touches it; a second Done is refused and does not deduct twice
  const before = (await admin.get('/admin/api/provider')).json.history.length;
  r = await submit(A); await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/reject`, { reason: 'Duplicate request' });
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, {})).status, 409);
  assert.equal((await admin.get('/admin/api/provider')).json.history.length, before);
  assert.equal((await admin.post('/admin/api/provider/settings', { provider_low_limit: 'x' })).status, 400);
  const acts = auditActions(DB); for (const a of ['provider.set', 'provider.topup', 'provider.done', 'provider.settings']) assert.ok(acts.includes(a), a);
  assert.equal((await A.get('/admin/api/provider')).status, 404); assert.equal((await A.post('/admin/api/provider/set', { balance: '1' })).status, 404);
});

test('WhatsApp templates: settings with placeholders, filled on Done/Reject, wa.me 91 + mobile with URL-encoded text, sends logged', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env); const A = await signup(env, '9000000401', "Alice D'Souza & Co");
  const st = await admin.get('/admin/api/settings'); assert.match(st.json.settings.tpl_done, /\{name\}/);
  assert.equal((await admin.post('/admin/api/settings', { tpl_done: 'x'.repeat(1001) })).status, 400);
  assert.equal((await admin.post('/admin/api/settings', { tpl_rejected: '' })).status, 400);
  assert.equal((await admin.post('/admin/api/settings', { tpl_done: 'Hi {name}: {service} {amount} {number} UTR {utr} {reason} {unknown} #&?' })).status, 200);
  let r = await submit(A, { amount: '149' });
  const dn = await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, {});
  assert.equal(dn.json.whatsapp.text, `Hi Alice D'Souza & Co: Jio Mobile Recharge ₹149 9876543210 UTR ${r.utr}  {unknown} #&?`.replace('Mobile Recharge', dn.json.request.service_name));
  assert.equal(dn.json.whatsapp.to, '919000000401');
  assert.equal(dn.json.whatsapp.url, 'https://wa.me/919000000401?text=' + encodeURIComponent(dn.json.whatsapp.text));
  r = await submit(A); const rj = await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/reject`, { reason: 'Wrong number or operator' });
  assert.match(rj.json.whatsapp.text, /Reason: Wrong number or operator/); assert.equal(rj.json.whatsapp.template, 'rejected');
  const cu = await admin.get(`/admin/api/requests/${reqId(DB, r.ref)}/whatsapp?template=custom`); assert.match(cu.json.text, new RegExp(r.ref));
  assert.equal((await admin.get(`/admin/api/requests/${reqId(DB, r.ref)}/whatsapp?template=nope`)).status, 400);
  const send = await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/whatsapp`, { template: 'custom', text: 'Edited text ✓' });
  assert.equal(send.json.url, 'https://wa.me/919000000401?text=' + encodeURIComponent('Edited text ✓'));
  assert.equal((await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/whatsapp`, { template: 'custom', text: '' })).status, 400);
  assert.ok(auditActions(DB).includes('whatsapp.send')); assert.ok(auditActions(DB).includes('settings.update'));
  assert.equal((await A.get(`/admin/api/requests/1/whatsapp`)).status, 404);
  // unknown customer mobile: wa.me without a number (WhatsApp asks whom to send to)
  DB.raw.prepare('UPDATE customers SET mobile=NULL').run();
  const nm = await admin.get(`/admin/api/requests/${reqId(DB, r.ref)}/whatsapp?template=custom`); assert.match(nm.json.url, /^https:\/\/wa\.me\/\?text=/);
});

test('daily closing report: done, rejected, volume, commission, cashback, expenses, net, provider change; Excel + print logged', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env); const A = await signup(env, '9000000501', 'Alice');
  await admin.post('/admin/api/operators', { code: 'JIO', commission: 3, comm_type: 'pct', cust_comm: 1, cust_type: 'pct' });
  await admin.post('/admin/api/provider/set', { balance: '2000' });
  const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  await admin.post('/admin/api/provider/topup', { amount: '300', date: today });
  let r = await submit(A, { amount: '349' }); await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/done`, { earned: '10.50' });
  r = await submit(A, { amount: '199' }); await admin.post(`/admin/api/requests/${reqId(DB, r.ref)}/reject`, { reason: 'Duplicate request' });
  await admin.post('/admin/api/cashbook', { kind: 'expense', amount: '50', note: 'Tea' });
  await admin.post('/admin/api/cashbook', { kind: 'income', amount: '20', note: 'Xerox' });
  const rep = (await admin.get('/admin/api/closeday?date=' + today)).json.report;
  assert.equal(rep.done.count, 1); assert.equal(rep.rejected.count, 1); assert.equal(rep.done.volume, 34900); assert.equal(rep.rejected.volume, 19900);
  assert.equal(rep.done.earned, 1050); assert.equal(rep.done.cashback, 349); assert.equal(rep.expenses, 5000); assert.equal(rep.other_income, 2000);
  assert.equal(rep.net, 1050 - 349 + 2000 - 5000);
  assert.equal(rep.provider.topups, 30000); assert.equal(rep.provider.done_deductions, -(34900 - 1050)); assert.equal(rep.provider.change, 30000 - 33850); assert.equal(rep.provider.opening_entered, 200000);
  const other = (await admin.get('/admin/api/closeday?date=2020-01-01')).json.report; assert.equal(other.done.count, 0); assert.equal(other.net, 0);
  const csv = await admin.get('/admin/api/backup/csv/closeday?date=' + today);
  assert.equal(csv.status, 200); assert.equal(csv.text.charCodeAt(0), 0xfeff); assert.match(csv.text, /NET \(₹\),'-22\.99/); assert.match(csv.headers.get('content-disposition'), /closing-/);
  assert.equal((await admin.post('/admin/api/closeday/print', { date: today })).status, 200);
  const acts = auditActions(DB); assert.ok(acts.includes('closeday.download')); assert.ok(acts.includes('closeday.print'));
  assert.equal((await A.get('/admin/api/closeday')).status, 404);
});

test('backup, restore, reset and Excel exports include tickets, provider history and templates', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env); const A = await signup(env, '9000000601', 'Alice');
  await admin.post('/admin/api/settings', { tpl_custom: 'Custom hello {name}' });
  await admin.post('/admin/api/provider/set', { balance: '700', note: 'opening' });
  const r = await submit(A); await A.post('/api/tickets', { request_ref: r.ref, category: 'other', message: 'Need help, "quoted", =1+1' });
  const bk = (await admin.get('/admin/api/backup/full')).json;
  assert.equal(bk.tables.tickets.length, 1); assert.equal(bk.tables.ticket_msgs.length, 1); assert.equal(bk.tables.provider_ledger.length, 1);
  assert.ok(bk.tables.settings.some((s) => s.k === 'tpl_custom' && s.v === 'Custom hello {name}'));
  for (const [k, re] of [['tickets', /Need help, ""quoted"", =1\+1/], ['provider', /Balance set/], ['templates', /Custom hello \{name\}/]]) {
    const c = await admin.get('/admin/api/backup/csv/' + k); assert.equal(c.status, 200, k); assert.equal(c.text.charCodeAt(0), 0xfeff); assert.match(c.text, re, k);
  }
  // reset: tickets + provider history gone; settings/templates and the audit log kept
  const auditBefore = DB.raw.prepare('SELECT COUNT(*) n FROM audit').get().n;
  assert.equal((await admin.post('/admin/api/reset', { confirm: 'DELETE ALL' })).status, 200);
  for (const t of ['tickets', 'ticket_msgs', 'provider_ledger', 'requests', 'customers']) assert.equal(DB.raw.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t);
  assert.equal((await admin.get('/admin/api/settings')).json.settings.tpl_custom, 'Custom hello {name}');
  assert.ok(DB.raw.prepare('SELECT COUNT(*) n FROM audit').get().n > auditBefore);
  // restore brings them back
  const rs = await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: bk }); assert.equal(rs.status, 200, rs.text);
  assert.equal(rs.json.counts.tickets, 1); assert.equal(rs.json.counts.provider_ledger, 1);
  assert.equal((await admin.get('/admin/api/provider')).json.balance, 70000);
  assert.equal((await admin.get('/admin/api/tickets')).json.tickets[0].last_msg, 'Need help, "quoted", =1+1');
  // an older backup without the new tables still restores (they become empty)
  const old = JSON.parse(JSON.stringify(bk)); for (const t of ['tickets', 'ticket_msgs', 'provider_ledger']) delete old.tables[t];
  const ro = await admin.post('/admin/api/restore', { confirm: 'RESTORE', backup: old }); assert.equal(ro.status, 200, ro.text);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM tickets').get().n, 0);
});

test('migration: a live v3 store (schema 4, no v4 tables) gets the new tables and default templates; nothing else changes', async () => {
  const { env, DB } = await freshEnv();
  const admin = await adminLogin(env); const A = await signup(env, '9000000701', 'Alice'); await submit(A);
  await admin.post('/admin/api/settings', { upi_id: 'shop@apl' });
  // make it look like the store before this release
  for (const t of ['ticket_msgs', 'tickets', 'provider_ledger']) DB.raw.exec(`DROP TABLE ${t}`);
  DB.raw.exec(`DELETE FROM meta WHERE k='schema_ext'`); DB.raw.exec(`DELETE FROM settings WHERE k LIKE 'tpl_%' OR k LIKE 'provider_%'`);
  const snap = (t) => JSON.stringify(DB.raw.prepare(`SELECT * FROM ${t}`).all());
  const before = Object.fromEntries(['admins', 'customers', 'requests', 'utrs', 'operators', 'settings'].map((t) => [t, snap(t)]));
  const { mod } = await import('./helpers.mjs'); mod._internals.resetForTests();
  assert.equal((await admin.get('/admin/api/tickets')).status, 200);
  for (const t of ['admins', 'customers', 'requests', 'utrs', 'operators']) assert.equal(snap(t), before[t], t);
  const settingsNow = DB.raw.prepare(`SELECT * FROM settings WHERE k NOT LIKE 'tpl_%' AND k NOT LIKE 'provider_%'`).all();
  assert.equal(JSON.stringify(settingsNow), before.settings);
  assert.ok(DB.raw.prepare(`SELECT v FROM settings WHERE k='tpl_done'`).get().v.includes('{name}'));
  assert.equal(DB.raw.prepare(`SELECT v FROM meta WHERE k='schema'`).get().v, '4');
});
