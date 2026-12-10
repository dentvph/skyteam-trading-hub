// SkyTeam hero background: layered, water-like light ribbons with candlesticks riding the flow.
// Pure canvas 2D (no libraries). Pauses off screen and in background tabs, lighter on phones,
// and draws a single still frame for people who prefer reduced motion.
(() => {
  const hero = document.querySelector('.hero');
  if (!hero) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'hero-flow';
  canvas.setAttribute('aria-hidden', 'true');
  hero.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = () => innerWidth < 760;
  let W = 0, H = 0, HY = 1, A = 1, FX = 1, dpr = 1, ribbons = [], candles = [], running = false, visible = true, raf = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };

  // Ribbon = a bundle of thin lines following one wavy path; together they read as a flowing sheet of light.
  function makeRibbons() {
    const lines = small() ? 16 : 30;
    const low = small() ? 0.08 : 0;   // phones: keep the flow under the text
    ribbons = [
      { hue: [56, 132, 255], y: 0.62 + low, amp: 0.20, freq: 1.25, speed: 0.16, spread: 0.10, lines, width: 1.1, alpha: 0.55, depth: 1.0 }, // SkyTeam blue
      { hue: [72, 214, 255], y: 0.55 + low, amp: 0.16, freq: 1.70, speed: -0.11, spread: 0.07, lines: Math.round(lines * 0.7), width: 0.9, alpha: 0.42, depth: 0.7 }, // cyan
      { hue: [240, 180, 41], y: 0.70 + low * 0.8, amp: 0.12, freq: 1.05, speed: 0.08, spread: 0.05, lines: Math.round(lines * 0.45), width: 0.8, alpha: 0.30, depth: 0.45 }, // gold
    ];
  }

  // Path of a ribbon at x (0..1) and time t: layered sines, a bit like rolling water.
  // Returns a y position in pixels. Amplitude scales with A (≈ the visible height), frequency with FX (screen width).
  function waveY(r, x, t, k) {
    const p = x * Math.PI * 2 * r.freq * FX;
    return (
      r.y * HY +
      A * (r.amp * Math.sin(p + t * r.speed * 6) * (0.55 + 0.45 * Math.sin(x * 3.1 + t * 0.25)) +
        r.amp * 0.35 * Math.sin(p * 2.3 - t * r.speed * 9 + k * 0.6) +
        r.spread * (k - 0.5) * (0.6 + 0.4 * Math.sin(p * 0.7 + t * 0.4 + k * 2.2)))
    );
  }

  function makeCandles() {
    const n = small() ? 9 : 18;
    candles = Array.from({ length: n }, (_, i) => newCandle(i / n));
  }
  function newCandle(x0) {
    const depth = 0.35 + Math.random() * 0.65;               // far = small, faint, slow
    return {
      x: x0 ?? -0.05,
      depth,
      speed: 0.012 + depth * 0.018,
      ribbon: Math.random() < 0.7 ? 0 : 1,
      lane: Math.random(),
      up: Math.random() < 0.58,                              // green more often than red
      body: 0.5 + Math.random() * 0.9,
      wick: 0.4 + Math.random() * 0.8,
      phase: Math.random() * 10,
    };
  }

  function resize() {
    const r = hero.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, small() ? 1.5 : 1.75);
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    HY = small() ? Math.min(H, innerHeight * 1.05) : H;   // phones: keep the flow on the first screen
    A = Math.min(HY, 760, W * 0.75); FX = Math.max(0.45, Math.min(1, W / 1300));
    makeRibbons(); makeCandles();
  }

  function drawRibbons(t) {
    ctx.globalCompositeOperation = 'lighter';
    const step = small() ? 8 : 10;
    for (const r of ribbons) {
      const px = mouse.x * 24 * r.depth, py = mouse.y * 16 * r.depth;
      for (let i = 0; i < r.lines; i++) {
        const k = i / Math.max(1, r.lines - 1);
        const edge = 1 - Math.abs(k - 0.5) * 2;               // brighter in the middle of the sheet
        const [cr, cg, cb] = r.hue;
        ctx.strokeStyle = `rgba(${cr},${cg},${cb},${(r.alpha * (0.15 + 0.85 * edge * edge)).toFixed(3)})`;
        ctx.lineWidth = r.width;
        ctx.beginPath();
        for (let x = -step; x <= W + step; x += step) {
          const y = waveY(r, x / W, t, k);
          x === -step ? ctx.moveTo(x + px, y + py) : ctx.lineTo(x + px, y + py);
        }
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // Soft water shimmer near the bottom: short, slow, faint horizontal glints.
  function drawShimmer(t) {
    ctx.globalCompositeOperation = 'lighter';
    const rows = small() ? 7 : 12;
    for (let i = 0; i < rows; i++) {
      const y = H * (0.80 + i * 0.016) + Math.sin(t * 0.8 + i) * 3;
      const len = W * (0.06 + 0.05 * ((i * 37) % 5) / 5);
      const x = ((i * 0.173 + t * 0.012 * (1 + i % 3)) % 1.2 - 0.1) * W;
      const g = ctx.createLinearGradient(x, 0, x + len, 0);
      g.addColorStop(0, 'rgba(120,190,255,0)'); g.addColorStop(0.5, `rgba(120,190,255,${0.10 + 0.08 * Math.sin(t + i)})`); g.addColorStop(1, 'rgba(120,190,255,0)');
      ctx.strokeStyle = g; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawCandles(t, dt) {
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      c.x += c.speed * dt;
      if (c.x > 1.08) { candles[i] = newCandle(-0.08); continue; }
      const r = ribbons[c.ribbon];
      const s = 6 + c.depth * 10;                              // candle size by depth
      const px = mouse.x * 40 * c.depth, py = mouse.y * 26 * c.depth;
      const x = c.x * W + px;
      const y = waveY(r, c.x, t, c.lane) + py - s * 1.4;
      const breathe = 0.85 + 0.15 * Math.sin(t * 1.6 + c.phase);  // body "ticks" like a live candle
      const bodyH = s * 2.2 * c.body * breathe, wickH = bodyH + s * 1.6 * c.wick;
      const col = c.up ? [38, 214, 140] : [255, 92, 106];
      const a = 0.25 + c.depth * 0.6;
      ctx.save();
      ctx.shadowColor = `rgba(${col},${(a * 0.9).toFixed(2)})`; ctx.shadowBlur = 8 + c.depth * 10;
      ctx.strokeStyle = `rgba(${col},${a.toFixed(2)})`; ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.beginPath(); ctx.moveTo(x, y - wickH / 2); ctx.lineTo(x, y + wickH / 2); ctx.stroke();
      ctx.fillStyle = `rgba(${col},${(a * 0.85).toFixed(2)})`;
      const bw = s * 0.75;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - bw / 2, y - bodyH / 2, bw, bodyH, Math.min(2, bw / 4)); else ctx.rect(x - bw / 2, y - bodyH / 2, bw, bodyH);
      ctx.fill();
      ctx.restore();
    }
  }

  let last = 0;
  function frame(now) {
    const t = now / 1000, dt = last ? Math.min(0.05, t - last) : 0.016; last = t;
    mouse.x += (mouse.tx - mouse.x) * 0.05; mouse.y += (mouse.ty - mouse.y) * 0.05;
    ctx.clearRect(0, 0, W, H);
    drawRibbons(t); drawShimmer(t); drawCandles(t, dt);
    if (running) raf = requestAnimationFrame(frame);
  }
  function start() { if (running || reduce || !visible || document.hidden) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
  function stop() { running = false; cancelAnimationFrame(raf); }

  resize();
  if (reduce) { frame(4000); } else start();
  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { resize(); if (reduce) frame(4000); }, 150); });
  addEventListener('pointermove', e => { mouse.tx = (e.clientX / innerWidth - 0.5) * 2; mouse.ty = (e.clientY / innerHeight - 0.5) * 2; }, { passive: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? start() : stop(); }).observe(hero);
  // For testing: draw one frame at a given time (seconds) with the loop stopped.
  window.__heroFlowFrame = s => { stop(); last = 0; frame(s * 1000); };
})();
