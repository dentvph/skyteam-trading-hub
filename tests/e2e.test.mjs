// End-to-end checks against a running local Worker:
//   npx wrangler dev --local   (with DEV_SHOW_CODES=1 and SESSION_SECRET in .dev.vars)
//   BASE=http://127.0.0.1:8787 node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OWNER = process.env.OWNER || 'dennis@skyteamtradinghub.com';
const run = Date.now().toString(36);

function client() {
  const jar = new Map();
  const call = async function call(path, { method = 'GET', body, headers = {}, origin = BASE } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET' && origin) h.origin = origin;
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of r.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';'); const [k, v] = pair.split('=');
      if (v) jar.set(k, v); else jar.delete(k);
    }
    const type = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, data: type.includes('json') ? await r.json() : await r.text() };
  };
  call.cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return call;
}

// The owner may request only 4 sign-in codes per 15 minutes, so later tests share one owner session.
let sharedOwner = null;
async function ownerSession() {
  if (!sharedOwner) { sharedOwner = client(); await signIn(sharedOwner, 'team', OWNER); }
  return sharedOwner;
}

async function signIn(call, kind, identifier) {
  const req = await call(`/api/${kind === 'team' ? 'crm' : 'members'}/auth/request`, { method: 'POST', body: kind === 'team' ? { email: identifier } : { identifier } });
  assert.equal(req.status, 200, JSON.stringify(req.data));
  assert.ok(req.data.devCode, 'dev code returned for a real account');
  const ver = await call(`/api/${kind === 'team' ? 'crm' : 'members'}/auth/verify`, { method: 'POST', body: { challenge: req.data.challenge, code: req.data.devCode } });
  assert.equal(ver.status, 200, JSON.stringify(ver.data));
}

test('member sign-in: the painter is only decoration around the real form', async () => {
  const page = await (await fetch(BASE + '/members')).text();
  for (const id of ['identifier-form', 'code-form', 'request-form']) assert.equal(page.split(`id="${id}"`).length, 2, id);
  assert.ok(page.indexOf('id="paint"') < page.indexOf('id="identifier-form"'));
  for (const file of ['/painter.js', '/painter.css']) assert.equal((await fetch(BASE + file)).status, 200, file);
});

test('static pages are served', async () => {
  const call = client();
  for (const p of ['/', '/members', '/crm', '/coach', '/market-watch', '/styles.css', '/assets/sky-logo.png']) {
    assert.equal((await call(p)).status, 200, p);
  }
  assert.equal((await call('/does-not-exist')).status, 404);
});

test('registration: token, save, idempotent retry, returning visitor, honeypot, CSRF', async () => {
  const call = client();
  const { data: { token } } = await call('/api/leads/token');
  const lead = { requestId: `req-${run}-000001`, name: 'Test Visitor', email: `visitor-${run}@example.com`, phone: '+1 416 555 0100', country: 'Canada', city: 'Toronto', consent: true, emailOptIn: true, smsOptIn: false, website: '', source: 'test' };
  const headers = { 'x-sky-lead-token': token };
  assert.equal((await call('/api/leads', { method: 'POST', body: lead, headers })).data.ok, true);
  assert.equal((await call('/api/leads', { method: 'POST', body: lead, headers })).data.ok, true, 'retry ok');
  const back = await call('/api/leads/returning', { method: 'POST', body: { name: 'test visitor', email: lead.email }, headers });
  assert.equal(back.data.recognized, true);
  const nope = await call('/api/leads/returning', { method: 'POST', body: { name: 'Someone Else', email: lead.email }, headers });
  assert.equal(nope.data.recognized, false);
  assert.equal((await call('/api/leads', { method: 'POST', body: { ...lead, consent: false, requestId: `req-${run}-000002` }, headers })).status, 400);
  assert.equal((await call('/api/leads', { method: 'POST', body: lead })).status, 400, 'missing token rejected');
  assert.equal((await call('/api/leads', { method: 'POST', body: lead, headers, origin: 'https://evil.example' })).status, 403, 'other sites blocked');
  // GitHub Pages copy is allowed for registration only
  const gh = await call('/api/leads', { method: 'POST', body: { ...lead, requestId: `req-${run}-000003` }, headers, origin: 'https://dentvph.github.io' });
  assert.equal(gh.status, 200);
  assert.equal(gh.headers.get('access-control-allow-origin'), 'https://dentvph.github.io');
  assert.equal((await call('/api/crm/auth/request', { method: 'POST', body: { email: OWNER }, origin: 'https://dentvph.github.io' })).status, 403);
});

test('member journey: request → approve in CRM → sign in → journal → revoke', async () => {
  const visitor = client(), owner = client(), stranger = client();
  const uid = `UID${run}`.toUpperCase();
  const memberEmail = `member-${run}@example.com`;

  const req = await visitor('/api/members/access-request', { method: 'POST', body: { name: 'Test Member', email: memberEmail, uid, consent: true, website: '' } });
  assert.equal(req.data.status, 'received');

  // Not approved yet → no code, and the page says it's waiting for approval (no silent dead end).
  const early = await visitor('/api/members/auth/request', { method: 'POST', body: { identifier: uid } });
  assert.equal(early.status, 403); assert.equal(early.data.devCode, undefined);
  assert.match(early.data.error, /waiting for approval/);
  // Unknown email → says it can't find an approved member.
  const unknown = await client()('/api/members/auth/request', { method: 'POST', body: { identifier: `nobody-${run}@example.com` }, headers: { 'cf-connecting-ip': '203.0.113.81' } });
  assert.equal(unknown.status, 404); assert.match(unknown.data.error, /couldn't find an approved member/);
  // Unknown team email → same-looking response, no code.
  const fakeTeam = await stranger('/api/crm/auth/request', { method: 'POST', body: { email: 'nobody@example.com' } });
  assert.equal(fakeTeam.status, 200); assert.equal(fakeTeam.data.devCode, undefined);

  assert.equal((await stranger('/api/crm/leads')).status, 401, 'CRM locked when signed out');
  await signIn(owner, 'team', OWNER);
  const me = await owner('/api/crm/me');
  assert.equal(me.data.user.role, 'owner');
  const leads = await owner(`/api/crm/leads?q=visitor-${run}`);
  // One from the site (retried twice = one record) + one from the GitHub Pages copy.
  assert.equal(leads.data.leads.length, 2, 'idempotent registration stored once per requestId');
  const leadId = leads.data.leads[0].id;
  assert.equal((await owner(`/api/crm/leads/${leadId}`, { method: 'PATCH', body: { status: 'contacted', notes: 'Called back' } })).status, 200);
  const csv = await owner(`/api/crm/leads.csv?q=visitor-${run}`);
  assert.match(csv.data, /Called back/);

  const pending = await owner('/api/crm/members?status=pending');
  const m = pending.data.members.find(x => x.vt_uid === uid);
  assert.ok(m, 'request visible to CRM');
  assert.equal((await owner(`/api/crm/members/${m.id}`, { method: 'POST', body: { action: 'approve' } })).status, 200);

  // Same UID with a different email must NOT reveal "approved"; it is filed in CRM Contacts for review.
  const other = client();
  const clash = await other('/api/members/access-request', { method: 'POST', body: { name: 'Someone Else', email: `other-${run}@example.com`, uid, consent: true, website: '' } });
  assert.equal(clash.data.status, 'received', 'partial match looks like a normal request');
  const flagged = await owner(`/api/crm/leads?q=other-${run}`);
  assert.equal(flagged.data.leads.length, 1); assert.match(flagged.data.leads[0].notes, /UID already registered/);
  // Both email and UID right → told to sign in.
  const both = await other('/api/members/access-request', { method: 'POST', body: { name: 'Test Member', email: memberEmail, uid, consent: true, website: '' } });
  assert.equal(both.data.status, 'approved');

  // Sign in with UID; code goes to the approved email.
  await signIn(visitor, 'member', uid);
  const meMember = await visitor('/api/members/me');
  assert.equal(meMember.data.member.email, memberEmail);

  const entry = { kind: 'pretrade', entryDate: '2026-11-16', instrument: 'XAUUSD', session: 'NY', setup: 'Retest of 4H zone', invalidation: 'Close below zone', position: '0.01 lot', lossEstimate: '$10 CAD', pause: 'After 2 losses', checks: { context: true, calendar: true, invalidation: true, terms: false, news: true, confirm: true } };
  const saved = await visitor('/api/members/journal', { method: 'POST', body: entry });
  assert.equal(saved.status, 200);
  assert.equal((await visitor(`/api/members/journal/${saved.data.id}`, { method: 'PUT', body: { ...entry, setup: 'Edited' } })).status, 200);
  const list = await visitor('/api/members/journal');
  assert.equal(list.data.entries[0].data.setup, 'Edited');
  assert.equal(list.data.entries[0].data.checks.terms, false);
  assert.equal(list.data.entries[0].data.checks.news, true); assert.equal(list.data.entries[0].data.checks.confirm, true);
  // Another member can't touch this entry; CRM can't read journals.
  assert.equal((await stranger(`/api/members/journal/${saved.data.id}`, { method: 'DELETE' })).status, 401);
  assert.equal((await owner('/api/members/journal')).status, 401);

  // Wrong codes are limited.
  const again = await stranger('/api/members/auth/request', { method: 'POST', body: { identifier: memberEmail } });
  for (let i = 0; i < 5; i++) await stranger('/api/members/auth/verify', { method: 'POST', body: { challenge: again.data.challenge, code: '000000' } });
  assert.equal((await stranger('/api/members/auth/verify', { method: 'POST', body: { challenge: again.data.challenge, code: again.data.devCode } })).status, 400, 'locked after 5 wrong tries');

  // Team: add a manager, who can't export or delete.
  const managerEmail = `manager-${run}@example.com`;
  assert.equal((await owner('/api/crm/team', { method: 'POST', body: { email: managerEmail, role: 'manager' } })).status, 200);
  const manager = client();
  await signIn(manager, 'team', managerEmail);
  assert.equal((await manager(`/api/crm/leads/${leadId}`, { method: 'PATCH', body: { status: 'registered' } })).status, 200);
  assert.equal((await manager('/api/crm/leads.csv')).status, 403);
  assert.equal((await manager(`/api/crm/leads/${leadId}`, { method: 'DELETE' })).status, 403);
  assert.equal((await manager('/api/crm/team')).status, 403);
  await owner(`/api/crm/team?email=${encodeURIComponent(managerEmail)}`, { method: 'DELETE' });
  assert.equal((await manager('/api/crm/me')).status, 401, 'removed manager is signed out');

  // Revoke ends the member's session immediately.
  assert.equal((await owner(`/api/crm/members/${m.id}`, { method: 'POST', body: { action: 'revoke', note: 'test' } })).status, 200);
  assert.equal((await visitor('/api/members/me')).status, 401);

  // Owner can delete the test lead.
  assert.equal((await owner(`/api/crm/leads/${leadId}`, { method: 'DELETE' })).status, 200);
  await owner('/api/crm/logout', { method: 'POST' });
  assert.equal((await owner('/api/crm/me')).status, 401);
});

test('Jong and support sign in as managers', async () => {
  for (const who of ['jong@skyteamtradinghub.com', 'support@skyteamtradinghub.com']) {
    const c = client();
    await signIn(c, 'team', who);
    assert.equal((await c('/api/crm/me')).data.user.role, 'manager');
    assert.equal((await c('/api/crm/leads')).status, 200);
    assert.equal((await c('/api/crm/team')).status, 403);
  }
});

test('owner can add an already-approved member (migration path)', async () => {
  const owner = client();
  await signIn(owner, 'team', OWNER);
  const uid = `MIG${run}`.toUpperCase();
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Moved Member', email: `moved-${run}@example.com`, uid } })).status, 200);
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Dup', email: `moved-${run}@example.com`, uid } })).status, 409);
  const member = client();
  await signIn(member, 'member', `moved-${run}@example.com`);
  assert.equal((await member('/api/members/me')).data.member.uid, uid);
  assert.equal((await member('/api/members/me')).data.member.isCoach, false, 'regular member: no Coach Studio link');
});

test('premium beta: owner-only seats, max 10, signed terminal hand-off, revoke frees the seat', async () => {
  const { createHmac } = await import('node:crypto');
  const owner = await ownerSession();
  const add = async (i) => {
    const email = `beta-${run}-${i}@example.com`;
    assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: `Beta Tester ${i}`, email, uid: `BETA${run}${i}` } })).status, 200);
    const { data } = await owner('/api/crm/members?status=approved');
    return { email, id: data.members.find(m => m.email === email).id };
  };
  const a = await add(0);
  const member = client(); await signIn(member, 'member', a.email);
  // Not a tester yet: no tab, no hand-off.
  assert.equal((await member('/api/members/me')).data.member.beta, false);
  assert.equal((await member('/api/members/terminal', { method: 'POST', body: {} })).status, 403);
  assert.equal((await member('/api/members/terminal/status')).status, 403, 'status is for testers only');

  // Managers can't hand out seats.
  const jong = client(); await signIn(jong, 'team', 'jong@skyteamtradinghub.com');
  assert.equal((await jong(`/api/crm/members/${a.id}/beta`, { method: 'POST', body: { on: true } })).status, 403);

  const on = await owner(`/api/crm/members/${a.id}/beta`, { method: 'POST', body: { on: true } });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.equal((await member('/api/members/me')).data.member.beta, true);
  const st = await member('/api/members/terminal/status');
  assert.equal(st.status, 200); assert.equal(typeof st.data.online, 'boolean');
  const open = await member('/api/members/terminal', { method: 'POST', body: {} });
  if (process.env.TERMINAL_SSO_SECRET) {
    assert.equal(open.status, 200, JSON.stringify(open.data));
    const t = new URL(open.data.url).searchParams.get('t');
    const [payload, sig] = t.split('.');
    const expect = createHmac('sha256', process.env.TERMINAL_SSO_SECRET).update(payload).digest('base64url');
    assert.equal(sig, expect, 'hand-off is signed with the shared secret');
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    assert.equal(p.email, a.email); assert.equal(p.aud, 'skyteam-terminal');
    assert.ok(p.exp - p.iat <= 120 && p.jti.length >= 16);
  } else {
    assert.equal(open.status, 503, 'terminal not switched on without the secret');
  }
  // Cross-site requests can't mint a hand-off.
  assert.equal((await member('/api/members/terminal', { method: 'POST', body: {}, origin: 'https://evil.example' })).status, 403);

  // Fill the remaining seats, then the next one is refused.
  const { data: count0 } = await owner('/api/crm/members');
  const extra = [];
  for (let i = 1; count0.betaCount + extra.length < count0.betaLimit; i++) {
    const m = await add(i); extra.push(m);
    assert.equal((await owner(`/api/crm/members/${m.id}/beta`, { method: 'POST', body: { on: true } })).status, 200);
  }
  const over = await add(99);
  assert.equal((await owner(`/api/crm/members/${over.id}/beta`, { method: 'POST', body: { on: true } })).status, 409);

  // Revoking the member frees the seat and ends the hand-off.
  assert.equal((await owner(`/api/crm/members/${a.id}`, { method: 'POST', body: { action: 'revoke', note: '' } })).status, 200);
  assert.equal((await member('/api/members/terminal', { method: 'POST', body: {} })).status, 401);
  assert.equal((await owner(`/api/crm/members/${over.id}/beta`, { method: 'POST', body: { on: true } })).status, 200, 'seat freed');
  for (const m of [...extra, over]) await owner(`/api/crm/members/${m.id}/beta`, { method: 'POST', body: { on: false } });
});

test('journal: after-trade reviews can carry a daily net result for the calendar', async () => {
  const owner = await ownerSession();
  const email = `cal-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Cal Tester', email, uid: `CAL${run}` } })).status, 200);
  const m = client(); await signIn(m, 'member', email);
  const ok = await m('/api/members/journal', { method: 'POST', body: { kind: 'review', entryDate: '2026-11-03', instrument: 'XAUUSD', net: '25.505', trades: '2', currency: 'cad', plan: 'x' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await m('/api/members/journal', { method: 'POST', body: { kind: 'review', entryDate: '2026-11-04', net: 'abc' } })).status, 400);
  assert.equal((await m('/api/members/journal', { method: 'POST', body: { kind: 'review', entryDate: '2026-11-04', net: '5', currency: 'XYZ' } })).status, 400);
  assert.equal((await m('/api/members/journal', { method: 'POST', body: { kind: 'review', entryDate: '2026-11-04', trades: '1.5' } })).status, 400);
  const { data } = await m('/api/members/journal');
  const e = data.entries.find(x => x.entry_date === '2026-11-03');
  assert.equal(e.data.net, 25.51); assert.equal(e.data.trades, 2); assert.equal(e.data.currency, 'CAD');
});

test("Lolo Ben's Masterclass: only a VIP gets a class, only the owner uploads and gives VIP", async () => {
  const owner = await ownerSession(), email = `vip-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Vip Tester', email, uid: `VIP${run}` } })).status, 200);
  const id = (await owner('/api/crm/members?status=approved')).data.members.find(m => m.email === email).id;
  // Its own test address, so the shared sign-in limit (10 per 15 minutes) stays free for the other tests.
  const member = client(), ip = { 'cf-connecting-ip': '203.0.113.77' };
  const code = await member('/api/members/auth/request', { method: 'POST', body: { identifier: email }, headers: ip });
  assert.equal((await member('/api/members/auth/verify', { method: 'POST', body: { challenge: code.data.challenge, code: code.data.devCode }, headers: ip })).status, 200);
  const lesson = { title: 'Test class', minutes: 5, boards: ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'], steps: [{ h: 'Welcome', x: 'Hello from the test.', b: 0 }, { x: 'Which one?', q: [['A', 'B'], 1, 'Because.'], junk: 'x' }] };
  // Uploading: nobody but the owner, and nothing that could run.
  assert.equal((await member('/api/crm/lolo-ben/1', { method: 'PUT', body: lesson })).status, 401);
  for (const bad of ['<svg><script>1</script></svg>', '<svg onload="x()"></svg>', '<img>', '<svg><a href="x">1</a></svg>'])
    assert.equal((await owner('/api/crm/lolo-ben/1', { method: 'PUT', body: { ...lesson, boards: [bad] } })).status, 400, bad);
  assert.equal((await owner('/api/crm/lolo-ben/1', { method: 'PUT', body: { ...lesson, steps: [{ x: 'a', b: 4 }] } })).status, 400);
  assert.equal((await owner('/api/crm/lolo-ben/1', { method: 'PUT', body: lesson })).status, 200);

  // Signed out: nothing. A normal member: titles only.
  assert.equal((await client()('/api/members/lolo-ben')).status, 401);
  assert.equal((await client()('/api/members/lolo-ben/1')).status, 401);
  const seen = await member('/api/members/lolo-ben');
  assert.equal(seen.data.vip, false); assert.equal(seen.data.classes[0].title, 'Test class');
  assert.ok(!JSON.stringify(seen.data).includes('Hello from the test'));
  const no = await member('/api/members/lolo-ben/1');
  assert.equal(no.status, 403); assert.ok(!JSON.stringify(no.data).includes('Hello from the test'));
  assert.equal((await member(`/api/crm/members/${id}/vip`, { method: 'POST', body: { on: true } })).status, 401);

  assert.equal((await owner(`/api/crm/members/${id}/vip`, { method: 'POST', body: { on: true } })).status, 200);
  assert.ok((await owner('/api/crm/members?status=vip')).data.members.some(m => m.id === id));
  const me = (await member('/api/members/me')).data.member; assert.equal(me.vip, true); assert.ok(me.loloBen >= 1);
  const yes = await member('/api/members/lolo-ben/1');
  assert.equal(yes.status, 200); assert.equal(yes.data.steps[0].x, 'Hello from the test.'); assert.equal(yes.data.steps[1].junk, undefined);
  assert.equal(yes.headers.get('cache-control'), 'no-store');
  assert.equal((await member('/api/members/lolo-ben/59')).status, 404);

  // Taking VIP away closes it at once; so does revoking the member, and approving again does not bring VIP back.
  await owner(`/api/crm/members/${id}/vip`, { method: 'POST', body: { on: false } });
  assert.equal((await member('/api/members/lolo-ben/1')).status, 403);
  await owner(`/api/crm/members/${id}/vip`, { method: 'POST', body: { on: true } });
  await owner(`/api/crm/members/${id}`, { method: 'POST', body: { action: 'revoke' } });
  assert.equal((await member('/api/members/lolo-ben/1')).status, 401);
  await owner(`/api/crm/members/${id}`, { method: 'POST', body: { action: 'approve' } });
  assert.equal((await owner('/api/crm/members?status=approved')).data.members.find(m => m.id === id).vip, 0);
});

test('CRM filters: prospects vs members in Contacts, new and beta views in Member requests', async () => {
  const owner = await ownerSession();
  // A contact whose email belongs to an approved member counts as a member; others are prospects.
  const memberEmail = `sep-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Sep Member', email: memberEmail, uid: `SEP${run}` } })).status, 200);
  const visitor = client();
  // Same UID, different email → filed in Contacts as a prospect (see access-request rules).
  await visitor('/api/members/access-request', { method: 'POST', body: { name: 'Sep Prospect', email: `sep-p-${run}@example.com`, uid: `SEP${run}`, consent: true, website: '' } });
  const all = await owner(`/api/crm/leads?q=sep-p-${run}`);
  assert.equal(all.data.leads.length, 1); assert.equal(all.data.leads[0].is_member, 0);
  assert.equal((await owner(`/api/crm/leads?q=sep-p-${run}&kind=prospects`)).data.leads.length, 1);
  assert.equal((await owner(`/api/crm/leads?q=sep-p-${run}&kind=members`)).data.leads.length, 0);
  assert.equal(typeof all.data.prospects, 'number'); assert.equal(typeof all.data.members, 'number');
  // The clash also shows in Member requests (needs review), and resubmitting doesn't file it twice.
  await visitor('/api/members/access-request', { method: 'POST', body: { name: 'Sep Prospect', email: `sep-p-${run}@example.com`, uid: `SEP${run}`, consent: true, website: '' } });
  assert.equal((await owner(`/api/crm/leads?q=sep-p-${run}`)).data.leads.length, 1, 'resubmit is not duplicated');
  const queue = (await owner('/api/crm/members?status=pending')).data.reviews;
  const item = queue.find(r => r.email === `sep-p-${run}@example.com`);
  assert.ok(item, 'clash appears in the review queue');
  // Approve from the queue: the clashing UID is refused with a clear reason; a corrected UID makes them a member.
  const clash = await owner(`/api/crm/leads/${item.id}/approve`, { method: 'POST', body: { uid: `SEP${run}` } });
  assert.equal(clash.status, 409); assert.match(clash.data.error, /already belongs to/);
  assert.equal((await owner(`/api/crm/leads/${item.id}/approve`, { method: 'POST', body: { uid: `SEPOK${run}` } })).status, 200);
  const approved = (await owner('/api/crm/members?status=approved')).data.members.find(m => m.email === `sep-p-${run}@example.com`);
  assert.ok(approved); assert.equal(approved.vt_uid, `SEPOK${run}`);
  assert.ok(!(await owner('/api/crm/members')).data.reviews.some(r => r.id === item.id), 'approved request leaves the queue');
  assert.equal((await owner(`/api/crm/leads?q=sep-p-${run}`)).data.leads[0].status, 'joined');
  // A plain website-form contact can be given member access with a UID.
  const formLead = (await owner(`/api/crm/leads?kind=prospects`)).data.leads.find(l => l.source !== 'Member access request (needs review)' && !l.is_member);
  if (formLead) {
    assert.equal((await owner(`/api/crm/leads/${formLead.id}/approve`, { method: 'POST', body: { uid: `FORM${run}` } })).status, 200);
    assert.ok((await owner('/api/crm/members?status=approved')).data.members.some(m => m.vt_uid === `FORM${run}`));
  }
  // Anti-spam: one email can send 3 requests an hour; validation errors don't count.
  const spam = client();
  const req = (extra = {}) => spam('/api/members/access-request', { method: 'POST', body: { name: 'Spam Test', email: `spam-${run}@example.com`, uid: `SPAM${run}`, consent: true, website: '', ...extra } });
  assert.equal((await req({ consent: false })).status, 400);
  for (let i = 0; i < 3; i++) assert.equal((await req()).status, 200);
  const blocked = await req();
  assert.equal(blocked.status, 429); assert.match(blocked.data.error, /wait about an hour/);

  const fresh = await owner('/api/crm/members?status=new');
  assert.ok(fresh.data.members.some(m => m.email === memberEmail), 'added today shows under New this week');
  const beta = await owner('/api/crm/members?status=beta');
  assert.ok(beta.data.members.every(m => m.beta === 1 && m.status === 'approved'));
});

test('practice trades from the terminal land in the journal once, signed, as PRACTICE', async () => {
  const { createHmac } = await import('node:crypto');
  const secret = process.env.TERMINAL_SSO_SECRET;
  if (!secret) return;                                   // runs where the worker has the shared secret
  const owner = await ownerSession();
  const email = `paper-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Paper Tester', email, uid: `PAP${run}` } })).status, 200);
  const id = (await owner('/api/crm/members?status=approved')).data.members.find(m => m.email === email).id;
  const raw = JSON.stringify({ member_id: String(id), trades: [{ ticket: 1, symbol: 'XAUUSD-STD', side: 'buy', volume: 0.1, open: 4051.66, close: 4056.2, profit: 45.4, reason: 'TP', time_open: 1795700000, time_close: 1795703600 }] });
  const post = (ts, sig, body = raw) => fetch(`${BASE}/api/terminal/journal`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sky-ts': ts, 'x-sky-sig': sig }, body });
  const sign = (ts, body = raw) => createHmac('sha256', secret).update(`${ts}.${body}`).digest('base64url');
  const now = String(Math.floor(Date.now() / 1000));
  assert.equal((await post(now, sign(now).replace(/.$/, c => (c === 'A' ? 'B' : 'A')))).status, 401, 'bad signature');
  const old = String(Math.floor(Date.now() / 1000) - 900);
  assert.equal((await post(old, sign(old))).status, 401, 'expired');
  const ok = await post(now, sign(now));
  assert.equal(ok.status, 200); assert.equal((await ok.json()).stored, 1);
  assert.equal((await (await post(now, sign(now))).json()).stored, 0, 'retries are not duplicated');
  const m = client(); await signIn(m, 'member', email);
  const e = (await m('/api/members/journal')).data.entries.find(x => x.session === 'Practice account');
  assert.ok(e); assert.equal(e.data.currency, 'PRACTICE'); assert.equal(e.data.net, 45.4); assert.equal(e.data.source, 'practice');
});

test('live trading room: team sets the Zoom link, only signed-in members see it', async () => {
  const owner = await ownerSession();
  assert.equal((await owner('/api/crm/live', { method: 'PUT', body: { zoomUrl: 'https://evil.example.com/j/1' } })).status, 400);
  const raw = 'https://us06web.zoom.us/j/1234567890?pwd=abcDEF.1&fbclid=IwY2xjaw#success';
  const saved = await owner('/api/crm/live', { method: 'PUT', body: { zoomUrl: raw, note: 'Mon-Fri 8 PM Toronto' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.zoomUrl, 'https://us06web.zoom.us/j/1234567890?pwd=abcDEF.1', 'tracking removed, passcode kept');

  assert.equal((await client()('/api/members/live')).status, 401, 'anonymous visitors never get the link');
  const page = await client()('/members');
  assert.ok(!String(page.data).includes('1234567890'), 'the link is not in the public page');

  const email = `live-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Live Member', email, uid: `LIVE${run}` } })).status, 200);
  const member = client(); await signIn(member, 'member', email);
  const live = await member('/api/members/live');
  assert.equal(live.status, 200);
  assert.equal(live.data.zoomUrl, 'https://us06web.zoom.us/j/1234567890?pwd=abcDEF.1');
  assert.equal(live.data.note, 'Mon-Fri 8 PM Toronto');
  assert.equal((await member('/api/crm/live')).status, 401, 'members cannot read or change the settings');
});

test('ACCM dashboard links: starter links, team edits them, only signed-in members see them', async () => {
  const owner = await ownerSession();
  const start = await owner('/api/crm/links');
  assert.equal(start.status, 200);
  assert.ok(start.data.links.some(l => l.url === 'https://signalsummary.org/'), 'starter links are there');
  assert.equal((await owner('/api/crm/links', { method: 'PUT', body: { links: [{ title: 'Bad', url: 'http://plain.example.com' }] } })).status, 400, 'https only');
  const saved = await owner('/api/crm/links', { method: 'PUT', body: { links: [{ title: 'ACCM', url: 'https://accm.global/', note: 'Account' }, { title: '', url: 'https://signalsummary.org/' }] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.links[1].title, 'signalsummary.org', 'empty name falls back to the site name');

  assert.equal((await client()('/api/members/links')).status, 401, 'anonymous visitors never get the links');
  const email = `links-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Links Member', email, uid: `LNK${run}` } })).status, 200);
  const member = client(); const ip = { 'cf-connecting-ip': '203.0.113.85' }; // own address: keeps the shared code limit for later tests
  const lreq = await member('/api/members/auth/request', { method: 'POST', body: { identifier: email }, headers: ip });
  assert.equal((await member('/api/members/auth/verify', { method: 'POST', body: { challenge: lreq.data.challenge, code: lreq.data.devCode }, headers: ip })).status, 200);
  const got = await member('/api/members/links');
  assert.equal(got.status, 200);
  assert.deepEqual(got.data.links.map(l => l.url), ['https://accm.global/', 'https://signalsummary.org/']);
  assert.equal((await member('/api/crm/links', { method: 'PUT', body: { links: [] } })).status, 401, 'members cannot change the links');
});

test('owner can import contacts from a CSV; same email is never added twice', async () => {
  const owner = await ownerSession();
  const rows = [
    { name: 'Import One', email: `imp1-${run}@example.com`, phone: '4165550000', country: 'Canada', city: 'Toronto', created_at: '2026-11-08T17:02:00Z', source: 'video-registration' },
    { name: 'Import Two', email: `IMP2-${run}@example.com`, phone: '', country: 'Canada', city: '' },
    { name: 'Import Two again', email: `imp2-${run}@example.com` },
    { name: 'Bad', email: 'not-an-email' },
  ];
  const first = await owner('/api/crm/leads/import', { method: 'POST', body: { rows, source: 'old-site' } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.added, 2); assert.equal(first.data.skipped.length, 1); assert.equal(first.data.errors.length, 1);
  const again = await owner('/api/crm/leads/import', { method: 'POST', body: { rows, source: 'old-site' } });
  assert.equal(again.data.added, 0, 'running the same file twice adds nobody');
  const found = (await owner(`/api/crm/leads?q=imp1-${run}`)).data.leads[0];
  assert.equal(found.source, 'old-site:video-registration'); assert.equal(found.created_at, '2026-11-08T17:02:00.000Z');
  const jong = client(); await signIn(jong, 'team', 'jong@skyteamtradinghub.com');
  assert.equal((await jong('/api/crm/leads/import', { method: 'POST', body: { rows } })).status, 403, 'managers cannot import');
});

test('session plans: owner-only webhook key, TradingView posts, only members read them', async () => {
  const owner = await ownerSession();
  const hook = await owner('/api/crm/plans/webhook');
  assert.equal(hook.status, 200, JSON.stringify(hook.data));
  const url = new URL(hook.data.url);
  assert.equal(url.pathname, '/api/plans/webhook');
  const path = url.pathname + url.search;

  // TradingView sends no Origin header and may send text/plain.
  const tv = (p, body, type = 'application/json') => fetch(BASE + p, { method: 'POST', headers: { 'content-type': type }, body });
  assert.equal((await tv('/api/plans/webhook?key=wrong', '{}')).status, 401, 'wrong key rejected');
  assert.equal((await tv('/api/plans/webhook', '{}')).status, 401, 'missing key rejected');
  const plan = { kind: 'ny', symbol: 'xauusd', side: 'buy', grade: 'A+', price: '3,755.2', text: `SKY TEAM | XAUUSD | NY plan ${run}\nBUY: IF sweep 3,745 AND MSS up`,
    levels: [{ label: 'TP1', price: 3777.96, role: 'tp' }, { label: 'Sweep', price: 3745, role: 'trigger' }, { label: 'bad', price: 'x', role: 'tp' }, { label: 'evil', price: 1, role: 'script' }] };
  const posted = await tv(path, JSON.stringify(plan), 'text/plain; charset=utf-8');
  assert.equal(posted.status, 200, await posted.clone().text());
  assert.equal((await tv(path, 'Plain alert text from TradingView', 'text/plain')).status, 200, 'plain text becomes a note');
  assert.equal((await tv(path, JSON.stringify({ kind: 'nope', text: 'x' }))).status, 400);
  const daily = await tv(path, JSON.stringify({ kind: 'daily', symbol: 'XAUUSD', text: `Daily ${run}`, price: 3755 }));
  assert.equal(daily.status, 200);
  const trig = await tv(path, JSON.stringify({ kind: 'trigger', symbol: 'XAUUSD', side: 'buy', grade: 'A+', text: `BUY READY ${run}` }));
  assert.equal(trig.status, 200);

  assert.equal((await client()('/api/members/plans')).status, 401, 'anonymous visitors never see plans');
  const email = `plans-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Plans Member', email, uid: `PLAN${run}` } })).status, 200);
  const member = client(); await signIn(member, 'member', email);
  const got = await member('/api/members/plans');
  assert.equal(got.status, 200);
  const ny = got.data.plans.find(p => p.kind === 'ny' && p.symbol === 'XAUUSD');
  assert.ok(ny && ny.text.includes(run), 'latest NY plan returned');
  assert.equal(ny.price, 3755.2);
  assert.deepEqual(ny.levels.map(l => l.label), ['TP1', 'Sweep'], 'invalid levels dropped');
  assert.ok(got.data.plans.some(p => p.kind === 'daily' && p.text === `Daily ${run}`));
  assert.ok(got.data.plans.some(p => p.kind === 'note'));
  assert.ok(got.data.triggers.some(t => t.text === `BUY READY ${run}`));
  assert.equal((await member('/api/crm/plans/webhook')).status, 401, 'members cannot see the webhook key');
  const manual = await owner('/api/crm/plans', { method: 'POST', body: { kind: 'london', symbol: 'NAS100', side: '', price: 21450, text: `Manual London ${run}`, levels: [{ label: 'Sweep', price: 21520, role: 'trigger' }, { label: 'TP1', price: 21380, role: 'tp' }] } });
  assert.equal(manual.status, 200, JSON.stringify(manual.data));
  assert.equal((await member('/api/crm/plans', { method: 'POST', body: { kind: 'ny', text: 'x' } })).status, 401, 'members cannot post plans');
  assert.ok((await member('/api/members/plans')).data.plans.some(p => p.text === `Manual London ${run}` && p.levels.length === 2));
  const teaser = await client()('/api/plans/teaser');
  assert.equal(teaser.status, 200, 'teaser is public');
  const nas = teaser.data.plans.find(p => p.symbol === 'NAS100');
  assert.ok(nas && nas.kind === 'london', 'latest NAS100 plan');
  assert.equal(nas.text, undefined, 'no copy-paste text in the teaser');
  const flat = JSON.stringify(teaser.data);
  assert.ok(!flat.includes('21520') && !flat.includes('21380') && !flat.includes('3777.96'), 'no real prices in the teaser');

  const rotated = await owner('/api/crm/plans/webhook', { method: 'POST' });
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.data.url, hook.data.url);
  assert.equal((await tv(path, JSON.stringify(plan))).status, 401, 'old address stops working');
  const nu = new URL(rotated.data.url);
  assert.equal((await tv(nu.pathname + nu.search, JSON.stringify(plan))).status, 200);
});

test('coaches: owner adds a coach, coach posts with media, members like and ask, coach replies', async () => {
  const owner = await ownerSession();
  const coachEmail = `coach-${run}@example.com`;
  assert.equal((await owner('/api/crm/coaches', { method: 'POST', body: { name: 'Coach Test', email: coachEmail } })).status, 200);
  const list = await owner('/api/crm/coaches');
  const row = list.data.coaches.find(c => c.email === coachEmail);
  assert.ok(row && row.active === 1);

  // Not a coach → no code; a coach signs in at /coach.
  const stranger = client();
  const nope = await stranger('/api/coach/auth/request', { method: 'POST', body: { email: `nobody-${run}@example.com` } });
  assert.equal(nope.status, 200); assert.equal(nope.data.devCode, undefined, 'no code for strangers');
  const coach = client();
  const req = await coach('/api/coach/auth/request', { method: 'POST', body: { email: coachEmail } });
  assert.ok(req.data.devCode);
  assert.equal((await coach('/api/coach/auth/verify', { method: 'POST', body: { challenge: req.data.challenge, code: req.data.devCode } })).status, 200);
  const me = await coach('/api/coach/me');
  assert.equal(me.status, 200); assert.equal(me.data.name, 'Coach Test'); assert.ok(me.data.webhookUrl.includes('/api/coach/webhook?key='));
  assert.equal((await coach('/api/crm/leads')).status, 403, 'a coach is not a CRM user');
  // A coach who is also a member sees the Coach Studio link in the hub; other members don't.
  const both = client();
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Coach Member', email: coachEmail, uid: `CM${run}`.toUpperCase() } })).status, 200);
  const ip = { 'cf-connecting-ip': '203.0.113.78' }; // own address: earlier tests used up the shared code limit
  const breq = await both('/api/members/auth/request', { method: 'POST', body: { identifier: coachEmail }, headers: ip });
  assert.equal((await both('/api/members/auth/verify', { method: 'POST', body: { challenge: breq.data.challenge, code: breq.data.devCode }, headers: ip })).status, 200);
  assert.equal((await both('/api/members/me')).data.member.isCoach, true);

  // Upload: raw body with its content type.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const upload = await rawPost(coach, '/api/coach/media', png, 'image/png');
  assert.equal(upload.status, 200, JSON.stringify(upload.data));
  assert.ok(upload.data.key);
  assert.equal((await rawPost(coach, '/api/coach/media', Buffer.from('hi'), 'text/plain')).status, 415, 'only images and videos');

  assert.equal((await coach('/api/coach/posts', { method: 'POST', body: { body: 'x', youtube: 'https://example.com/v' } })).status, 400, 'bad YouTube link');
  assert.equal((await coach('/api/coach/posts', { method: 'POST', body: { images: ['999-notmineaaaaaaaaaaaaaaaaaa'] } })).status, 400, 'only own uploads');
  const post = await coach('/api/coach/posts', { method: 'POST', body: {
    body: `XAUUSD NY plan ${run}`, symbol: 'xauusd', side: 'buy', trend: { '4H': 'bull', '15m': 'bear', 'bad': 'bull', '1H': 'sideways' },
    images: [upload.data.key], youtube: 'https://youtu.be/dQw4w9WgXcQ' } });
  assert.equal(post.status, 200, JSON.stringify(post.data));
  const profile = await coach('/api/coach/profile', { method: 'PUT', body: { name: 'Coach Test', headline: 'Gold scalper', bio: 'Hi', markets: 'XAUUSD, NAS100', accent: '#0f9d76', avatar: upload.data.key } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));

  // Webhook posts too.
  const hook = new URL(me.data.webhookUrl);
  const tv = await fetch(BASE + hook.pathname + hook.search, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ text: `Indicator post ${run}`, symbol: 'NAS100', trend: { '5m': 'bear' } }) });
  assert.equal(tv.status, 200);
  assert.equal((await fetch(BASE + '/api/coach/webhook?key=wrongwrongwrongwrongwrong', { method: 'POST', body: 'x' })).status, 401);

  // Members.
  assert.equal((await client()('/api/members/feed')).status, 401);
  assert.equal((await client()(upload.data.url)).status, 401, 'media needs a sign-in');
  const email = `fan-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Fan Member Person', email, uid: `FAN${run}` } })).status, 200);
  const member = client(); await signIn(member, 'member', email);
  const coaches = await member('/api/members/coaches');
  const c = coaches.data.coaches.find(x => x.id === row.id);
  assert.ok(c && c.headline === 'Gold scalper' && c.accent === '#0f9d76' && c.avatar.startsWith('/api/media/'));
  const feed = await member(`/api/members/feed?coach=${row.id}`);
  const p = feed.data.posts.find(x => x.body === `XAUUSD NY plan ${run}`);
  assert.ok(p, 'post in feed');
  assert.deepEqual(p.trend, { '4H': 'bull', '15m': 'bear' }, 'only valid timeframes and trends kept');
  assert.equal(p.symbol, 'XAUUSD');
  assert.deepEqual(p.media.map(m => m.type), ['image', 'youtube']);
  assert.ok(feed.data.posts.some(x => x.body === `Indicator post ${run}` && x.source === 'indicator'));

  const img = await fetch(BASE + p.media[0].url, { headers: { cookie: member.cookieHeader(), range: 'bytes=0-3' } });
  assert.equal(img.status, 206); assert.equal(img.headers.get('content-range'), `bytes 0-3/${png.length}`);

  const liked = await member(`/api/members/posts/${p.id}/like`, { method: 'POST' });
  assert.deepEqual(liked.data, { liked: true, likes: 1 });
  assert.equal((await member(`/api/members/posts/${p.id}/comments`, { method: 'POST', body: { body: 'Where is the stop?' } })).status, 200);
  assert.equal((await coach(`/api/coach/posts/${p.id}/comments`, { method: 'POST', body: { body: 'Below the sweep wick.' } })).status, 200);
  const trending = await member(`/api/members/feed?coach=${row.id}&sort=trending`);
  assert.equal(trending.data.posts[0].id, p.id, 'liked and asked post trends first');
  const thread = trending.data.posts[0].comments;
  assert.deepEqual(thread.map(t => [t.author, t.authorKind]), [['Fan P.', 'member'], ['Coach Test', 'coach']]);
  assert.equal((await member(`/api/comments/${thread[1].id}`, { method: 'DELETE' })).status, 403, "members can't delete the coach's reply");
  assert.equal((await member(`/api/comments/${thread[0].id}`, { method: 'DELETE' })).status, 200);

  // Owner turns the coach off: page and posts disappear, coach is locked out.
  assert.equal((await owner(`/api/crm/coaches/${row.id}`, { method: 'POST', body: { active: false } })).status, 200);
  assert.ok(!(await member('/api/members/coaches')).data.coaches.some(x => x.id === row.id));
  assert.equal((await member(`/api/members/feed?coach=${row.id}`)).data.posts.length, 0);
  assert.equal((await coach('/api/coach/me')).status, 403);
});

async function rawPost(call, path, body, type) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': type, cookie: call.cookieHeader(), origin: BASE }, body });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

test('remember me: ticked = long sign-in (members 180 days, coaches 60), unticked = ends with the browser', async () => {
  const owner = await ownerSession();
  const verify = async (base, body, remember) => {
    const c = client();
    const headers = { 'cf-connecting-ip': '203.0.113.77' }; // own address: earlier tests used up the shared code limit
    const req = await c(`/api/${base}/auth/request`, { method: 'POST', body, headers });
    assert.ok(req.data.devCode, JSON.stringify(req.data));
    const ver = await c(`/api/${base}/auth/verify`, { method: 'POST', headers, body: { challenge: req.data.challenge, code: req.data.devCode, ...(remember === undefined ? {} : { remember }) } });
    assert.equal(ver.status, 200, JSON.stringify(ver.data));
    assert.equal((await c(base === 'members' ? '/api/members/me' : '/api/coach/me')).status, 200, 'signed in');
    return ver.headers.getSetCookie().join(';');
  };
  const member = async (tag, remember) => {
    const mail = `remember-${tag}-${run}@example.com`;
    assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Remember Me', email: mail, uid: `REM${tag}${run}`.toUpperCase() } })).status, 200);
    return verify('members', { identifier: mail }, remember);
  };
  const coach = async (tag, remember) => {
    const mail = `remember-coach-${tag}-${run}@example.com`;
    assert.equal((await owner('/api/crm/coaches', { method: 'POST', body: { name: 'Remember Coach', email: mail } })).status, 200);
    return verify('coach', { email: mail }, remember);
  };
  assert.match(await member('a', true), /Max-Age=15552000/);
  assert.match(await member('b', undefined), /Max-Age=15552000/, 'older pages without the box stay remembered');
  assert.doesNotMatch(await member('c', false), /Max-Age/);
  assert.match(await coach('a', true), /Max-Age=5184000/);
  assert.doesNotMatch(await coach('b', false), /Max-Age/);
});

test('coaches: owner edits name and email, email clash is refused, remove deletes the coach and their posts', async () => {
  const owner = await ownerSession();
  const a = `edit-a-${run}@example.com`, b = `edit-b-${run}@example.com`, moved = `edit-moved-${run}@example.com`;
  for (const [name, mail] of [['Edit A', a], ['Edit B', b]]) assert.equal((await owner('/api/crm/coaches', { method: 'POST', body: { name, email: mail } })).status, 200);
  const find = async mail => (await owner('/api/crm/coaches')).data.coaches.find(c => c.email === mail);
  const ca = await find(a);
  assert.equal((await owner(`/api/crm/coaches/${ca.id}`, { method: 'PUT', body: { name: 'Edit B clash', email: b } })).status, 409, 'two coaches cannot share an email');
  assert.equal((await owner(`/api/crm/coaches/${ca.id}`, { method: 'PUT', body: { name: 'Coach Renamed', email: moved } })).status, 200);
  const renamed = await find(moved);
  assert.equal(renamed.id, ca.id); assert.equal(renamed.name, 'Coach Renamed'); assert.equal(await find(a), undefined);
  // The new email can sign in at /coach and post; the old one can't.
  const ip = { 'cf-connecting-ip': '203.0.113.79' };
  const oldTry = await client()('/api/coach/auth/request', { method: 'POST', body: { email: a }, headers: ip });
  assert.equal(oldTry.data.devCode, undefined, 'old email gets no code');
  const coach = client();
  const req = await coach('/api/coach/auth/request', { method: 'POST', body: { email: moved }, headers: ip });
  assert.equal((await coach('/api/coach/auth/verify', { method: 'POST', body: { challenge: req.data.challenge, code: req.data.devCode }, headers: ip })).status, 200);
  assert.equal((await coach('/api/coach/posts', { method: 'POST', body: { body: 'Post that will be removed', symbol: 'XAUUSD', side: 'buy' } })).status, 200);
  assert.equal((await find(moved)).posts, 1);
  // Only the owner can edit or remove.
  assert.equal((await coach(`/api/crm/coaches/${ca.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await owner(`/api/crm/coaches/${ca.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(await find(moved), undefined);
  assert.ok([401, 403].includes((await coach('/api/coach/me')).status), 'removed coach is locked out of the studio');
});

test('member sign-in: UID matches ignoring capitals and spaces; revoked members are told access is off', async () => {
  const owner = await ownerSession();
  const mail = `uidcase-${run}@example.com`, uid = `AbC${run}`.toUpperCase();
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Uid Case', email: mail, uid } })).status, 200);
  const ip = { 'cf-connecting-ip': '203.0.113.80' };
  const r = await client()('/api/members/auth/request', { method: 'POST', body: { identifier: ` ${uid.toLowerCase()} ` }, headers: ip });
  assert.equal(r.status, 200); assert.ok(r.data.devCode, 'lowercase UID with spaces still gets a code');
  const id = (await owner('/api/crm/members')).data.members.find(m => m.email === mail).id;
  assert.equal((await owner(`/api/crm/members/${id}`, { method: 'POST', body: { action: 'revoke' } })).status, 200);
  const off = await client()('/api/members/auth/request', { method: 'POST', body: { identifier: mail }, headers: ip });
  assert.equal(off.status, 403); assert.match(off.data.error, /switched off/);
});

test('one sign-in: owner switches Coach on for a member, who then uses Coach Studio with the member sign-in', async () => {
  const owner = await ownerSession();
  const mail = `onesignin-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'One Signin', email: mail, uid: `ONE${run}`.toUpperCase() } })).status, 200);
  const id = (await owner('/api/crm/members')).data.members.find(m => m.email === mail).id;
  const ip = { 'cf-connecting-ip': '203.0.113.82' };
  const m = client();
  const r = await m('/api/members/auth/request', { method: 'POST', body: { identifier: mail }, headers: ip });
  assert.equal((await m('/api/members/auth/verify', { method: 'POST', body: { challenge: r.data.challenge, code: r.data.devCode }, headers: ip })).status, 200);
  assert.equal((await m('/api/coach/me')).status, 403, 'not a coach yet');
  // Only the owner can switch Coach on.
  assert.equal((await m(`/api/crm/members/${id}/coach`, { method: 'POST', body: { on: true } })).status, 401);
  assert.equal((await owner(`/api/crm/members/${id}/coach`, { method: 'POST', body: { on: true } })).status, 200);
  assert.equal((await owner('/api/crm/members')).data.members.find(x => x.id === id).coach, 1);
  assert.equal((await m('/api/members/me')).data.member.isCoach, true);
  const me = await m('/api/coach/me');
  assert.equal(me.status, 200, 'member session opens Coach Studio'); assert.equal(me.data.name, 'One Signin');
  assert.equal((await m('/api/coach/posts', { method: 'POST', body: { body: 'Posted with the member sign-in', symbol: 'XAUUSD', side: 'sell' } })).status, 200);
  // Switching Coach off hides the studio again.
  assert.equal((await owner(`/api/crm/members/${id}/coach`, { method: 'POST', body: { on: false } })).status, 200);
  assert.equal((await m('/api/coach/me')).status, 403);
});

test('coach feed: members search posts by symbol (MGC, MNQ or any typed symbol)', async () => {
  const owner = await ownerSession();
  const mail = `symbols-${run}@example.com`;
  assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name: 'Sym Coach', email: mail, uid: `SYM${run}`.toUpperCase() } })).status, 200);
  const id = (await owner('/api/crm/members')).data.members.find(m => m.email === mail).id;
  assert.equal((await owner(`/api/crm/members/${id}/coach`, { method: 'POST', body: { on: true } })).status, 200);
  const ip = { 'cf-connecting-ip': '203.0.113.83' };
  const m = client();
  const r = await m('/api/members/auth/request', { method: 'POST', body: { identifier: mail }, headers: ip });
  assert.equal((await m('/api/members/auth/verify', { method: 'POST', body: { challenge: r.data.challenge, code: r.data.devCode }, headers: ip })).status, 200);
  for (const symbol of ['mgc', 'MNQ', 'XAUUSD']) assert.equal((await m('/api/coach/posts', { method: 'POST', body: { body: `${symbol} idea ${run}`, symbol } })).status, 200);
  const only = async q => (await m(`/api/members/feed?symbol=${q}`)).data.posts.filter(p => p.body.endsWith(run)).map(p => p.symbol).sort();
  assert.deepEqual(await only('MGC'), ['MGC'], 'lowercase symbol was saved as MGC');
  assert.deepEqual(await only('MNQ'), ['MNQ']);
  assert.deepEqual(await only('M'), ['MGC', 'MNQ'], 'search matches the start of the symbol');
  assert.equal((await only('')).length, 3, 'empty search shows everything');
});

test('coach-post alerts: member switches on, a coach post arrives encrypted and signed; off stops it; dead devices are removed', async () => {
  const { createServer } = await import('node:http');
  const nodeCrypto = await import('node:crypto');
  const received = [];
  let reply = 201;
  const srv = createServer((req, res) => { const parts = []; req.on('data', c => parts.push(c)); req.on('end', () => { received.push({ url: req.url, headers: req.headers, body: Buffer.concat(parts) }); res.writeHead(reply); res.end(); }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    // The member's "device": a P-256 key pair + auth secret, like a browser makes.
    const ecdh = nodeCrypto.createECDH('prime256v1'); ecdh.generateKeys();
    const authSecret = nodeCrypto.randomBytes(16);
    const subscription = { endpoint: `http://127.0.0.1:${port}/push/device-${run}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') } };
    const decrypt = buf => {
      const salt = buf.subarray(0, 16), idlen = buf[20], asPub = buf.subarray(21, 21 + idlen), ct = buf.subarray(21 + idlen);
      const shared = ecdh.computeSecret(asPub);
      const ikm = Buffer.from(nodeCrypto.hkdfSync('sha256', shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPub]), 32));
      const cek = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
      const nonce = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
      const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
      const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
    };

    const owner = await ownerSession();
    const ip = { 'cf-connecting-ip': '203.0.113.84' };
    const signIn = async (mail, name, uid) => {
      assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name, email: mail, uid } })).status, 200);
      const c = client();
      const r = await c('/api/members/auth/request', { method: 'POST', body: { identifier: mail }, headers: ip });
      assert.equal((await c('/api/members/auth/verify', { method: 'POST', body: { challenge: r.data.challenge, code: r.data.devCode }, headers: ip })).status, 200);
      return c;
    };
    const member = await signIn(`alerts-${run}@example.com`, 'Alert Member', `ALR${run}`.toUpperCase());
    const coachMail = `alerts-coach-${run}@example.com`;
    const coach = await signIn(coachMail, 'Coach Alert', `ALC${run}`.toUpperCase());
    const cid = (await owner('/api/crm/members')).data.members.find(m => m.email === coachMail).id;
    assert.equal((await owner(`/api/crm/members/${cid}/coach`, { method: 'POST', body: { on: true } })).status, 200);

    const key = (await member('/api/members/push/key')).data.key;
    assert.ok(key && key.length === 87, 'server has a VAPID public key');
    assert.equal((await client()('/api/members/push/subscribe', { method: 'POST', body: { subscription } })).status, 401, 'members only');
    assert.equal((await member('/api/members/push/subscribe', { method: 'POST', body: { subscription } })).status, 200);

    const waitFor = async n => { for (let i = 0; i < 40 && received.length < n; i++) await new Promise(r => setTimeout(r, 100)); };
    assert.equal((await coach('/api/coach/posts', { method: 'POST', body: { body: 'MGC buy the pullback 4152-4155', symbol: 'MGC', side: 'buy' } })).status, 200);
    await waitFor(1);
    assert.equal(received.length, 1, 'one alert sent');
    const got = received[0];
    assert.equal(got.headers['content-encoding'], 'aes128gcm');
    // VAPID: JWT signed with the server key, audience = push service origin.
    const [, token, k] = got.headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, key);
    const [h, c, sig] = token.split('.');
    assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, `http://127.0.0.1:${port}`);
    const pub = nodeCrypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(key, 'base64url').subarray(1, 33).toString('base64url'), y: Buffer.from(key, 'base64url').subarray(33).toString('base64url') }, format: 'jwk' });
    assert.ok(nodeCrypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'VAPID signature valid');
    const msg = decrypt(got.body);
    assert.equal(msg.title, '🎙 Coach Alert · MGC BUY');
    assert.equal(msg.side, 'buy', 'side tells the app which sound to play');
    assert.match(msg.body, /pullback 4152-4155/);
    assert.match(msg.url, /^\/members\?tab=coaches#post-\d+$/);

    // Off: no more alerts for this device.
    assert.equal((await member('/api/members/push/unsubscribe', { method: 'POST', body: { endpoint: subscription.endpoint } })).status, 200);
    await coach('/api/coach/posts', { method: 'POST', body: { body: 'second post', symbol: 'MNQ' } });
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(received.length, 1, 'switched off: nothing sent');

    // A device that's gone (410) is removed automatically.
    await member('/api/members/push/subscribe', { method: 'POST', body: { subscription } });
    reply = 410;
    await coach('/api/coach/posts', { method: 'POST', body: { body: 'third post' } });
    await waitFor(2); reply = 201;
    await coach('/api/coach/posts', { method: 'POST', body: { body: 'fourth post' } });
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(received.length, 2, 'gone device was dropped after the 410');
  } finally { srv.close(); }
});

test('chat rooms: members talk in real time, announcements are read-only, only own or moderated deletes', async () => {
  const owner = await ownerSession();
  const ip = { 'cf-connecting-ip': '203.0.113.86' }; // own address: keeps the shared code limit for other tests
  async function memberOn(name, email, uid) {
    assert.equal((await owner('/api/crm/members', { method: 'POST', body: { name, email, uid } })).status, 200);
    const c = client();
    const r = await c('/api/members/auth/request', { method: 'POST', body: { identifier: email }, headers: ip });
    assert.equal((await c('/api/members/auth/verify', { method: 'POST', body: { challenge: r.data.challenge, code: r.data.devCode }, headers: ip })).status, 200);
    return c;
  }
  const ana = await memberOn('Ana Reyes Santos', `chat-a-${run}@example.com`, `CHA${run}`);
  const ben = await memberOn('Ben Cruz', `chat-b-${run}@example.com`, `CHB${run}`);

  assert.equal((await client()('/api/chat/rooms')).status, 401, 'signed-out visitors get nothing');
  const rooms = (await ana('/api/chat/rooms')).data.rooms;
  assert.deepEqual(rooms.map(r => r.id), ['lounge', 'gold', 'nas', 'news']);
  assert.equal(rooms.find(r => r.id === 'news').canPost, false, 'members only read announcements');

  const wsBase = BASE.replace(/^http/, 'ws') + '/api/chat/ws?room=';
  function open(who, room, origin = BASE) {
    const ws = new WebSocket(wsBase + room, { headers: { cookie: who.cookieHeader(), origin } });
    const inbox = []; const waiters = [];
    ws.onmessage = ev => { const d = JSON.parse(ev.data); inbox.push(d); waiters.splice(0).forEach(w => w()); };
    const next = async (type, pred = () => true) => {
      for (let i = 0; i < 50; i++) {
        const hit = inbox.find(d => d.type === type && pred(d));
        if (hit) { inbox.splice(inbox.indexOf(hit), 1); return hit; }
        await new Promise(r => { waiters.push(r); setTimeout(r, 100); });
      }
      throw new Error(`no ${type} message`);
    };
    const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    return { ws, next, ready, send: o => ws.send(JSON.stringify(o)) };
  }

  // Cross-site pages can't open a member's chat.
  const evil = open(ana, 'lounge', 'https://evil.example.com');
  await assert.rejects(evil.ready);

  const a = open(ana, 'lounge'); await a.ready;
  const helloA = await a.next('hello');
  const b = open(ben, 'lounge'); await b.ready;
  await b.next('hello');
  assert.equal((await a.next('presence', d => d.online === 2)).online, 2);

  a.send({ type: 'send', body: 'Hi team <b>gold</b> looks heavy' });
  const got = await b.next('message');
  assert.equal(got.message.body, 'Hi team <b>gold</b> looks heavy', 'text kept as text');
  assert.equal(got.message.name, 'Ana S.', 'surname shortened');
  assert.equal(got.message.memberId, helloA.me.id);

  b.send({ type: 'delete', id: got.message.id });
  assert.match((await b.next('error')).error, /only delete your own/);
  a.send({ type: 'delete', id: got.message.id });
  assert.equal((await b.next('deleted')).id, got.message.id);

  for (let i = 0; i < 6; i++) b.send({ type: 'send', body: `spam ${i}` });
  assert.match((await b.next('error')).error, /Slow down/);

  const late = open(ben, 'lounge'); await late.ready;
  const history = (await late.next('hello')).messages;
  assert.ok(history.some(m => m.id === got.message.id && m.deleted && !m.body), 'history keeps the deleted marker, not the text');
  assert.ok(history.some(m => m.body === 'spam 0'));

  const news = open(ana, 'news'); await news.ready; await news.next('hello');
  news.send({ type: 'send', body: 'can I post?' });
  assert.match((await news.next('error')).error, /Only coaches/);

  for (const s of [a, b, late, news]) s.ws.close();
});
