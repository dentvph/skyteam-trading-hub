// Free 3-minute classes: owner upload, public list, public video with Range (needed by iPhones), removal.
import test from 'node:test';
import assert from 'node:assert/strict';
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OWNER = process.env.OWNER || 'dennis@skyteamtradinghub.com';

test('free classes: only the owner uploads, everybody can watch', async () => {
  const send = (path, method, body, type, cookie) => fetch(BASE + path, { method, body, headers: { origin: BASE, ...(type ? { 'content-type': type } : {}), ...(cookie ? { cookie } : {}) } });
  const mp4 = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
  const path = '/api/crm/classes/97.mp4?title=Up%20%26%20down%20%E2%80%94%20test&seconds=199';
  assert.equal((await send(path, 'PUT', mp4, 'video/mp4')).status, 401);
  const req = await (await send('/api/crm/auth/request', 'POST', JSON.stringify({ email: OWNER }), 'application/json')).json();
  const ver = await send('/api/crm/auth/verify', 'POST', JSON.stringify({ challenge: req.challenge, code: req.devCode }), 'application/json');
  const cookie = ver.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  assert.equal((await send(path, 'PUT', mp4, 'video/mp4', cookie)).status, 200);
  assert.equal((await send('/api/crm/classes/97.jpg', 'PUT', Buffer.from('jpg'), 'image/jpeg', cookie)).status, 200);
  assert.equal((await send('/api/crm/classes/97.mp4?seconds=1', 'PUT', mp4, 'video/mp4', cookie)).status, 400, 'a title is needed');
  assert.equal((await send(path, 'PUT', mp4, 'text/html', cookie)).status, 415);

  const { classes } = await (await fetch(BASE + '/api/classes')).json();
  const c = classes.find(x => x.number === 97);
  assert.deepEqual([c.title, c.seconds, c.bytes, c.video], ['Up & down — test', 199, 5000, '/api/classes/97.mp4']);
  assert.ok(c.poster.startsWith('/api/classes/97.jpg?v='));
  const all = await fetch(BASE + c.video);
  assert.deepEqual([all.status, all.headers.get('content-type'), all.headers.get('accept-ranges')], [200, 'video/mp4', 'bytes']);
  assert.ok(Buffer.from(await all.arrayBuffer()).equals(mp4));
  for (const [range, want, from, to] of [['bytes=0-1', 'bytes 0-1/5000', 0, 2], ['bytes=4000-', 'bytes 4000-4999/5000', 4000, 5000], ['bytes=-10', 'bytes 4990-4999/5000', 4990, 5000]]) {
    const r = await fetch(BASE + c.video, { headers: { range } });
    assert.deepEqual([r.status, r.headers.get('content-range')], [206, want]);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(mp4.subarray(from, to)), range);
  }
  assert.equal((await fetch(BASE + c.video, { headers: { range: 'bytes=9000-' } })).status, 416);
  const head = await fetch(BASE + c.video, { method: 'HEAD' });
  assert.deepEqual([head.status, head.headers.get('content-length')], [200, '5000']);
  assert.equal((await send('/api/crm/classes/97', 'DELETE')).status, 401);
  assert.equal((await send('/api/crm/classes/97', 'DELETE', undefined, undefined, cookie)).status, 200);
  assert.equal((await fetch(BASE + c.video)).status, 404);
});

test('home page: open to everybody, classes come right after the first view, the form is a box that can be closed', async () => {
  const page = await (await fetch(BASE + '/')).text();
  const at = s => { assert.equal(page.split(s).length, 2, s); return page.indexOf(s); };
  assert.ok(!/<div id="landing-content"[^>]*(hidden|inert)/.test(page) && !page.includes('community-entry'));
  assert.ok(at('class="hero astra-hero"') < at('id="classes"') && at('id="classes"') < at('id="overview"'));
  assert.ok(at('id="lead-dialog"') < at('id="lead-close"'));
});
