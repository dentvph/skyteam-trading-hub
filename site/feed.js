// Shared coach-post renderer for the Member Hub (members) and /coach (coaches).
(() => {
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const when = iso => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const TF = ['D', '4H', '1H', '15m', '5m', '1m'];
  const LABEL = { bull: 'Bull', bear: 'Bear', neutral: 'Neutral' };

  function avatar(coach, size = 44) {
    const a = el('span', 'coach-avatar'); a.style.width = a.style.height = size + 'px'; a.style.background = coach.accent || '#1f6feb';
    if (coach.avatar) { const img = el('img'); img.src = coach.avatar; img.alt = ''; img.loading = 'lazy'; a.append(img); }
    else a.textContent = (coach.name || '?').trim().charAt(0).toUpperCase();
    return a;
  }

  function media(list) {
    const box = el('div', 'post-media');
    const images = list.filter(m => m.type === 'image');
    if (images.length) {
      const grid = el('div', `post-images n${Math.min(images.length, 4)}`);
      images.forEach(m => { const a = el('a'); a.href = m.url; a.target = '_blank'; a.rel = 'noopener'; const img = el('img'); img.src = m.url; img.alt = 'Chart image'; img.loading = 'lazy'; a.append(img); grid.append(a); });
      box.append(grid);
    }
    for (const m of list) {
      if (m.type === 'video') { const v = el('video'); v.src = m.url; v.controls = true; v.preload = 'metadata'; v.playsInline = true; box.append(v); }
      if (m.type === 'youtube') {
        const f = el('iframe'); f.src = `https://www.youtube-nocookie.com/embed/${m.id}`; f.title = 'YouTube video'; f.loading = 'lazy';
        f.allow = 'accelerometer; encrypted-media; gyroscope; picture-in-picture'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
        const w = el('div', 'post-yt'); w.append(f); box.append(w);
      }
    }
    return box.childElementCount ? box : null;
  }

  /**
   * opts: { coach, mode: 'member' | 'coach', memberId, api, refresh }
   * api(path, options) is the page's JSON helper; refresh() reloads the feed.
   */
  // Shown under every coach post and added to copied text, so it travels with the idea.
  const DISCLAIMER = 'Educational trade idea, not financial advice. Markets move fast: levels, direction and timing can change or be cancelled without notice. Trade at your own risk, always use a stop loss, and only risk money you can afford to lose.';

  function postText(post, coach) {
    const top = [post.symbol, post.side ? (post.side === 'buy' ? 'BUY' : 'SELL') : ''].filter(Boolean).join(' ');
    const trend = TF.filter(t => post.trend && post.trend[t]).map(t => `${t} ${LABEL[post.trend[t]]}`).join(' · ');
    return [top, trend, post.body || '', `— ${coach.name}, SkyTeam Trading Hub`].filter(Boolean).join('\n') + `\n\n⚠ ${DISCLAIMER}`;
  }

  function renderPost(post, opts) {
    const { coach, mode, api } = opts;
    const card = el('article', 'post-card'); card.id = `post-${post.id}`; card.style.setProperty('--accent', coach.accent || '#1f6feb');
    const head = el('header', 'post-head');
    head.append(avatar(coach));
    const who = el('div', 'post-who');
    who.append(el('b', '', coach.name));
    who.append(el('small', '', `${when(post.createdAt)}${post.source === 'indicator' ? ' · from indicator' : ''}`));
    head.append(who);
    if (post.symbol) head.append(el('span', 'post-sym', post.symbol));
    if (post.side) head.append(el('span', `plan-side ${post.side}`, post.side === 'buy' ? 'BUY' : 'SELL'));
    if (mode === 'coach') {
      const del = el('button', 'btn small ghost post-del', 'Delete'); del.type = 'button';
      del.addEventListener('click', async () => { if (!confirm('Delete this post and its comments?')) return; await api(`/api/coach/posts/${post.id}`, { method: 'DELETE' }); opts.refresh(); });
      head.append(del);
    }
    card.append(head);

    const trend = TF.filter(t => post.trend && post.trend[t]);
    if (trend.length) {
      const row = el('div', 'post-trend');
      trend.forEach(t => row.append(el('span', `trend ${post.trend[t]}`, `${t} ${LABEL[post.trend[t]]}`)));
      card.append(row);
    }
    if (post.body) card.append(el('p', 'post-body', post.body));
    const m = media(post.media || []); if (m) card.append(m);

    const bar = el('div', 'post-bar');
    const like = el('button', `post-like${post.liked ? ' on' : ''}`, `♥ ${post.likes}`); like.type = 'button';
    if (mode === 'member') {
      like.setAttribute('aria-pressed', String(post.liked));
      like.addEventListener('click', async () => {
        try { const r = await api(`/api/members/posts/${post.id}/like`, { method: 'POST' }); like.textContent = `♥ ${r.likes}`; like.classList.toggle('on', r.liked); like.setAttribute('aria-pressed', String(r.liked)); } catch { /* keep as is */ }
      });
    } else like.disabled = true;
    // Copy: symbol, side, trend per timeframe and the post text, ready to paste.
    const copyText = postText(post, coach);
    const copy = el('button', 'btn small ghost post-copy', 'Copy'); copy.type = 'button';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(copyText); copy.textContent = 'Copied ✓'; } catch { copy.textContent = 'Select the text to copy'; }
      setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
    });
    bar.append(like, copy, el('span', 'dim', `${post.commentCount} ${post.commentCount === 1 ? 'question' : 'questions'}`));
    card.append(el('p', 'post-disclaimer', `⚠ ${DISCLAIMER}`), bar);

    const thread = el('div', 'post-thread');
    for (const c of post.comments || []) {
      const row = el('div', `post-comment${c.authorKind === 'coach' ? ' coach' : ''}`);
      const top = el('div', 'post-comment-top');
      top.append(el('b', '', c.author));
      if (c.authorKind === 'coach') top.append(el('span', 'coach-badge', 'Coach'));
      top.append(el('small', 'dim', when(c.createdAt)));
      const mine = (mode === 'member' && c.authorKind === 'member' && c.authorId === opts.memberId) || mode === 'coach';
      if (mine) {
        const d = el('button', 'link', 'Delete'); d.type = 'button';
        d.addEventListener('click', async () => { await api(`/api/comments/${c.id}`, { method: 'DELETE' }); opts.refresh(); });
        top.append(d);
      }
      row.append(top, el('p', '', c.body)); thread.append(row);
    }
    const form = el('form', 'post-ask');
    const input = el('input'); input.name = 'body'; input.maxLength = mode === 'coach' ? 2000 : 1000; input.required = true;
    input.placeholder = mode === 'coach' ? 'Reply to the questions…' : `Ask ${coach.name} a question…`;
    input.setAttribute('aria-label', input.placeholder);
    const send = el('button', 'btn small', mode === 'coach' ? 'Reply' : 'Ask'); send.type = 'submit';
    const msg = el('div', 'msg'); msg.setAttribute('role', 'alert');
    form.append(input, send);
    form.addEventListener('submit', async e => {
      e.preventDefault(); send.disabled = true;
      try { await api(mode === 'coach' ? `/api/coach/posts/${post.id}/comments` : `/api/members/posts/${post.id}/comments`, { method: 'POST', body: { body: input.value } }); opts.refresh(); }
      catch (err) { msg.className = 'msg error'; msg.textContent = err.message; send.disabled = false; }
    });
    thread.append(form, msg);
    card.append(thread);
    return card;
  }

  function coachHeader(coach) {
    const box = el('section', 'coach-header'); box.style.setProperty('--accent', coach.accent || '#1f6feb');
    const cover = el('div', 'coach-cover'); if (coach.cover) cover.style.backgroundImage = `url("${coach.cover}")`;
    box.append(cover);
    const info = el('div', 'coach-info');
    info.append(avatar(coach, 84));
    const t = el('div'); t.append(el('h2', '', coach.name));
    if (coach.headline) t.append(el('p', 'coach-headline', coach.headline));
    if (coach.markets) { const mk = el('div', 'coach-markets'); coach.markets.split(/[,·]/).map(s => s.trim()).filter(Boolean).forEach(s => mk.append(el('span', '', s))); t.append(mk); }
    info.append(t); box.append(info);
    if (coach.bio) box.append(el('p', 'coach-bio', coach.bio));
    return box;
  }


  // ---------- Session plan picture: levels + the predicted path ----------
  const COLORS = { price: '#1f6feb', pool: '#7c8aa0', taken: '#b8c2d1', 'poi-top': '#0f9d76', 'poi-bottom': '#0f9d76', trigger: '#c98a00', entry: '#0f1b2d', sl: '#d64545', tp: '#0f9d76' };
  const fmt = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  /** Buy path: price → sweep below → targets above. Sell path: price → sweep above → targets below. */
  function scenarios(plan, levels) {
    const price = plan.price, out = [];
    if (!price) return out;
    const trig = levels.filter(l => l.role === 'trigger'), tps = levels.filter(l => l.role === 'tp');
    const buyT = trig.filter(l => l.price < price).sort((a, b) => b.price - a.price)[0];
    const sellT = trig.filter(l => l.price > price).sort((a, b) => a.price - b.price)[0];
    if (buyT && plan.side !== 'sell') { const t = tps.filter(l => l.price > price).sort((a, b) => a.price - b.price); if (t.length) out.push({ side: 'buy', points: [price, buyT.price, ...t.map(l => l.price)] }); }
    if (sellT && plan.side !== 'buy') { const t = tps.filter(l => l.price < price).sort((a, b) => b.price - a.price); if (t.length) out.push({ side: 'sell', points: [price, sellT.price, ...t.map(l => l.price)] }); }
    return out;
  }
  function levelMap(plan, width = 640, title = 'Plan', hidePrices = false) {
    const levels = (plan.levels || []).slice();
    if (plan.price) levels.push({ label: 'Price', price: plan.price, role: 'price' });
    if (levels.length < 2) return null;
    const NS = 'http://www.w3.org/2000/svg', W = Math.max(320, Math.min(640, width)), H = W < 500 ? 300 : 280, L = 12, R = W < 500 ? 165 : 220, T = 16, B = 16;
    const prices = levels.map(l => l.price), lo = Math.min(...prices), hi = Math.max(...prices), pad = (hi - lo || hi * 0.001) * 0.08;
    const y = p => T + (hi + pad - p) / (hi - lo + 2 * pad) * (H - T - B);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'plan-map'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${title}: levels and the expected path`);
    const add = (name, attrs, text, parent = svg) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; parent.appendChild(e); return e; };
    const defs = add('defs', {});
    for (const [id, c] of [['buy', '#0f9d76'], ['sell', '#d64545']]) {
      const m = add('marker', { id: `arr-${id}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, undefined, defs);
      add('path', { d: 'M0 0L10 5L0 10z', fill: c }, undefined, m);
    }
    const top = levels.find(l => l.role === 'poi-top'), bot = levels.find(l => l.role === 'poi-bottom');
    if (top && bot) add('rect', { x: L, y: y(Math.max(top.price, bot.price)), width: W - L - R, height: Math.max(2, Math.abs(y(top.price) - y(bot.price))), fill: plan.side === 'sell' ? 'rgba(214,69,69,.10)' : 'rgba(15,157,118,.12)' });
    levels.sort((a, b) => b.price - a.price);
    let lastY = -99;
    for (const l of levels) {
      const ly = y(l.price), c = COLORS[l.role] || '#8a94a6';
      add('line', { x1: L, x2: W - R + 8, y1: ly, y2: ly, stroke: c, 'stroke-width': l.role === 'price' ? 2 : 1.25, 'stroke-dasharray': ['pool', 'taken'].includes(l.role) ? '5 4' : '', opacity: l.role === 'taken' ? 0.7 : 1 });
      const ty = Math.max(ly + 4, lastY + 13); lastY = ty;
      add('text', { x: W - R + 14, y: Math.min(ty, H - 4), fill: c, 'font-size': W < 500 ? 13 : 12 }, `${l.label || l.role}${hidePrices ? '' : ' ' + fmt(l.price)}${l.role === 'taken' ? ' (taken)' : ''}`);
    }
    // The "what might happen" path: price → sweep → TP1 → TP2 …
    const span = W - R - L - 40;
    for (const sc of scenarios(plan, levels)) {
      const c = sc.side === 'buy' ? '#0f9d76' : '#d64545';
      const pts = sc.points.map((p, i) => [L + 20 + (span * i) / Math.max(1, sc.points.length - 1), y(p)]);
      add('polyline', { points: pts.map(p => p.join(',')).join(' '), fill: 'none', stroke: c, 'stroke-width': 2.5, 'stroke-dasharray': '7 5', 'stroke-linejoin': 'round', 'marker-end': `url(#arr-${sc.side})` });
      pts.slice(0, -1).forEach(([px, py], i) => add('circle', { cx: px, cy: py, r: i === 1 ? 5 : 3.5, fill: i === 1 ? '#c98a00' : c, stroke: '#fff', 'stroke-width': 1.5 }));
      const [sx, sy] = pts[1];
      add('text', { x: sx + 8, y: sy + (sc.side === 'buy' ? 16 : -8), fill: '#c98a00', 'font-size': 11, 'font-weight': 700, stroke: '#f7faff', 'stroke-width': 4, 'paint-order': 'stroke', 'stroke-linejoin': 'round' }, sc.side === 'buy' ? 'IF swept + MSS → BUY' : 'IF swept + MSS → SELL');
    }
    return svg;
  }

  window.SkyFeed = { renderPost, coachHeader, avatar, TF, levelMap };
})();
