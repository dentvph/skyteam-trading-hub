// Homepage: latest session plan per symbol (bias + picture, no prices). Full plans are in the Member Hub.
(() => {
  const box = document.getElementById('plans-teaser');
  if (!box || !window.SkyFeed) return;
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const NAMES = { daily: 'Daily confirmation and target', asia: 'Asia plan', london: 'London plan', ny: 'New York plan' };
  const RANK = s => (s.startsWith('XAUUSD') ? 0 : s.startsWith('NAS100') ? 1 : 9);
  const when = iso => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  fetch('/api/plans/teaser').then(r => r.json()).then(({ plans = [] }) => {
    if (!plans.length) return;
    box.replaceChildren();
    plans.sort((a, b) => RANK(a.symbol) - RANK(b.symbol)).forEach(p => {
      const card = el('article', 'teaser-card');
      const head = el('div', 'teaser-head');
      head.append(el('b', '', p.symbol), el('span', 'teaser-kind', NAMES[p.kind] || p.kind));
      const bias = p.side ? el('span', `teaser-bias ${p.side}`, p.side === 'buy' ? 'Bias: BUY' : 'Bias: SELL') : el('span', 'teaser-bias both', 'Buy and sell scenarios');
      head.append(bias);
      if (p.grade) head.append(el('span', 'teaser-grade', p.grade));
      card.append(head, el('small', 'teaser-time', `Posted ${when(p.createdAt)} Toronto`));
      const svg = SkyFeed.levelMap(p, Math.min(560, box.clientWidth - 40), `${p.symbol} plan`, true);
      if (svg) card.append(svg);
      const a = el('a', 'button button-primary teaser-cta', 'See the levels in the Member Hub →'); a.href = '/members?tab=plans';
      card.append(a); box.append(card);
    });
  }).catch(() => { /* keep the empty note */ });
})();
