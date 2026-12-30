// Scroll and hover motion for the home page. Everything is readable without it, and it stays off for reduced motion.
(() => {
  if (!('IntersectionObserver' in window)) return;
  document.documentElement.classList.add('motion');
  const seen = new IntersectionObserver(list => list.forEach(e => { if (e.isIntersecting) { e.target.classList.add('seen'); } else if (e.target.matches('.why-card')) e.target.classList.remove('seen'); }), { threshold: 0.3 });
  document.querySelectorAll('.why-card, .steps, .registration-steps').forEach(x => seen.observe(x));
  // the small plane, and the dot on the price
  for (const [dot, path] of [['.a-fly .plane', '.a-fly .arc'], ['.a-plan .tip', '.a-plan .px']]) {
    const d = document.querySelector(dot), p = document.querySelector(path);
    if (d && p) d.style.offsetPath = `path("${p.getAttribute('d')}")`;
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Our story lights up line by line as it is read.
  const story = [...document.querySelectorAll('.why-story>p:not(.eyebrow)')];
  let due = 0;
  const read = () => { due = 0; for (const p of story) { const r = p.getBoundingClientRect(); p.style.setProperty('--lit', Math.min(1, Math.max(0, (innerHeight * 0.86 - r.top) / (r.height + innerHeight * 0.26))).toFixed(3)); } };
  story.forEach(p => p.classList.add('lights'));
  addEventListener('scroll', () => { due ||= requestAnimationFrame(read); }, { passive: true }); read();
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  document.querySelectorAll('.why-card, .step, .reel-card').forEach(c => c.addEventListener('pointermove', e => {
    const r = c.getBoundingClientRect(); c.style.setProperty('--mx', `${e.clientX - r.left}px`); c.style.setProperty('--my', `${e.clientY - r.top}px`);
  }));
})();
