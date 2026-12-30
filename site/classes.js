// Free 3-minute classes on the home page and in the Member Hub. Nothing shows until the first video is uploaded in the CRM.
(async () => {
  const boxes = [...document.querySelectorAll('[data-sky-classes]')];
  if (!boxes.length) return;
  let classes = [];
  try { const r = await fetch('/api/classes'); if (r.ok) ({ classes } = await r.json()); } catch { return; }
  if (!Array.isArray(classes) || !classes.length) return;
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const time = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  for (const box of boxes) {
    box.querySelector('[data-class-list]').replaceChildren(...classes.map(c => {
      const frame = el('div', { className: 'class-frame' });
      if (c.poster) frame.append(el('img', { src: c.poster, alt: '', loading: 'lazy' }));
      const play = el('button', { type: 'button' }, el('span'));
      play.setAttribute('aria-label', `Play class ${c.number}: ${c.title}`);
      if (c.seconds) play.append(el('time', { textContent: time(c.seconds) }));
      play.addEventListener('click', () => {
        document.querySelectorAll('.class-card video').forEach(v => v.pause());
        const video = el('video', { src: c.video, poster: c.poster || '', controls: true, playsInline: true });
        frame.replaceChildren(video); video.focus(); video.play().catch(() => {});
      });
      frame.append(play);
      return el('figure', { className: 'class-card' }, frame, el('figcaption', {}, el('small', { textContent: `Class ${c.number}` }), c.title));
    }));
    box.hidden = false;
  }
})();
