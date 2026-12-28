// Lolo Ben's Masterclass (VIP members). The classes come from the server only for a VIP; this file holds no lesson text.
(() => {
  const box = () => document.getElementById('loloben');
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const btn = (text, fn, cls = 'btn ghost') => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const KEY = 'sky-lolo-ben';
  const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const save = (n, v) => { try { const s = saved(); s[n] = { ...s[n], ...v }; localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private window */ } };
  const get = async path => {
    const r = await fetch(path, { credentials: 'same-origin' }), d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
    return d;
  };
  let list = null, c = null, at = 0, answers = {}, voice = false;
  const quiet = () => { voice = false; window.speechSynthesis?.cancel(); };

  async function open() {
    if (c) return;
    try { list = await get('/api/members/lolo-ben'); home(); } catch (e) { box().replaceChildren(el('p', 'msg error', e.message)); }
  }

  function home() {
    quiet(); c = null;
    const p = saved(), done = list.classes.filter(x => p[x.n]?.done).length, head = el('div', 'card ben-head'), total = list.classes.reduce((a, x) => a + x.minutes, 0);
    head.append(el('p', 'eyebrow', '👑 VIP members only'), el('h2', '', "Lolo Ben's Masterclass"),
      el('p', 'muted', `${list.classes.length} classes from zero, one small step at a time. He explains, draws, asks you, and tells you the truth. About ${Math.max(1, Math.round(total / 60))} hours in all.`));
    if (list.vip) {
      head.append(el('p', 'dim', `${done} of ${list.classes.length} classes finished on this device.`));
      const next = list.classes.find(x => !p[x.n]?.done) || list.classes[0];
      head.append(btn(p[next.n]?.at ? `Continue class ${next.n}` : done ? `Start class ${next.n}` : 'Start the first class', () => start(next.n), 'btn'));
    } else {
      const m = el('p', 'msg info', 'Your account is not VIP yet. Ask the SkyTeam team about VIP: '), a = el('a', '', 'support@skyteamtradinghub.com');
      a.href = 'mailto:support@skyteamtradinghub.com?subject=VIP%20membership'; m.append(a); head.append(m);
    }
    const ol = el('ol', 'ben-list');
    for (const x of list.classes) {
      const li = el('li'), b = btn('', () => start(x.n), 'ben-row'), s = p[x.n];
      b.append(el('b', '', String(x.n)), el('span', '', x.title), el('small', '', !list.vip ? '🔒 VIP' : s?.done ? '✓ Finished' : s?.at ? 'Continue' : `${x.minutes} min`));
      b.disabled = !list.vip; li.append(b); ol.append(li);
    }
    box().replaceChildren(head, ol, el('p', 'dim', 'For learning and practice only. Not financial advice, and no promise of profit.'));
  }

  async function start(n) {
    box().replaceChildren(el('p', 'dim', 'Opening the class…'));
    try {
      c = await get(`/api/members/lolo-ben/${n}`); answers = {};
      const s = saved()[n]; at = s && !s.done && s.at < c.steps.length ? s.at : 0; draw();
      box().scrollIntoView({ block: 'start' });
    } catch (e) { c = null; box().replaceChildren(el('p', 'msg error', e.message), btn('Back to all classes', open)); }
  }

  // The newest board or list stays up while he goes on talking about it.
  function board() {
    for (let i = at; i >= 0; i--) {
      const s = c.steps[i];
      if (s.b !== undefined) {
        const w = el('div', 'ben-board'), img = el('img'); img.alt = 'Drawing on the board'; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(c.boards[s.b]); w.tabIndex = 0; w.append(img); return w;
      }
      if (s.list) { const w = el('div', 'ben-board ben-points'), u = el('ul'); s.list.forEach(t => u.append(el('li', '', t))); w.append(u); return w; }
    }
    return null;
  }

  function speak() {
    window.speechSynthesis?.cancel();
    if (!voice || !window.speechSynthesis) return;
    const s = c.steps[at], u = new SpeechSynthesisUtterance(s.q ? `${s.x} ${s.q[0].join('. ')}` : s.x || '');
    u.lang = 'en-US'; u.rate = 0.95; const here = at, cls = c;
    u.onend = () => { if (voice && c === cls && at === here && !s.q && at < c.steps.length - 1) go(at + 1); };
    window.speechSynthesis.speak(u);
  }

  function go(n) { at = Math.max(0, Math.min(c.steps.length - 1, n)); save(c.n, { at }); draw(); }

  function draw() {
    const s = c.steps[at], card = el('div', 'card ben-class'), top = el('div', 'ben-top'), bar = el('div', 'ben-bar'), fill = el('i');
    let part = ''; for (let i = at; i >= 0 && !part; i--) part = c.steps[i].h || '';
    top.append(btn('← All classes', home), el('p', 'eyebrow', `Class ${c.n}`), el('h2', '', c.title));
    fill.style.width = `${100 * (at + 1) / c.steps.length}%`; bar.append(fill);
    card.append(top, bar); const b = board(); if (b) card.append(b);
    const say = el('div', 'ben-say'); say.setAttribute('aria-live', 'polite');
    if (part) say.append(el('h3', '', part));
    if (s.x) say.append(el('p', s.q ? 'ben-ask' : '', s.x));
    if (s.q) {
      const [o, right, why] = s.q, pick = answers[at], g = el('div', 'ben-quiz');
      o.forEach((t, i) => { const q = btn(t, () => { answers[at] = i; draw(); }, `btn ghost${pick === i ? i === right ? ' yes' : ' no' : ''}`); g.append(q); });
      say.append(g);
      if (pick !== undefined) say.append(el('p', pick === right ? 'msg ok' : 'msg info', pick === right ? why : 'Not yet. Look at the board, and try again.'));
    }
    card.append(say);
    const nav = el('div', 'ben-nav'), last = at === c.steps.length - 1, back = btn('Back', () => go(at - 1)); back.disabled = !at;
    const next = last ? btn('Finish the class', () => { save(c.n, { done: true, at: 0 }); home(); }, 'btn') : btn('Next', () => go(at + 1), 'btn'); next.dataset.next = '1';
    nav.append(back, next);
    if (window.speechSynthesis) { const v = btn(voice ? 'Stop reading' : 'Read it to me', () => { voice = !voice; draw(); }); v.setAttribute('aria-pressed', String(voice)); nav.append(v); }
    nav.append(el('span', 'dim', `${at + 1} of ${c.steps.length}`)); card.append(nav);
    const had = document.activeElement?.dataset?.next;
    box().replaceChildren(card, el('p', 'dim', `VIP copy for ${c.reader}. Please don't share it. For learning and practice only, not financial advice.`));
    if (had) box().querySelector('[data-next]').focus({ preventScroll: true });
    speak();
  }

  document.addEventListener('keydown', e => {
    if (!c || !box() || box().hidden || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight' && at < c.steps.length - 1) go(at + 1); if (e.key === 'ArrowLeft' && at) go(at - 1);
  });
  window.LoloBen = { open, quiet };
})();
