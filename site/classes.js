// Free 3-minute classes on the home page and in the Member Hub. Nothing shows until the first video is uploaded in the CRM.
(async () => {
  const boxes = [...document.querySelectorAll('[data-sky-classes]')];
  if (!boxes.length) return;
  let classes = [];
  try { const r = await fetch('/api/classes'); if (r.ok) ({ classes } = await r.json()); } catch { return; }
  if (!Array.isArray(classes) || !classes.length) return;
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const time = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const thrifty = still || navigator.connection?.saveData || /2g|3g/.test(navigator.connection?.effectiveType || '');
  // One card: poster and play button. The video itself loads only when it is played (or shown silently on the stage).
  function card(c, onPick) {
    const frame = el('div', { className: 'class-frame' });
    const play = el('button', { type: 'button' }, el('span'));
    play.setAttribute('aria-label', `Play class ${c.number}: ${c.title}`);
    if (c.seconds) play.append(el('time', { textContent: time(c.seconds) }));
    const rest = () => { frame.replaceChildren(...(c.poster ? [el('img', { src: c.poster, alt: '', loading: 'lazy', draggable: false })] : []), play); frame.classList.remove('is-playing'); };
    const start = () => {
      document.querySelectorAll('.class-card video').forEach(v => v.pause());
      const video = el('video', { src: c.video, poster: c.poster || '', controls: true, playsInline: true });
      frame.replaceChildren(video); frame.classList.add('is-playing'); video.focus(); video.play().catch(() => {});
    };
    play.addEventListener('click', () => { if (!onPick || onPick()) start(); });
    rest();
    return { c, frame, play, rest, start, node: el('figure', { className: 'class-card' }, frame, el('figcaption', {}, el('small', { textContent: `Class ${c.number}` }), c.title)) };
  }

  // The stage: the class in front plays silently, its neighbours wait at an angle, and every candle below is one class.
  function stage(box, list) {
    let at = 0, near = false, timer = 0, moved = false;
    const cards = classes.map((c, i) => card(c, () => { if (moved) return false; if (i !== at) { pick(i); return false; } return true; }));
    const no = el('b'), title = el('h3'), length = el('p');
    const watch = el('button', { type: 'button', className: 'stage-watch' }), prev = el('button', { type: 'button', textContent: '←' }), next = el('button', { type: 'button', textContent: '→' });
    prev.setAttribute('aria-label', 'Previous class'); next.setAttribute('aria-label', 'Next class');
    const info = el('div', { className: 'stage-info' }, el('div', { className: 'stage-no' }, 'Class ', no), title, length, el('div', { className: 'stage-go' }, watch, prev, next));
    const rail = el('div', { className: 'stage-rail' }); rail.setAttribute('role', 'group'); rail.setAttribute('aria-label', 'Choose a class');
    let low = 12;
    const ticks = classes.map((c, i) => {
      const down = i % 4 === 2, body = 16 + (c.number * 37) % 17, b = el('button', { type: 'button' }, el('i'), el('span', { textContent: c.number }));
      low += down ? -9 : 9; b.style.setProperty('--low', `${low}px`); b.style.setProperty('--body', `${body}px`); b.classList.toggle('down', down);
      b.setAttribute('aria-label', `Class ${c.number}: ${c.title}`); b.title = c.title; b.addEventListener('click', () => pick(i)); return b;
    });
    rail.append(...ticks); rail.style.setProperty('--rise', `${low + 60}px`);
    list.classList.add('is-stage'); list.replaceChildren(...cards.map(x => x.node));
    const wrap = el('div', { className: 'class-stage' }); list.before(wrap); wrap.append(info, list, rail);
    const quiet = () => cards.forEach(x => { x.frame.querySelector('.preview')?.remove(); });
    function show() {   // the first seconds, silent, on a loop
      clearTimeout(timer); quiet();
      if (thrifty || !near || document.hidden) return;
      timer = setTimeout(() => {
        const x = cards[at]; if (x.frame.classList.contains('is-playing')) return;
        const v = el('video', { src: x.c.video, muted: true, playsInline: true, className: 'preview', tabIndex: -1 }); v.setAttribute('aria-hidden', 'true');
        v.addEventListener('timeupdate', () => { if (v.currentTime > 9) v.currentTime = 0; }); v.addEventListener('playing', () => v.classList.add('on'), { once: true });
        x.play.before(v); v.play().catch(() => v.remove());
      }, 650);
    }
    function pick(i, first) {
      const n = cards.length, was = at; at = (i + n) % n;
      if (was !== at && cards[was].frame.classList.contains('is-playing')) cards[was].rest();
      cards.forEach((x, k) => {
        let d = k - at; if (d > n / 2) d -= n; if (d < -n / 2) d += n;
        x.node.style.setProperty('--d', d); x.node.style.setProperty('--a', Math.abs(d)); x.node.dataset.far = Math.abs(d) > 2 ? '' : Math.abs(d);
        x.node.classList.toggle('front', !d); x.play.tabIndex = d ? -1 : 0; x.node.toggleAttribute('inert', Math.abs(d) > 2);
        ticks[k].setAttribute('aria-pressed', String(!d));
      });
      const c = classes[at]; no.textContent = c.number; title.textContent = c.title; length.textContent = c.seconds ? `${time(c.seconds)} minutes, free` : 'Free';
      watch.replaceChildren(el('i'), 'Watch with sound');
      if (!first) { info.classList.remove('swap'); void info.offsetWidth; info.classList.add('swap'); }
      show();
    }
    watch.addEventListener('click', () => { clearTimeout(timer); cards[at].start(); if (innerWidth < 900) cards[at].node.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' }); });
    prev.addEventListener('click', () => pick(at - 1)); next.addEventListener('click', () => pick(at + 1));
    wrap.addEventListener('keydown', e => { if (e.target.closest('video')) return; if (e.key === 'ArrowLeft') pick(at - 1); if (e.key === 'ArrowRight') pick(at + 1); });
    let x0 = null;
    list.addEventListener('pointerdown', e => { if (!e.target.closest('.is-playing')) { x0 = e.clientX; moved = false; } });
    addEventListener('pointerup', e => { if (x0 === null) return; const d = e.clientX - x0; x0 = null; if (Math.abs(d) > 40) { moved = true; pick(at + (d < 0 ? 1 : -1)); setTimeout(() => { moved = false; }, 60); } });
    addEventListener('pointercancel', () => { x0 = null; });
    new IntersectionObserver(e => { near = e[0].isIntersecting; if (near) { wrap.classList.add('seen'); show(); } else { clearTimeout(timer); quiet(); } }, { threshold: 0.25 }).observe(wrap);
    document.addEventListener('visibilitychange', show);
    pick(0, true);
  }

  for (const box of boxes) {
    const list = box.querySelector('[data-class-list]');
    if (box.classList.contains('hub') || classes.length < 3) list.replaceChildren(...classes.map(c => card(c).node));
    else stage(box, list);
    box.hidden = false;
  }
  document.querySelectorAll('[data-open-registration], [data-open-returning], [data-open-overview], [data-open-lead]').forEach(b =>
    b.addEventListener('click', () => document.querySelectorAll('.class-card video').forEach(v => v.pause())));
  // The welcome pop-up has no close button, so give visitors who haven't registered a way to the classes.
  const first = document.querySelector('[data-classes-first]');
  if (first) {
    first.hidden = false;
    first.addEventListener('click', () => {
      document.querySelector('#lead-dialog').close();
      const entry = document.querySelector('#community-entry');
      const target = document.querySelector(entry.hidden ? '#classes' : '#free-classes');
      target.scrollIntoView({ block: 'start', behavior: 'instant' });
      target.querySelector('.class-card.front button, .class-card button')?.focus({ preventScroll: true });
    });
  }
})();
