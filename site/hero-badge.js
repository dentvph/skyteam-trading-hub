// SkyTeam Trading Hub — 3D member pass on a lanyard (Three.js + a small verlet rope).
// Same engine as the dennisrosales.com badge, restyled in SkyTeam navy, sky blue and gold.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '/vendor/RoundedBoxGeometry.js';
import { RoomEnvironment } from '/vendor/RoomEnvironment.js';

const stage = document.getElementById('badgeStage');
const fallbackImg = document.getElementById('badgeFallback');
const hint = stage && stage.querySelector('.badge-hint');
const hero = stage && (stage.closest('.astra-hero') || stage.parentElement);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const GOLD = '#F2B636', SKY = '#3D9BFF', NAVY = '#071428', CARD = '#0C1B33', WHITE = '#F4F8FF', DIM = '#8FA3C0';
const W = 1.55, H = 2.2, D = 0.05;          // badge size (world units)
const TEX_W = 768, TEX_H = Math.round(768 * H / W);
const SANS = 'Inter, "Segoe UI", Arial, sans-serif', HEAVY = 'Inter, "Arial Black", Arial, sans-serif', MONO = '"SFMono-Regular", Consolas, "Courier New", monospace';
let logo = null;

// ---------- textures (2D canvas) ----------
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

function drawFront() {
  const c = document.createElement('canvas'); c.width = TEX_W; c.height = TEX_H;
  const x = c.getContext('2d');
  x.fillStyle = CARD; x.fillRect(0, 0, TEX_W, TEX_H);
  x.strokeStyle = 'rgba(140,190,255,.05)'; x.lineWidth = 1;
  for (let i = 0; i < TEX_W; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, TEX_H); x.stroke(); }
  for (let j = 0; j < TEX_H; j += 32) { x.beginPath(); x.moveTo(0, j); x.lineTo(TEX_W, j); x.stroke(); }
  x.fillStyle = '#030a16'; rr(x, TEX_W / 2 - 70, 44, 140, 26, 13); x.fill();
  x.textBaseline = 'alphabetic';
  x.fillStyle = GOLD; x.font = `600 22px ${MONO}`; x.fillText('SKYTEAM · MEMBER PASS', 52, 140);
  x.textAlign = 'right'; x.fillStyle = DIM; x.fillText('NO. ST-001', TEX_W - 52, 140); x.textAlign = 'left';
  // sky "photo" block with the logo
  const g = x.createLinearGradient(0, 170, 0, 550); g.addColorStop(0, '#5DB2FF'); g.addColorStop(1, '#1F63D6');
  x.fillStyle = g; rr(x, 52, 170, TEX_W - 104, 380, 26); x.fill();
  if (logo) {
    const s = 250, w = s * logo.width / logo.height;
    x.save(); x.shadowColor = 'rgba(3,10,22,.35)'; x.shadowBlur = 24; x.drawImage(logo, TEX_W / 2 - w / 2, 205, w, s); x.restore();
  }
  x.fillStyle = NAVY; x.font = `600 20px ${MONO}`; x.fillText('XAUUSD · NAS100', 80, 525);
  x.textAlign = 'right'; x.fillText('TORONTO · MANILA', TEX_W - 80, 525); x.textAlign = 'left';
  x.fillStyle = WHITE; x.font = `900 84px ${HEAVY}`;
  x.fillText('SKYTEAM', 50, 660); x.fillStyle = GOLD; x.fillText('TRADER', 50, 745);
  x.fillStyle = DIM; x.font = `500 30px ${SANS}`; x.fillText('Learn first. Trade responsibly.', 52, 800);
  x.fillStyle = '#22385A'; x.fillRect(52, 835, TEX_W - 104, 2);
  const rows = [['COMMUNITY', 'Free to join'], ['COACHES', 'Live and real'], ['WEB', 'skyteamtradinghub.com']];
  x.font = `600 22px ${MONO}`;
  rows.forEach(([k, v], i) => {
    x.fillStyle = '#6C82A3'; x.fillText(k, 52, 880 + i * 38);
    x.fillStyle = i === 0 ? GOLD : WHITE; x.fillText(v, 250, 880 + i * 38);
  });
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let bx = 52; x.fillStyle = WHITE;
  while (bx < TEX_W - 60) { const bw = 2 + Math.floor(r() * 5); if (r() > 0.35) x.fillRect(bx, 1000, bw, 54); bx += bw + 2 + Math.floor(r() * 3); }
  x.fillStyle = GOLD; x.fillRect(0, TEX_H - 22, TEX_W, 22);
  return c;
}

function drawBack() {
  const c = document.createElement('canvas'); c.width = TEX_W; c.height = TEX_H;
  const x = c.getContext('2d');
  x.fillStyle = GOLD; x.fillRect(0, 0, TEX_W, TEX_H);
  x.fillStyle = '#B07D12'; rr(x, TEX_W / 2 - 70, 44, 140, 26, 13); x.fill();
  x.fillStyle = NAVY;
  x.font = `600 22px ${MONO}`; x.fillText('IF FOUND,', 52, 190);
  x.font = `900 118px ${HEAVY}`; x.fillText('JOIN THE', 46, 330); x.fillText('TEAM.', 46, 460);
  x.fillRect(52, 520, TEX_W - 104, 3);
  x.font = `700 34px ${SANS}`;
  ['Free community', 'Free coach trade ideas', 'Live Zoom trading room', 'Member Hub & journal'].forEach((t, i) => x.fillText('→ ' + t, 52, 595 + i * 56));
  x.font = `600 24px ${MONO}`;
  x.fillText('Never trade alone again.', 52, 880); x.fillText('skyteamtradinghub.com', 52, 920);
  x.fillStyle = NAVY; x.fillRect(0, TEX_H - 22, TEX_W, 22);
  return c;
}

function drawStrap() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#0B1A33'; x.fillRect(0, 0, 1024, 64);
  x.fillStyle = GOLD; x.fillRect(0, 0, 1024, 5); x.fillRect(0, 59, 1024, 5);
  x.fillStyle = WHITE; x.font = `700 25px ${MONO}`; x.textBaseline = 'middle';
  const t = 'SKYTEAMTRADINGHUB.COM  ✦  ';
  let px = 6; while (px < 1024) { x.fillText(t, px, 33); px += x.measureText(t).width; }
  return c;
}

// ---------- boot ----------
async function boot() {
  if (!stage) return;
  try {
    const img = new Image(); img.src = '/assets/sky-logo.png';
    await Promise.race([img.decode().then(() => { logo = img; }), new Promise(r => setTimeout(r, 2500))]);
  } catch (e) {}

  const frontC = drawFront(), backC = drawBack();
  if (fallbackImg) fallbackImg.src = frontC.toDataURL('image/png');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) { stage.classList.add('no3d'); if (fallbackImg) fallbackImg.hidden = false; return; }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  if (fallbackImg) fallbackImg.remove();      // 3D works: the flat picture must never show next to it
  stage.prepend(renderer.domElement);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(23, 1, 0.1, 100);
  camera.position.set(0, 0, 12);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.25); key.position.set(3, 4, 6); scene.add(key);
  const rim = new THREE.DirectionalLight(0x3d9bff, 1.3); rim.position.set(-5, 1, -3); scene.add(rim);

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const tex = cv => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t; };
  const side = new THREE.MeshStandardMaterial({ color: 0x0c1b33, roughness: 0.5, metalness: 0.2 });
  const front = new THREE.MeshPhysicalMaterial({ map: tex(frontC), roughness: 0.55, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 0.35 });
  const back = new THREE.MeshPhysicalMaterial({ map: tex(backC), roughness: 0.55, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 0.35 });
  const badge = new THREE.Mesh(new RoundedBoxGeometry(W, H, D, 4, 0.07), [side, side, side, side, front, back]);

  // hanger = clip + badge; positioned at the rope end
  const hanger = new THREE.Group(); scene.add(hanger);
  const metal = new THREE.MeshStandardMaterial({ color: 0xe8c165, metalness: 1, roughness: 0.25 });
  const clip = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.22, 0.06, 2, 0.03), metal); clip.position.y = -0.06; hanger.add(clip);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.016, 12, 32), metal); ring.position.y = -0.21; hanger.add(ring);
  const SLOT = (57 / TEX_H) * H;                // slot centre from badge top
  badge.position.y = -0.21 - (H / 2 - SLOT);
  const badgePivot = new THREE.Group(); badgePivot.add(badge); hanger.add(badgePivot);

  // strap (flat ribbon facing the camera)
  const strapTex = tex(drawStrap()); strapTex.wrapS = THREE.RepeatWrapping;
  const SEG = 64, SW = 0.13;
  const strapGeo = new THREE.BufferGeometry();
  const pos = new Float32Array((SEG + 1) * 2 * 3), uv = new Float32Array((SEG + 1) * 2 * 2), idx = [];
  for (let i = 0; i < SEG; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  strapGeo.setIndex(idx);
  strapGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  strapGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const strap = new THREE.Mesh(strapGeo, new THREE.MeshStandardMaterial({ map: strapTex, roughness: 0.7, side: THREE.DoubleSide }));
  strap.frustumCulled = false; scene.add(strap);

  // ---------- rope physics ----------
  const N = 12;
  let halfH = 2.8, anchor = new THREE.Vector3(0, 3.1, -0.02), segL = 0.2;
  let wallX = -Infinity;                      // the pass never swings left of this (keeps the hero text clear)
  const SAFE = W * 0.5 + H * 0.3;             // half the pass plus room for it to tilt while swinging
  const P = Array.from({ length: N }, () => ({ x: 0, y: 0, px: 0, py: 0 }));
  const curvePts = Array.from({ length: N }, () => new THREE.Vector3());
  const curve = new THREE.CatmullRomCurve3(curvePts, false, 'centripetal');

  // Desktop: the canvas covers the whole hero and sits in front of everything, so a swing is never cut off
  // at the edge of the right column. Clicks still reach the page underneath; only the pass itself is grabbed.
  let overlay = false, stageTopY = 0, stageHalfH = 0;
  function placeCanvas() {
    overlay = innerWidth > 800 && !!hero;
    if (overlay && canvas.parentElement !== hero) { hero.appendChild(canvas); canvas.classList.add('badge-overlay'); }
    if (!overlay && canvas.parentElement !== stage) { stage.prepend(canvas); canvas.classList.remove('badge-overlay'); }
  }
  function layout() {
    placeCanvas();
    const w = canvas.clientWidth || stage.clientWidth, h = canvas.clientHeight || stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const sr = stage.getBoundingClientRect(), cr0 = canvas.getBoundingClientRect();
    const stageH = sr.height + 40;               // the area the pass hung in before (stage plus 40px above)
    // Same on-screen size as before: camera distance grows with the canvas height.
    camera.position.z = overlay ? 9 * (h / stageH) : 12;
    camera.updateProjectionMatrix();
    halfH = camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    stageHalfH = overlay ? halfH * stageH / h : halfH;
    stageTopY = overlay ? (1 - (sr.top - 40 - cr0.top) / cr0.height * 2) * halfH : halfH;
    // Side-by-side layout: find where the hero text ends and keep the pass to its right.
    wallX = -Infinity;
    const copy = document.querySelector('.astra-hero-copy'), cr = canvas.getBoundingClientRect();
    if (copy && cr.width) {
      let textRight = 0; const range = document.createRange(), walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) { range.selectNodeContents(walk.currentNode); for (const q of range.getClientRects()) textRight = Math.max(textRight, q.right); }
      for (const el of copy.querySelectorAll('.hero-actions > *')) textRight = Math.max(textRight, el.getBoundingClientRect().right);
      const copyBox = copy.getBoundingClientRect();
      if (copyBox.bottom > cr.top + 40 && textRight > cr.left) {
        const halfW = halfH * camera.aspect;
        wallX = ((textRight + 24 - cr.left) / cr.width * 2 - 1) * halfW;
      }
    }
    const centerX = overlay ? ((sr.left + sr.width / 2 - cr0.left) / cr0.width * 2 - 1) * halfH * camera.aspect : 0;
    anchor.set(Math.max(centerX, wallX + SAFE), stageTopY + 0.25, -0.02);
    // place the clip ~22% down the pass's area
    const clipY = stageTopY - (stageH < 480 ? 0.24 : 0.22) * 2 * stageHalfH;
    segL = (anchor.y - clipY) / (N - 1);
  }

  function place(drop) {
    for (let i = 0; i < N; i++) {
      const p = P[i];
      if (drop && !reduce) { p.x = anchor.x + i * (wallX > -Infinity ? 0.04 : 0.09); p.y = anchor.y + (N - 1 - i) * 0.02 + i * segL * 0.15; }
      else { p.x = anchor.x; p.y = anchor.y - i * segL; }
      p.px = p.x; p.py = p.y;
    }
  }

  layout(); place(true);
  const ro = new ResizeObserver(() => { const old = segL, ax = anchor.x; layout(); if (Math.abs(old - segL) > 1e-3 || Math.abs(ax - anchor.x) > 1e-3) { P[0].x = anchor.x; P[0].y = anchor.y; } });
  ro.observe(stage); if (hero) ro.observe(hero);
  document.fonts?.ready?.then(() => layout());

  const G = -16, DAMP = 0.992, ITER = 22, DT = 1 / 120;
  let dragging = false, target = { x: 0, y: 0 }, grabOff = { x: 0, y: 0 };
  let yaw = 0, yawVel = 0, t = 0, started = reduce, startAt = performance.now() + 350;

  function step() {
    t += DT;
    const end = P[N - 1];
    for (let i = 1; i < N; i++) {
      const p = P[i];
      if (i === N - 1 && dragging) continue;
      const vx = (p.x - p.px) * DAMP, vy = (p.y - p.py) * DAMP;
      p.px = p.x; p.py = p.y;
      let ax = 0;
      if (i === N - 1 && !reduce) ax = (Math.sin(t * 0.8) * 0.5 + Math.sin(t * 2.1) * 0.2);   // gentle breeze
      p.x += vx + ax * DT * DT; p.y += vy + G * DT * DT;
    }
    if (dragging) {
      // keep the target within reach of the lanyard so it never over-stretches
      let tx = target.x - anchor.x, ty = target.y - anchor.y; const reach = segL * (N - 1) * 0.97, dl = Math.hypot(tx, ty);
      if (dl > reach) { tx *= reach / dl; ty *= reach / dl; }
      end.px = end.x; end.py = end.y; end.x += (anchor.x + tx - end.x) * 0.35; end.y += (anchor.y + ty - end.y) * 0.35;
    }
    P[0].x = anchor.x; P[0].y = anchor.y;
    if (!dragging && end.x < wallX + SAFE) { end.x += (wallX + SAFE - end.x) * 0.5; }   // soft wall beside the text
    for (let k = 0; k < ITER; k++) {
      for (let i = 0; i < N - 1; i++) {
        const a = P[i], b = P[i + 1];
        const wa = i === 0 ? 0 : 1, wb = i + 1 === N - 1 ? (dragging ? 0 : 0.35) : 1;
        if (wa + wb === 0) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6;
        const diff = (d - segL) / d / (wa + wb);
        a.x += dx * diff * wa; a.y += dy * diff * wa;
        b.x -= dx * diff * wb; b.y -= dy * diff * wb;
      }
    }
    // twist: driven by sideways motion, springs back to the front
    const evx = (end.x - end.px) / DT;
    yawVel += (-yaw * 2.6 - yawVel * 0.9 + evx * 3) * DT;
    yaw += yawVel * DT;
  }

  function sync() {
    for (let i = 0; i < N; i++) curvePts[i].set(P[i].x, P[i].y, -0.02);
    const end = P[N - 1], prev = P[N - 2];
    hanger.position.set(end.x, end.y, 0);
    hanger.rotation.z = Math.atan2(end.x - prev.x, -(end.y - prev.y));
    badgePivot.rotation.y = yaw;
    badgePivot.rotation.x = THREE.MathUtils.clamp((end.y - end.py) * -1.5, -0.25, 0.25);
    // strap vertices
    let len = 0, last = null;
    const tmp = new THREE.Vector3(), tan = new THREE.Vector3();
    for (let s = 0; s <= SEG; s++) {
      const u = s / SEG;
      curve.getPointAt(u, tmp); curve.getTangentAt(u, tan);
      if (last) len += tmp.distanceTo(last); last = (last || new THREE.Vector3()).copy(tmp);
      const nx = -tan.y, ny = tan.x, nl = Math.hypot(nx, ny) || 1;
      const ox = nx / nl * SW / 2, oy = ny / nl * SW / 2;
      pos.set([tmp.x + ox, tmp.y + oy, tmp.z, tmp.x - ox, tmp.y - oy, tmp.z], s * 6);
      const uu = len / (SW * 16);
      uv.set([uu, 1, uu, 0], s * 4);
    }
    strapGeo.attributes.position.needsUpdate = true; strapGeo.attributes.uv.needsUpdate = true;
    strapGeo.computeVertexNormals();
  }

  // ---------- pointer ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), hit = new THREE.Vector3();
  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(plane, hit) ? hit : null;
  }
  const overBadge = () => ray.intersectObjects([badge, clip], false).length > 0;
  const zone = hero || canvas;
  zone.addEventListener('pointermove', e => {
    const w = toWorld(e); if (!w) return;
    if (dragging) { target.x = w.x + grabOff.x; target.y = w.y + grabOff.y; return; }
    zone.style.cursor = overBadge() ? 'grab' : '';
  });
  zone.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const w = toWorld(e); if (!w || !overBadge()) return;
    e.preventDefault();
    dragging = true; started = true; zone.setPointerCapture(e.pointerId); canvas.classList.add('grabbing'); zone.style.cursor = 'grabbing';
    const end = P[N - 1]; grabOff.x = end.x - w.x; grabOff.y = end.y - w.y; target.x = end.x; target.y = end.y;
    if (hint) hint.style.opacity = '0';
  });
  const release = e => { if (!dragging) return; dragging = false; canvas.classList.remove('grabbing'); zone.style.cursor = ''; try { zone.releasePointerCapture(e.pointerId); } catch (_) {} };
  zone.addEventListener('pointerup', release); zone.addEventListener('pointercancel', release);
  zone.addEventListener('dblclick', e => { if (toWorld(e) && overBadge()) { e.preventDefault(); yawVel += 14; } });

  // ---------- loop ----------
  let visible = true, acc = 0, lastT = performance.now();
  new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(stage);
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    if (!visible || document.hidden) return;
    if (!started && now >= startAt) started = true;
    if (started) { acc += dt; let n = 0; while (acc >= DT && n < 8) { step(); acc -= DT; n++; } if (n === 8) acc = 0; }
    sync();
    renderer.render(scene, camera);
  }
  sync(); requestAnimationFrame(frame);
  window.__badge = { P, get yaw() { return yaw; }, renderer, camera, badge, THREE };
}

boot();
