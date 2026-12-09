(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  async function api(path, options = {}) {
    const init = { credentials: 'same-origin', ...options, headers: { ...(options.body && !(options.body instanceof Blob) ? { 'content-type': 'application/json' } : {}), ...options.headers } };
    if (init.body && typeof init.body !== 'string' && !(init.body instanceof Blob)) init.body = JSON.stringify(init.body);
    const r = await fetch(path, init);
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
    if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }
  const say = (node, text, kind = 'error') => { node.className = `msg ${kind}`; node.textContent = text; };
  function busy(button, label) { const old = button.textContent; button.disabled = true; button.textContent = label; return () => { button.disabled = false; button.textContent = old; }; }

  // ---------- Sign-in ----------
  let challenge = null, me = null;
  function showLogin() { $('#login-view').hidden = false; $('#app-view').hidden = true; $('#logout').hidden = true; }
  $('#email-form').addEventListener('submit', async e => {
    e.preventDefault(); const done = busy($('#email-submit'), 'Sending…'); say($('#login-msg'), '');
    try {
      const res = await api('/api/coach/auth/request', { method: 'POST', body: { email: new FormData(e.target).get('email') } });
      challenge = res.challenge; $('#email-form').hidden = true; $('#code-form').hidden = false;
      say($('#code-info'), 'If this email belongs to an active SkyTeam coach, a 6-digit code is on its way. Check spam too.', 'info');
      if (res.devCode) say($('#code-msg'), `Test mode code: ${res.devCode}`, 'ok');
    } catch (err) { say($('#login-msg'), err.message); } finally { done(); }
  });
  $('#code-form').addEventListener('submit', async e => {
    e.preventDefault(); const done = busy($('#code-submit'), 'Checking…');
    try { await api('/api/coach/auth/verify', { method: 'POST', body: { challenge, code: new FormData(e.target).get('code'), remember: e.target.remember.checked } }); await boot(); }
    catch (err) { say($('#code-msg'), err.message); } finally { done(); }
  });
  $('#show-coach-email').addEventListener('click', () => { $('#email-form').hidden = false; $('#show-coach-email').closest('p').hidden = true; });
  $('#code-restart').addEventListener('click', () => { challenge = null; $('#code-form').reset(); $('#code-form').hidden = true; $('#email-form').hidden = false; });
  $('#logout').addEventListener('click', async () => {
    await Promise.all([api('/api/crm/logout', { method: 'POST' }).catch(() => {}), api('/api/members/logout', { method: 'POST' }).catch(() => {})]);
    location.reload();
  });

  // ---------- Tabs ----------
  function showTab(name) {
    $$('[role=tab]').forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    $$('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== name; });
    if (name === 'posts') loadMine(false);
    if (name === 'profile') fillProfile();
  }
  $$('[role=tab]').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));

  // ---------- Uploads ----------
  async function upload(file) {
    const r = await fetch('/api/coach/media', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': file.type }, body: file });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Upload failed. Please try again.');
    return data;
  }

  // ---------- New post ----------
  const draft = { images: [], video: '' };
  const tp = $('#trend-pick');
  for (const tf of SkyFeed.TF) {
    const l = el('label', 'trend-sel'); l.append(el('span', '', tf));
    const s = el('select'); s.name = `tf-${tf}`; s.setAttribute('aria-label', `${tf} trend`);
    for (const [v, t] of [['', '—'], ['bull', 'Bull'], ['bear', 'Bear'], ['neutral', 'Neutral']]) { const o = el('option', '', t); o.value = v; s.append(o); }
    l.append(s); tp.append(l);
  }
  function drawPreview() {
    const box = $('#upload-preview'); box.replaceChildren();
    draft.images.forEach((m, i) => {
      const f = el('figure'); const img = el('img'); img.src = m.url; img.alt = ''; f.append(img);
      const x = el('button', 'link', 'Remove'); x.type = 'button'; x.addEventListener('click', () => { draft.images.splice(i, 1); drawPreview(); }); f.append(x); box.append(f);
    });
    if (draft.video) {
      const f = el('figure'); const v = el('video'); v.src = draft.videoUrl; v.controls = true; v.preload = 'metadata'; f.append(v);
      const x = el('button', 'link', 'Remove'); x.type = 'button'; x.addEventListener('click', () => { draft.video = ''; drawPreview(); }); f.append(x); box.append(f);
    }
  }
  $('#img-file').addEventListener('change', async e => {
    const files = [...e.target.files].slice(0, 6 - draft.images.length); e.target.value = '';
    for (const f of files) {
      say($('#post-msg'), `Uploading ${f.name}…`, 'info');
      try { const r = await upload(f); draft.images.push({ key: r.key, url: r.url }); drawPreview(); say($('#post-msg'), '', 'ok'); }
      catch (err) { say($('#post-msg'), err.message); return; }
    }
  });
  $('#vid-file').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    say($('#post-msg'), `Uploading ${f.name}… large videos can take a minute.`, 'info');
    try { const r = await upload(f); draft.video = r.key; draft.videoUrl = r.url; drawPreview(); say($('#post-msg'), '', 'ok'); }
    catch (err) { say($('#post-msg'), err.message); }
  });
  $('#post-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, done = busy($('#post-submit'), 'Posting…');
    const trend = {}; for (const tf of SkyFeed.TF) { const v = f[`tf-${tf}`].value; if (v) trend[tf] = v; }
    try {
      await api('/api/coach/posts', { method: 'POST', body: { body: f.body.value, symbol: f.symbol.value, side: f.side.value, youtube: f.youtube.value, trend, images: draft.images.map(m => m.key), video: draft.video } });
      f.reset(); draft.images = []; draft.video = ''; drawPreview();
      say($('#post-msg'), 'Posted. Members see it now in Member Hub → Coaches.', 'ok');
    } catch (err) { say($('#post-msg'), err.message); } finally { done(); }
  });

  // ---------- My posts ----------
  let myLast = 0;
  async function loadMine(more) {
    const box = $('#my-feed');
    const qs = more && myLast ? `?before=${myLast}` : '';
    try {
      const { posts } = await api('/api/coach/feed' + qs);
      if (!more) box.replaceChildren();
      if (!posts.length && !more) box.append(el('p', 'empty', 'No posts yet. Write your first one in New post.'));
      posts.forEach(p => box.append(SkyFeed.renderPost(p, { coach: me, mode: 'coach', api, refresh: () => loadMine(false) })));
      if (posts.length) myLast = posts.at(-1).id;
      $('#my-more').hidden = posts.length < 20;
    } catch (err) { box.replaceChildren(el('p', 'dim', err.message)); }
  }
  $('#my-more').addEventListener('click', () => loadMine(true));

  // ---------- Profile ----------
  const prof = { avatar: '', cover: '' };
  function keyOf(url) { return (url || '').split('/api/media/')[1] || ''; }
  function previewProfile() {
    const f = $('#profile-form');
    const view = { name: f.name.value || me.name, headline: f.headline.value, bio: f.bio.value, markets: f.markets.value, accent: f.accent.value,
      avatar: prof.avatar ? `/api/media/${prof.avatar}` : '', cover: prof.cover ? `/api/media/${prof.cover}` : '' };
    $('#profile-preview').replaceChildren(SkyFeed.coachHeader(view));
  }
  function fillProfile() {
    const f = $('#profile-form');
    f.name.value = me.name; f.headline.value = me.headline; f.bio.value = me.bio; f.markets.value = me.markets; f.accent.value = me.accent || '#1f6feb';
    prof.avatar = keyOf(me.avatar); prof.cover = keyOf(me.cover); previewProfile();
  }
  $('#profile-form').addEventListener('input', previewProfile);
  for (const [id, slot] of [['#avatar-file', 'avatar'], ['#cover-file', 'cover']]) {
    $(id).addEventListener('change', async e => {
      const file = e.target.files[0]; e.target.value = ''; if (!file) return;
      say($('#profile-msg'), 'Uploading…', 'info');
      try { prof[slot] = (await upload(file)).key; previewProfile(); say($('#profile-msg'), 'Uploaded. Press Save profile to keep it.', 'info'); }
      catch (err) { say($('#profile-msg'), err.message); }
    });
  }
  $('#clear-images').addEventListener('click', () => { prof.avatar = ''; prof.cover = ''; previewProfile(); });
  $('#profile-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, done = busy($('#profile-submit'), 'Saving…');
    try {
      await api('/api/coach/profile', { method: 'PUT', body: { name: f.name.value, headline: f.headline.value, bio: f.bio.value, markets: f.markets.value, accent: f.accent.value, avatar: prof.avatar, cover: prof.cover } });
      me = await api('/api/coach/me'); fillProfile(); drawWho(); say($('#profile-msg'), 'Saved. Members see your updated page now.', 'ok');
    } catch (err) { say($('#profile-msg'), err.message); } finally { done(); }
  });

  // ---------- Indicator ----------
  $('#hook-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#hook-url').value); say($('#hook-msg'), 'Copied. Paste it into the TradingView alert → Webhook URL.', 'ok'); }
    catch { $('#hook-url').select(); say($('#hook-msg'), 'Select the address and copy it.', 'info'); }
  });
  $('#hook-rotate').addEventListener('click', async () => {
    if (!confirm('Make a new address? The old one stops working, so update your TradingView alerts.')) return;
    try { $('#hook-url').value = (await api('/api/coach/webhook-key', { method: 'POST' })).webhookUrl; say($('#hook-msg'), 'New address made.', 'ok'); }
    catch (err) { say($('#hook-msg'), err.message); }
  });

  function drawWho() {
    const w = $('#composer-who'); w.replaceChildren(SkyFeed.avatar(me, 40), el('b', '', me.name));
    $('#who').textContent = `${me.email} · coach`;
  }
  async function boot() {
    try { me = await api('/api/coach/me'); }
    catch (err) { if ($('#app-view').hidden) { showLogin(); if (!/sign in/i.test(err.message)) say($('#login-msg'), err.message); } return; }
    $('#login-view').hidden = true; $('#app-view').hidden = false; $('#logout').hidden = false;
    $('#hook-url').value = me.webhookUrl; drawWho();
    if (!me.mediaReady) say($('#post-msg'), 'Image and video uploads are not switched on yet. Text posts and YouTube links work.', 'info');
    showTab('post');
  }
  boot();
})();
