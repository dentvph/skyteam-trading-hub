(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  async function api(path, options = {}) {
    const init = { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'content-type': 'application/json' } : {}), ...options.headers } };
    if (init.body && typeof init.body !== 'string') init.body = JSON.stringify(init.body);
    const r = await fetch(path, init);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Something went wrong. Please try again.'); e.status = r.status; throw e; }
    return data;
  }
  function busy(button, label) {
    const old = button.textContent; button.disabled = true; button.textContent = label;
    return () => { button.disabled = false; button.textContent = old; };
  }
  const say = (el, text, kind = 'error') => { el.className = `msg ${kind}`; el.textContent = text; };
  const today = () => new Date().toLocaleDateString('en-CA');

  // ---------- Signed out ----------
  let challenge = null;
  function showLoginPanel(view) {
    $$('.switch button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    $('#signin-panel').hidden = view !== 'signin';
    $('#request-panel').hidden = view !== 'request';
  }
  $$('.switch button').forEach(b => b.addEventListener('click', () => {
    showLoginPanel(b.dataset.view);
    history.replaceState(null, '', b.dataset.view === 'request' ? '?view=request' : location.pathname);
  }));

  $('#identifier-form').addEventListener('submit', async e => {
    e.preventDefault();
    const done = busy($('#identifier-submit'), 'Sending…');
    say($('#signin-msg'), '');
    try {
      const identifier = new FormData(e.target).get('identifier');
      const res = await api('/api/members/auth/request', { method: 'POST', body: { identifier } });
      challenge = res.challenge;
      $('#identifier-form').hidden = true; $('#code-form').hidden = false;
      say($('#code-info'), 'A 6-digit code is on its way to your approved email. It can take a minute: check Spam and Promotions too.', 'info');
      if (res.devCode) say($('#code-msg'), `Test mode code: ${res.devCode}`, 'ok');
      $('#code-form [name=code]').focus();
    } catch (err) { say($('#signin-msg'), err.message); }
    finally { done(); }
  });
  $('#code-form').addEventListener('submit', async e => {
    e.preventDefault();
    const done = busy($('#code-submit'), 'Checking…');
    try {
      await api('/api/members/auth/verify', { method: 'POST', body: { challenge, code: new FormData(e.target).get('code'), remember: e.target.remember.checked } });
      await boot();
    } catch (err) { say($('#code-msg'), err.message); }
    finally { done(); }
  });
  $('#code-restart').addEventListener('click', () => {
    challenge = null; $('#code-form').reset(); say($('#code-msg'), '');
    $('#code-form').hidden = true; $('#identifier-form').hidden = false;
  });

  $('#request-form').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, data = new FormData(form);
    const done = busy($('#request-submit'), 'Sending…');
    try {
      const res = await api('/api/members/access-request', { method: 'POST', body: {
        name: data.get('name'), email: data.get('email'), uid: data.get('uid'), website: data.get('website'), consent: data.get('consent') === 'on' } });
      say($('#request-msg'), res.message || 'Request received.', 'ok');
      form.reset();
    } catch (err) { say($('#request-msg'), err.message); }
    finally { done(); }
  });

  // ---------- Signed in ----------
  function showTab(name) {
    $$('[role=tab]').forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    $$('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== name; });
    if (name === 'journal') loadJournal();
    if (name === 'beta') checkTerminal();
    if (name === 'live') loadLive();
    if (name === 'loloben') window.LoloBen?.open(); else window.LoloBen?.quiet();
    if (name === 'plans') loadPlans();
    if (name === 'coaches') refreshApp().catch(() => {});
    if (name === 'coaches') loadCoaches();
    if (name === 'calendar') loadCalendar();
    if (name === 'accm') loadLinks();
    if (name === 'chat') openChat(); else closeChat();
  }
  $$('[role=tab]').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));

  // ---------- Chat rooms (WebSocket per open room; reconnects on its own) ----------
  const chat = { rooms: [], room: null, ws: null, me: null, retry: 0, timer: null, oldest: null, more: true };
  const chatLog = () => $('#chat-log');
  function chatTime(iso) {
    const d = new Date(iso), today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString([], today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function chatBubble(m) {
    const mine = chat.me && m.memberId === chat.me.id;
    const row = el('div', `chat-msg${mine ? ' mine' : ''}${m.deleted ? ' gone' : ''}`); row.dataset.id = m.id;
    const meta = el('div', 'chat-meta');
    meta.append(el('strong', '', mine ? 'You' : m.name));
    if (m.role === 'coach') meta.append(el('span', 'chat-badge', 'Coach'));
    if (m.role === 'team') meta.append(el('span', 'chat-badge team', 'SkyTeam'));
    meta.append(el('time', '', chatTime(m.at)));
    const body = el('div', 'chat-body', m.deleted ? 'Message deleted' : m.body);
    row.append(meta, body);
    if (!m.deleted && (mine || chat.me?.canModerate)) {
      const del = el('button', 'chat-del', 'Delete'); del.type = 'button';
      del.addEventListener('click', () => { if (confirm('Delete this message for everyone?')) chatSend({ type: 'delete', id: m.id }); });
      meta.append(del);
    }
    return row;
  }
  function chatScrolledDown() { const l = chatLog(); return l.scrollHeight - l.scrollTop - l.clientHeight < 80; }
  function chatSend(obj) { if (chat.ws?.readyState === 1) chat.ws.send(JSON.stringify(obj)); }
  function chatStatus(text) { $('#chat-online').textContent = text; }
  function renderRooms() {
    $('#chat-rooms').replaceChildren(...chat.rooms.map(r => {
      const b = el('button', `chat-room${chat.room?.id === r.id ? ' on' : ''}`); b.type = 'button';
      b.append(el('span', 'chat-room-icon', r.icon), el('span', '', r.name));
      b.addEventListener('click', () => { if (chat.room?.id !== r.id) joinRoom(r); });
      return b;
    }));
  }
  async function openChat() {
    if (!chat.rooms.length) {
      try { chat.rooms = (await api('/api/chat/rooms')).rooms; }
      catch { $('#chat-rooms').innerHTML = '<p class="dim">Couldn\'t load the chat rooms. Refresh the page to try again.</p>'; return; }
    }
    joinRoom(chat.room || chat.rooms[0]);
  }
  function closeChat() {
    clearTimeout(chat.timer);
    if (chat.ws) { chat.ws.onclose = null; chat.ws.close(1000); chat.ws = null; }
  }
  function joinRoom(r) {
    closeChat();
    chat.room = r; chat.oldest = null; chat.more = true; chat.retry = 0; renderRooms();
    $('#chat-title').textContent = `${r.icon} ${r.name}`; $('#chat-about').textContent = r.about;
    chatLog().replaceChildren(el('p', 'dim chat-empty', 'Connecting…'));
    const input = $('#chat-input'), send = $('#chat-send');
    input.disabled = send.disabled = !r.canPost;
    input.placeholder = r.canPost ? 'Write a message…' : 'Read only';
    connectRoom();
  }
  function connectRoom() {
    const r = chat.room; if (!r) return;
    chatStatus('Connecting…');
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/chat/ws?room=${encodeURIComponent(r.id)}`);
    chat.ws = ws;
    ws.onmessage = ev => {
      let d; try { d = JSON.parse(ev.data); } catch { return; }
      const log = chatLog();
      if (d.type === 'hello') {
        chat.me = d.me; chat.retry = 0;
        log.replaceChildren(...(d.messages.length ? d.messages.map(chatBubble) : [el('p', 'dim chat-empty', chat.room.canPost ? 'No messages yet. Say hi! 👋' : 'No announcements yet.')]));
        chat.oldest = d.messages[0]?.id || null; chat.more = d.messages.length >= 60;
        log.scrollTop = log.scrollHeight;
      } else if (d.type === 'message') {
        const down = chatScrolledDown() || (chat.me && d.message.memberId === chat.me.id);
        log.querySelector('.chat-empty')?.remove();
        log.append(chatBubble(d.message));
        if (down) log.scrollTop = log.scrollHeight;
      } else if (d.type === 'older') {
        const h = log.scrollHeight;
        log.prepend(...d.messages.map(chatBubble));
        chat.oldest = d.messages[0]?.id || chat.oldest; chat.more = d.messages.length >= 60;
        log.scrollTop = log.scrollHeight - h;
      } else if (d.type === 'deleted') {
        const old = log.querySelector(`.chat-msg[data-id="${d.id}"]`);
        if (old) { const meta = old.querySelector('.chat-meta'); old.classList.add('gone'); old.querySelector('.chat-body').textContent = 'Message deleted'; meta.querySelector('.chat-del')?.remove(); }
      } else if (d.type === 'presence') {
        chatStatus(`● ${d.online} online`);
      } else if (d.type === 'error') {
        $('#chat-foot').textContent = d.error; $('#chat-foot').classList.add('chat-warn');
        setTimeout(() => { $('#chat-foot').classList.remove('chat-warn'); $('#chat-foot').textContent = 'Be kind. Trade ideas here are education, not financial advice. Don\'t share personal details, account numbers or sign-in codes.'; }, 6000);
      }
    };
    ws.onclose = ev => {
      if (chat.ws !== ws) return;
      chat.ws = null;
      if (ev.code === 1008 || ev.code === 4401) { chatStatus('Signed out'); return; }
      const wait = Math.min(15000, 1000 * 2 ** chat.retry++);
      chatStatus('Reconnecting…');
      chat.timer = setTimeout(connectRoom, wait);
    };
  }
  $('#chat-log').addEventListener('scroll', () => {
    if (chatLog().scrollTop < 40 && chat.more && chat.oldest) { chat.more = false; chatSend({ type: 'older', before: chat.oldest }); }
  });
  $('#chat-form').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('#chat-input'), body = input.value.trim();
    if (!body || chat.ws?.readyState !== 1) return;
    chatSend({ type: 'send', body }); input.value = ''; input.style.height = '';
  });
  $('#chat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chat-form').requestSubmit(); }
  });
  $('#chat-input').addEventListener('input', e => { const t = e.target; t.style.height = ''; t.style.height = Math.min(140, t.scrollHeight) + 'px'; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && chat.room && !chat.ws && !$('[data-panel=chat]').hidden) { clearTimeout(chat.timer); connectRoom(); } });

  // ---------- ACCM dashboard links (members only, from /api/members/links) ----------
  async function loadLinks() {
    const grid = $('#links-grid');
    try {
      const { links } = await api('/api/members/links');
      if (!links.length) { grid.innerHTML = '<p class="dim">No links yet. The team adds them in the CRM.</p>'; return; }
      grid.replaceChildren(...links.map(l => {
        const a = document.createElement('a');
        a.className = 'link-card'; a.href = l.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        const host = new URL(l.url).hostname.replace(/^www\./, '');
        a.append(el('strong', '', l.title), el('span', 'link-host', host + ' ↗'));
        if (l.note) a.append(el('span', 'link-note', l.note));
        return a;
      }));
    } catch { grid.innerHTML = '<p class="dim">Couldn\'t load the links. Refresh the page to try again.</p>'; }
  }

  // ---------- Economic calendar (TradingView widget, loaded only when the tab is opened) ----------
  const econ = { imp: '1', cty: 'us,eu,gb,jp,ca,au,cn,ch,nz', key: '' };
  function loadCalendar() {
    const key = `${econ.imp}|${econ.cty}`; if (econ.key === key) return; econ.key = key;
    try { $('#cal-zone').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' '); } catch {}
    const box = $('#cal-widget'); box.replaceChildren(el('div', 'tradingview-widget-container__widget'));
    const s = document.createElement('script');
    s.src = 'https://s3.tradingview.com/external-embedding/embed-widget-events.js'; s.async = true;
    s.textContent = JSON.stringify({ colorTheme: 'light', isTransparent: true, width: '100%', height: Math.max(560, Math.min(900, innerHeight - 160)), locale: 'en', importanceFilter: econ.imp, countryFilter: econ.cty });
    box.append(s);
  }
  $$('[data-imp]').forEach(b => b.addEventListener('click', () => { $$('[data-imp]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); econ.imp = b.dataset.imp; loadCalendar(); }));
  $$('[data-cty]').forEach(b => b.addEventListener('click', () => { $$('[data-cty]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); econ.cty = b.dataset.cty; loadCalendar(); }));

  // ---------- Live trading room (link comes from the server, members only) ----------
  // ---------- Session plans ----------
  const TITLES = { daily: 'Daily confirmation and target', asia: 'Asia plan', london: 'London plan', ny: 'New York plan', note: 'Note', trigger: 'Trigger' };
  const ORDER = ['daily', 'asia', 'london', 'ny', 'note'];
  const toronto = iso => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fmt = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  const levelMap = plan => SkyFeed.levelMap(plan, ($('#plans-body').clientWidth || 640) - 34, TITLES[plan.kind] || 'Plan');

  function planCard(plan) {
    const card = el('article', `plan-card plan-${plan.kind}`);
    const head = el('div', 'plan-head');
    head.append(el('b', '', `${plan.symbol ? plan.symbol + ' · ' : ''}${TITLES[plan.kind] || plan.kind}`));
    if (plan.grade) head.append(el('span', 'plan-grade', plan.grade));
    if (plan.side) head.append(el('span', `plan-side ${plan.side}`, plan.side === 'buy' ? 'BUY' : 'SELL'));
    head.append(el('small', 'dim', toronto(plan.createdAt)));
    card.append(head);
    const map = levelMap(plan); if (map) card.append(map);
    const pre = el('pre', 'plan-text', plan.text); card.append(pre);
    const copy = el('button', 'btn ghost plan-copy', 'Copy plan'); copy.type = 'button';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(plan.text); copy.textContent = 'Copied ✓'; } catch { copy.textContent = 'Select the text to copy'; }
      setTimeout(() => { copy.textContent = 'Copy plan'; }, 2000);
    });
    card.append(copy);
    return card;
  }

  // XAUUSD and NAS100 first; other symbols after, alphabetically.
  const MAIN = ['XAUUSD', 'NAS100'];
  const symRank = s => { const i = MAIN.findIndex(m => s.startsWith(m)); return i < 0 ? 9 : i; };
  let plansData = null, plansSymbol = 'ALL';
  function renderPlans() {
    const body = $('#plans-body'), { plans, triggers } = plansData;
    body.replaceChildren();
    if (!plans.length && !triggers.length) { body.append(el('p', 'dim', 'No plans yet. The next one appears 1 hour before the next session.')); return; }
    const symbols = [...new Set([...plans, ...triggers].map(p => p.symbol).filter(Boolean))].sort((a, b) => symRank(a) - symRank(b) || a.localeCompare(b));
    if (symbols.length > 1) {
      const bar = el('div', 'plan-filter'); bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Show plans for');
      for (const s of ['ALL', ...symbols]) {
        const b = el('button', '', s === 'ALL' ? 'All' : s); b.type = 'button'; b.setAttribute('aria-pressed', String(plansSymbol === s));
        b.addEventListener('click', () => { plansSymbol = s; renderPlans(); }); bar.append(b);
      }
      body.append(bar);
    }
    const show = p => plansSymbol === 'ALL' || p.symbol === plansSymbol || !p.symbol;
    const trig = triggers.filter(show);
    if (trig.length) {
      const box = el('div', 'plan-triggers'); box.append(el('h3', '', 'Triggered in the last 24 hours'));
      trig.forEach(t => box.append(planCard(t))); body.append(box);
    }
    plans.filter(show).sort((a, b) => symRank(a.symbol) - symRank(b.symbol) || a.symbol.localeCompare(b.symbol) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).forEach(p => body.append(planCard(p)));
  }
  async function loadPlans() {
    try { plansData = await api('/api/members/plans'); renderPlans(); }
    catch { $('#plans-body').replaceChildren(el('p', 'dim', "Couldn't load the plans. Refresh the page to try again.")); }
  }

  // ---------- Coaches ----------
  let coachList = null, coachSort = 'latest', coachLast = 0, memberId = 0;
  const coachById = id => (coachList || []).find(c => c.id === id);
  function remembered() { try { return localStorage.getItem('sky-coach') || ''; } catch { return ''; } }
  function remember(v) { try { localStorage.setItem('sky-coach', v); } catch { /* fine */ } }
  async function loadCoaches() {
    const pick = $('#coach-pick');
    if (!coachList) {
      try { coachList = (await api('/api/members/coaches')).coaches; }
      catch { $('#coach-feed').replaceChildren(el('p', 'dim', "Couldn't load the coaches. Refresh the page to try again.")); return; }
      coachList.forEach(c => { const o = el('option', '', c.name); o.value = c.id; pick.append(o); });
      const saved = remembered(); if (saved && coachById(Number(saved))) pick.value = saved;
    }
    loadFeed(false);
  }
  async function loadFeed(more) {
    const feedBox = $('#coach-feed'), head = $('#coach-head'), id = Number($('#coach-pick').value) || 0;
    if (!coachList.length) { head.replaceChildren(); feedBox.replaceChildren(el('p', 'empty', 'No coaches yet. They will appear here once SkyTeam adds them.')); return; }
    head.replaceChildren(); if (id && coachById(id)) head.append(SkyFeed.coachHeader(coachById(id)));
    const qs = new URLSearchParams({ sort: coachSort }); if (id) qs.set('coach', id);
    const sym = ($('#coach-symbol').value || '').trim().toUpperCase().replace(/[^A-Z0-9._!:-]/g, ''); if (sym) qs.set('symbol', sym); if (more && coachLast) qs.set('before', coachLast);
    try {
      const data = await api('/api/members/feed?' + qs); memberId = data.memberId;
      if (!more) feedBox.replaceChildren();
      if (!data.posts.length && !more) feedBox.append(el('p', 'empty', sym ? `No ${sym} posts yet. Clear the Symbol box to see everything.` : coachSort === 'trending' ? 'No posts with likes or questions this week yet.' : 'No posts yet.'));
      for (const p of data.posts) { const c = coachById(p.coachId); if (c) feedBox.append(SkyFeed.renderPost(p, { coach: c, mode: 'member', memberId, api, refresh: () => loadFeed(false) })); }
      coachLast = data.posts.length ? data.posts.at(-1).id : coachLast;
      $('#coach-more').hidden = coachSort === 'trending' || data.posts.length < 20;
    } catch { feedBox.replaceChildren(el('p', 'dim', "Couldn't load the posts. Refresh the page to try again.")); }
  }
  $('#coach-pick').addEventListener('change', e => { remember(e.target.value); coachLast = 0; loadFeed(false); });
  $$('[data-sort]').forEach(b => b.addEventListener('click', () => {
    coachSort = b.dataset.sort; $$('[data-sort]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); coachLast = 0; loadFeed(false);
  }));
  $('#coach-more').addEventListener('click', () => loadFeed(true));

  // ---------- App & coach-post alerts ----------
  async function refreshApp() {
    if (!window.SkyApp) return;
    const sw = $('#alert-switch'), note = $('#alert-note'), state = await SkyApp.alertState();
    sw.setAttribute('aria-checked', String(state === 'on')); sw.disabled = state === 'unsupported' || state === 'needs-install' || state === 'blocked';
    note.textContent = {
      on: 'On for this device. You get a notification when a coach posts. Tap to turn off.',
      off: 'Off. Turn on to get a notification the moment a coach posts.',
      blocked: 'Notifications are blocked for this site. Allow them in your browser or phone settings, then reload.',
      'needs-install': 'On iPhone, alerts work from the SkyTeam app: tap Share, then "Add to Home Screen", open SkyTeam from your home screen, and turn alerts on there.',
      unsupported: "This browser can't show alerts. Use Chrome, Edge, Firefox or Safari (iPhone: add SkyTeam to your home screen first).",
    }[state];
    const row = $('#install-row'), installNote = $('#install-note');
    if (SkyApp.installed()) { row.hidden = true; }
    else if (SkyApp.canInstall()) { row.hidden = false; $('#install-btn').hidden = false; installNote.textContent = 'Install the Member Hub on this device: opens from your home screen, full screen.'; }
    else if (SkyApp.isIOS()) { row.hidden = false; $('#install-btn').hidden = true; installNote.textContent = 'iPhone/iPad: tap the Share button in Safari, then "Add to Home Screen".'; }
    else row.hidden = true;
  }
  $('#alert-switch').addEventListener('click', async () => {
    const sw = $('#alert-switch'), on = sw.getAttribute('aria-checked') === 'true'; sw.disabled = true; say($('#app-msg'), '');
    try { if (on) await SkyApp.alertsOff(); else { await SkyApp.alertsOn(); say($('#app-msg'), 'Alerts are on for this device. ✓', 'ok'); } }
    catch (err) { say($('#app-msg'), err.message); }
    refreshApp();
  });
  $('#install-btn').addEventListener('click', async () => { await SkyApp.install(); refreshApp(); });
  document.addEventListener('skyapp:change', refreshApp);
  $$('[data-preview]').forEach(b => b.addEventListener('click', () => SkyApp.play(SkyApp.sounds[b.dataset.preview])));
  // A coach posted while the hub is open: the sound plays (app.install.js); refresh the feed if it's on screen.
  document.addEventListener('skyapp:alert', () => { if (!$('[data-panel="coaches"]').hidden) { coachLast = 0; loadFeed(false); } });
  let symTimer = 0;
  $('#coach-symbol').addEventListener('input', () => { clearTimeout(symTimer); symTimer = setTimeout(() => { coachLast = 0; loadFeed(false); }, 300); });

  async function loadLive() {
    const body = $('#live-body'), quick = $('#live-quick');
    try {
      const { zoomUrl, note } = await api('/api/members/live');
      if (note) $('#live-note').textContent = note;
      if (!zoomUrl) { body.innerHTML = '<p class="dim">The live room link will appear here when the team posts it.</p>'; quick.hidden = true; return; }
      body.replaceChildren();
      const a = document.createElement('a');
      a.className = 'btn live-join'; a.href = zoomUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Join the live room on Zoom ↗';
      body.append(a);
      quick.href = zoomUrl; quick.target = '_blank'; quick.rel = 'noopener noreferrer'; quick.hidden = false;
    } catch { body.innerHTML = '<p class="dim">Couldn\'t load the live room link. Refresh the page to try again.</p>'; }
  }

  // ---------- Premium Beta ----------
  const OFFLINE_TEXT = 'Offline right now. The Smart Terminal runs on Dennis\'s PC during the beta; when that PC, MT5 or the terminal is off or restarting, it can\'t be reached. Try again later (it is usually on during the trading week).';
  let termOnline = null;
  async function checkTerminal() {
    const box = $('#term-status');
    box.className = 'term-status'; $('#term-status-text').textContent = 'Checking the terminal…';
    try {
      const s = await api('/api/members/terminal/status');
      termOnline = !!s.online;
      box.className = `term-status ${termOnline ? 'on' : 'off'}`;
      $('#term-status-text').textContent = !s.configured ? 'The Smart Terminal is being switched on.'
        : termOnline ? 'Online: the terminal is reachable now.' : OFFLINE_TEXT;
    } catch { termOnline = null; box.className = 'term-status'; $('#term-status-text').textContent = 'Couldn\'t check the terminal status.'; }
    return termOnline;
  }
  $('#term-status').addEventListener('click', checkTerminal);
  $('#open-terminal').addEventListener('click', async () => {
    if ((await checkTerminal()) === false) { say($('#beta-msg'), OFFLINE_TEXT); return; }
    const win = window.open('about:blank', '_blank');            // open first, so pop-up blockers allow it
    const done = busy($('#open-terminal'), 'Opening…');
    try {
      const { url } = await api('/api/members/terminal', { method: 'POST', body: {} });
      if (win) { win.opener = null; win.location.href = url; } else location.href = url;
      say($('#beta-msg'), 'Opened in a new tab. If it says the terminal is offline, it is outside trading hours: try again later.', 'ok');
    } catch (err) { if (win) win.close(); say($('#beta-msg'), err.message); }
    finally { done(); }
  });
  $$('[data-goto]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); showTab(a.dataset.goto); }));

  $('#logout').addEventListener('click', async () => {
    await api('/api/members/logout', { method: 'POST' }).catch(() => {});
    location.href = '/members';
  });

  function resetForm(form) {
    form.reset(); delete form.dataset.editId;
    form.querySelector('[name=entryDate]').value = today();
    if (form.elements.currency) form.elements.currency.value = cal.cur;
    form.querySelector('button:not([type=button])').textContent = 'Save to my journal';
  }
  for (const [id, kind] of [['#pretrade-form', 'pretrade'], ['#review-form', 'review']]) {
    const form = $(id);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const msg = form.querySelector('.msg');
      const values = Object.fromEntries(new FormData(form));
      const body = { kind, entryDate: values.entryDate, instrument: values.instrument, session: values.session };
      for (const [k, v] of Object.entries(values)) if (!k.startsWith('check-') && !(k in body)) body[k] = v;
      if (kind === 'pretrade') body.checks = Object.fromEntries(['context', 'calendar', 'news', 'confirm', 'invalidation', 'terms'].map(c => [c, form.querySelector(`[name=check-${c}]`).checked]));
      const done = busy(form.querySelector('button:not([type=button])'), 'Saving…');
      try {
        const editId = form.dataset.editId;
        await api(editId ? `/api/members/journal/${editId}` : '/api/members/journal', { method: editId ? 'PUT' : 'POST', body });
        done(); resetForm(form); say(msg, 'Saved to your journal.', 'ok');
        setTimeout(() => say(msg, ''), 4000);
      } catch (err) { done(); say(msg, err.message); }
    });
  }

  const LABELS = {
    setup: 'Setup idea / reason', invalidation: 'Invalidation / planned exit', position: 'Position size', lossEstimate: 'Planned loss estimate', pause: 'When I pause or stand aside',
    plan: 'My plan', actual: 'What I actually did', rule: 'Rule followed or changed', feeling: 'What I felt', lesson: 'Lesson / change for next time',
    net: 'Net result after fees', trades: 'Trades closed', currency: 'Currency',
  };

  // ---------- Daily P&L calendar ----------
  const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'PHP', 'JPY', 'CHF', 'NZD', 'SGD'];
  const store = { get: (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  const cal = { cur: store.get('sky.currency', 'USD'), month: null, day: null };
  for (const sel of [$('#cal-currency'), $('#review-currency')]) {
    for (const c of CURRENCIES) { const o = document.createElement('option'); o.value = o.textContent = c; sel.append(o); }
    sel.value = CURRENCIES.includes(cal.cur) ? cal.cur : 'USD';
  }
  // Practice trades from the Smart Terminal have their own calendar; they never mix with real results.
  { const o = document.createElement('option'); o.value = 'PRACTICE'; o.textContent = '🎓 Practice (terminal)'; $('#cal-currency').append(o); $('#cal-currency').value = cal.cur; }
  $('#cal-currency').addEventListener('change', e => { cal.cur = e.target.value; store.set('sky.currency', cal.cur); if (CURRENCIES.includes(cal.cur)) $('#review-currency').value = cal.cur; renderCalendar(); });
  $('#review-currency').addEventListener('change', e => store.set('sky.currency', e.target.value));
  const ym = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const money = (n, cur) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (cur ? ` ${cur === 'PRACTICE' ? 'practice' : cur}` : '');
  function moveMonth(step) { cal.month = new Date(cal.month.getFullYear(), cal.month.getMonth() + step, 1); cal.day = null; renderCalendar(); renderList(); }
  $('#cal-prev').addEventListener('click', () => moveMonth(-1));
  $('#cal-next').addEventListener('click', () => moveMonth(1));
  $('#cal-all').addEventListener('click', () => { cal.day = null; renderCalendar(); renderList(); });

  function dayTotals() {
    const t = {};
    for (const e of entries) {
      if (e.kind !== 'review' || typeof e.data.net !== 'number' || (e.data.currency || 'USD') !== cal.cur) continue;
      const d = (t[e.entry_date] ||= { net: 0, trades: 0, reviews: 0 });
      d.net += e.data.net; d.trades += Number(e.data.trades || 0); d.reviews++;
    }
    return t;
  }
  function renderCalendar() {
    if (!cal.month) { const n = new Date(); cal.month = new Date(n.getFullYear(), n.getMonth(), 1); }
    const m = cal.month, key = ym(m), totals = dayTotals();
    $('#cal-title').textContent = m.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
    const grid = $('#cal-grid'); grid.replaceChildren();
    for (const w of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) { const h = document.createElement('div'); h.className = 'cal-wd'; h.textContent = w; grid.append(h); }
    for (let i = 0; i < m.getDay(); i++) grid.append(Object.assign(document.createElement('div'), { className: 'cal-blank' }));
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    let net = 0, win = 0, loss = 0; const todayKey = today();
    for (let d = 1; d <= days; d++) {
      const date = `${key}-${String(d).padStart(2, '0')}`, t = totals[date];
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cal-day';
      const hasNotes = entries.some(e => e.entry_date === date);
      if (t) { net += t.net; if (t.net > 0) win++; else if (t.net < 0) loss++; b.classList.add(t.net > 0 ? 'pos' : t.net < 0 ? 'neg' : 'flat'); }
      if (date === todayKey) b.classList.add('today');
      if (cal.day === date) b.classList.add('sel');
      b.setAttribute('aria-label', `${date}: ${t ? money(t.net, cal.cur) : 'no recorded result'}`);
      b.innerHTML = `<span class="d">${d}</span><b>${t ? money(t.net) : '—'}</b><small>${t ? (t.trades ? `${t.trades} trade${t.trades === 1 ? '' : 's'}` : `${t.reviews} review${t.reviews === 1 ? '' : 's'}`) : hasNotes ? 'Notes only' : 'No trades'}</small>`;
      b.addEventListener('click', () => { cal.day = cal.day === date ? null : date; renderCalendar(); renderList(); $('#journal-heading').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      grid.append(b);
    }
    $('#cal-net').textContent = money(Math.round(net * 100) / 100, cal.cur);
    $('#cal-net').className = net > 0 ? 'g' : net < 0 ? 'r' : '';
    $('#cal-win').textContent = win; $('#cal-loss').textContent = loss;
    $('#cal-rate').textContent = win + loss ? `${Math.round(win / (win + loss) * 100)}%` : '—';
  }

  let entries = [];
  async function loadJournal() {
    const list = $('#entries');
    list.innerHTML = '<p class="dim">Loading…</p>';
    try {
      entries = (await api('/api/members/journal')).entries;
      renderCalendar();
      renderList();
    } catch (err) { list.innerHTML = ''; const p = document.createElement('p'); p.className = 'msg error'; p.textContent = err.message; list.append(p); }
  }
  function renderList() {
    const list = $('#entries');
    const shown = cal.day ? entries.filter(e => e.entry_date === cal.day) : entries;
    $('#journal-heading').textContent = cal.day ? `Entries for ${new Date(cal.day + 'T12:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}` : 'My journal';
    $('#cal-all').hidden = !cal.day;
    $('#journal-count').textContent = `${shown.length} entr${shown.length === 1 ? 'y' : 'ies'}`;
    {
      list.replaceChildren();
      if (!shown.length) { list.innerHTML = `<p class="empty">${cal.day ? 'No entries on this day.' : 'No entries yet. Start with the pre-trade checklist.'}</p>`; return; }
      for (const e of shown) {
        const card = document.createElement('article'); card.className = 'entry';
        const head = document.createElement('header');
        const title = document.createElement('div');
        const practice = e.data && e.data.source === 'practice';
        const pill = document.createElement('span'); pill.className = practice ? 'pill practice' : 'pill'; pill.textContent = practice ? '🎓 Practice trade' : e.kind === 'pretrade' ? 'Checklist' : 'Review';
        const h = document.createElement('h3'); h.textContent = `${e.entry_date}${e.instrument ? ' · ' + e.instrument : ''}${e.session ? ' · ' + e.session : ''}`;
        title.append(pill, h);
        const actions = document.createElement('div');
        const edit = document.createElement('button'); edit.className = 'btn small ghost'; edit.textContent = 'Edit';
        edit.addEventListener('click', () => editEntry(e));
        const del = document.createElement('button'); del.className = 'btn small danger'; del.textContent = 'Delete';
        del.addEventListener('click', async () => {
          if (!confirm('Delete this journal entry? This cannot be undone.')) return;
          await api(`/api/members/journal/${e.id}`, { method: 'DELETE' }).catch(err => alert(err.message));
          loadJournal();
        });
        if (practice) actions.append(del); else actions.append(edit, ' ', del);
        head.append(title, actions);
        const dl = document.createElement('dl');
        if (e.kind === 'pretrade') {
          const c = e.data.checks || {};
          const done = ['context', 'calendar', 'invalidation', 'terms'].filter(k => c[k]).length;
          const dt = document.createElement('dt'); dt.textContent = 'Checklist';
          const dd = document.createElement('dd'); dd.textContent = `${done} of 4 checks ticked`;
          dl.append(dt, dd);
        }
        for (const [k, v] of Object.entries(e.data)) {
          if (k === 'checks' || k === 'currency' || k === 'source' || v === '' || v == null) continue;
          const dt = document.createElement('dt'); dt.textContent = LABELS[k] || k;
          const dd = document.createElement('dd'); dd.textContent = k === 'net' ? money(v, e.data.currency || 'USD') : v;
          if (k === 'net') dd.className = v > 0 ? 'g' : v < 0 ? 'r' : '';
          dl.append(dt, dd);
        }
        card.append(head, dl);
        list.append(card);
      }
    }
  }
  function editEntry(e) {
    const form = e.kind === 'pretrade' ? $('#pretrade-form') : $('#review-form');
    resetForm(form);
    form.dataset.editId = e.id;
    form.entryDate.value = e.entry_date; form.instrument.value = e.instrument; form.session.value = e.session;
    for (const [k, v] of Object.entries(e.data)) if (form.elements[k] && k !== 'checks') form.elements[k].value = v;
    if (e.data.checks) for (const [k, v] of Object.entries(e.data.checks)) { const box = form.querySelector(`[name=check-${k}]`); if (box) box.checked = v; }
    form.querySelector('button:not([type=button])').textContent = 'Update entry';
    showTab(e.kind === 'pretrade' ? 'checklist' : 'review');
    form.scrollIntoView({ behavior: 'smooth' });
  }

  setTimeout(() => refreshApp().catch(() => {}), 0);
  async function boot() {
    try {
      const { member } = await api('/api/members/me');
      $('#hello').textContent = `Welcome back, ${member.name.split(' ')[0]}.`;
      $('#beta-tab').hidden = !member.beta;
      $('#loloben-tab').hidden = !member.loloBen;
      $('#coach-link').hidden = $('#coach-side').hidden = !member.isCoach;
      // Came from Coach Studio's sign-in button: go straight back once signed in.
      if (member.isCoach && new URLSearchParams(location.search).get('next') === 'coach') { location.replace('/coach'); return; }
      if (member.beta && !member.terminalReady) say($('#beta-msg'), 'The Smart Terminal is being switched on. The button will work as soon as it is live.', 'info');
      $('#login-view').hidden = true; $('#hub-view').hidden = false; $('#logout').hidden = false;
      resetForm($('#pretrade-form')); resetForm($('#review-form'));
      const want = new URLSearchParams(location.search).get('tab');
      showTab(want && $(`[role=tab][data-tab="${want.replace(/[^a-z]/g, '')}"]`) ? want.replace(/[^a-z]/g, '') : 'lessons'); loadLive();
    } catch (err) {
      $('#hub-view').hidden = true; $('#logout').hidden = true; $('#login-view').hidden = false;
      showLoginPanel(new URLSearchParams(location.search).get('view') === 'request' ? 'request' : 'signin');
      if (err.status === 403) say($('#signin-msg'), err.message);
    }
  }
  boot();
})();
