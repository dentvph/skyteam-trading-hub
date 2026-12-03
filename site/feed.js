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
  function renderPost(post, opts) {
    const { coach, mode, api } = opts;
    const card = el('article', 'post-card'); card.style.setProperty('--accent', coach.accent || '#1f6feb');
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
    bar.append(like, el('span', 'dim', `${post.commentCount} ${post.commentCount === 1 ? 'question' : 'questions'}`));
    card.append(bar);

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

  window.SkyFeed = { renderPost, coachHeader, avatar, TF };
})();
