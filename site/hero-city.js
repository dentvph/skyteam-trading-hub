// SkyTeam hero: a night city built from candlesticks, with the price line running down its avenue (three.js, MIT).
// It builds itself when the page opens, follows the pointer a little and flies forward as you scroll.
// Pauses off screen and in background tabs, is lighter on phones, and draws one still frame for reduced motion.
// Without WebGL the hero keeps its picture (motion.css).
const hero = document.querySelector('.astra-hero');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (hero) import('/vendor/three.module.min.js').then(build).catch(() => {});

function build(THREE) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); } catch { return; }
  const small = innerWidth < 760;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 1.5 : 1.75));
  renderer.setClearColor(0x050c1c);
  const canvas = renderer.domElement;
  canvas.className = 'hero-city';
  canvas.setAttribute('aria-hidden', 'true');
  hero.prepend(canvas);
  hero.classList.add('has-city');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 160);
  const time = { value: 0 }, grow = { value: still ? 1 : 0 };

  // The same city for everybody.
  let seed = 41;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const towers = [];
  const rows = small ? 20 : 30, lanes = small ? 7 : 11;
  for (let r = 0; r < rows; r++) for (const side of [-1, 1]) for (let l = 0; l < lanes; l++) {
    if (rnd() < 0.24) continue;
    const z = -1.5 - r * 2.7 - rnd() * 1.1, x = side * (3.1 + l * 1.95 + rnd() * 0.8);
    const trend = 0.8 + r / rows * 2.6 + (side > 0 ? 0.7 : 0);                  // the market climbs towards the sunrise
    const h = (0.9 + rnd() * rnd() * 4.6) * trend * (l === 0 ? 0.62 : 1);
    towers.push({ x, z, h, low: 0.1 + rnd() * 0.16, high: 0.68 + rnd() * 0.16, w: 0.62 + rnd() * 0.4, up: rnd() < 0.62 ? 1 : 0, id: rnd() });
  }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const vertex = `
    attribute vec4 info; varying vec2 vUv; varying vec3 vInfo; varying float vDist, vY; varying vec3 vN; varying vec2 vSize;
    uniform float uTime, uGrow;
    void main(){
      vec4 base = instanceMatrix * vec4(0., 0., 0., 1.);
      float t = clamp(uGrow * 2.6 - (-base.z / 90.) * 1.4 - info.y * .35, 0., 1.);
      t = 1. - pow(1. - t, 4.);
      float live = 1. + .07 * sin(uTime * (.5 + info.y) + info.y * 40.);
      vec4 p = instanceMatrix * vec4(position, 1.);
      p.y *= t * live;
      vY = p.y; vUv = uv; vInfo = info.xyz; vN = normal;
      vSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
      vec4 mv = modelViewMatrix * p; vDist = -mv.z; gl_Position = projectionMatrix * mv;
    }`;
  const fragment = `
    varying vec2 vUv; varying vec3 vInfo; varying float vDist, vY; varying vec3 vN; varying vec2 vSize;
    uniform float uTime, uDim;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
    void main(){
      vec3 tone = mix(vec3(1., .30, .36), vec3(.16, .85, .66), vInfo.x);
      vec3 c;
      if (vInfo.z > .5) c = mix(tone, vec3(.78, .88, 1.), .55) * .55;                       // wick
      else {
        vec2 px = vec2(min(vUv.x, 1. - vUv.x) * vSize.x, min(vUv.y, 1. - vUv.y) * vSize.y);
        float edge = 1. - smoothstep(.0, .055, min(px.x, px.y));
        float lit = .16 + .30 * vUv.y + .10 * abs(vN.x);
        vec2 cell = vec2(floor(vUv.x * 5.), floor(vUv.y * vSize.y * 3.4)), in_ = fract(vec2(vUv.x * 5., vUv.y * vSize.y * 3.4));
        float on = step(.60, hash(cell + vInfo.y * 91.)) * step(.2, in_.x) * step(in_.x, .8) * step(.3, in_.y) * step(in_.y, .72);
        on *= .65 + .35 * sin(uTime * .7 + hash(cell) * 30.);
        if (abs(vN.y) > .5) on = 0.;
        c = mix(vec3(.012, .035, .085), tone, .10 + .16 * vUv.y) * (.8 + .5 * abs(vN.x)) + tone * edge * .85 + mix(tone, vec3(1., .80, .42), .72) * on * .62;
      }
      float fog = 1. - exp(-vDist * .021);
      vec3 haze = mix(vec3(.020, .055, .125), vec3(.42, .27, .13), smoothstep(30., 90., vDist) * .8);
      c = mix(c, haze, clamp(fog, 0., 1.));
      gl_FragColor = vec4(c * uDim, 1.);
    }`;
  const uniforms = dim => ({ uTime: time, uGrow: grow, uDim: { value: dim } });
  function city(dim) {
    const mesh = new THREE.InstancedMesh(box.clone(), new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: uniforms(dim), side: THREE.DoubleSide }), towers.length * 2);
    const info = new Float32Array(towers.length * 8), m = new THREE.Matrix4();
    towers.forEach((t, i) => {
      const body = t.h * (t.high - t.low);
      mesh.setMatrixAt(i * 2, m.makeScale(t.w, body, t.w).setPosition(t.x, t.h * t.low, t.z)); info.set([t.up, t.id, 0, 0], i * 8);
      mesh.setMatrixAt(i * 2 + 1, m.makeScale(0.05, t.h, 0.05).setPosition(t.x, 0, t.z)); info.set([t.up, t.id, 1, 0], i * 8 + 4);
    });
    mesh.geometry.setAttribute('info', new THREE.InstancedBufferAttribute(info, 4));
    mesh.frustumCulled = false;
    return mesh;
  }
  scene.add(city(1));
  const mirror = new THREE.Group(); mirror.scale.y = -1; mirror.add(city(0.34)); scene.add(mirror);            // wet street

  // Street: dark glass that lets the reflection through, with a fine grid.
  const street = new THREE.Mesh(new THREE.PlaneGeometry(120, 130).rotateX(-Math.PI / 2).translate(0, 0, -50), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: 'varying vec3 p; varying float d; void main(){ p = position; vec4 m = modelViewMatrix * vec4(position, 1.); d = -m.z; gl_Position = projectionMatrix * m; }',
    fragmentShader: `varying vec3 p; varying float d;
      void main(){ vec2 g = abs(fract(p.xz / 2.7) - .5); float l = (1. - smoothstep(.0, .02 + d * .0012, .5 - max(g.x, g.y))) * exp(-d * .06);
        gl_FragColor = vec4(mix(vec3(.012, .032, .075), vec3(.16, .40, .78), l * .5), .60 + l * .2); 
      }`,
  }));
  street.renderOrder = 1; scene.add(street);

  // The price line, from your feet to the horizon. A pulse of light travels along it.
  const points = [];
  for (let i = 0; i <= 46; i++) { const k = i / 46; points.push(new THREE.Vector3(Math.sin(k * 8) * 1.3 * (1 - k * 0.5) + k * 4.2, 0.45 + k * k * 3.4 + Math.sin(k * 26) * 0.34, 5 - k * 82)); }
  const path = new THREE.CatmullRomCurve3(points);
  const lineShader = (alpha, soft) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uGrow: grow },
    vertexShader: 'varying vec2 vUv; varying vec3 n, e; void main(){ vUv = uv; vec4 m = modelViewMatrix * vec4(position, 1.); n = normalize(normalMatrix * normal); e = normalize(-m.xyz); gl_Position = projectionMatrix * m; }',
    fragmentShader: `varying vec2 vUv; varying vec3 n, e; uniform float uTime, uGrow;
      void main(){ float k = vUv.x; if (k > uGrow * 1.15) discard; float pulse = exp(-80. * pow(fract(k - uTime * .10) - .5, 2.)) + exp(-80. * pow(fract(k - uTime * .10 + .5) - .5, 2.));
        vec3 c = mix(vec3(.25, .62, 1.), vec3(1., .76, .30), smoothstep(.12, .85, k)); float a = ${soft ? 'pow(max(dot(n, e), 0.), 3.)' : '1.'};
        gl_FragColor = vec4(c * (.75 + pulse * 1.7), a * ${alpha} * (.7 + pulse * .6)); 
      }`,
  });
  const line = new THREE.Mesh(new THREE.TubeGeometry(path, 260, 0.035, 6), lineShader('1.', false));
  const glow = new THREE.Mesh(new THREE.TubeGeometry(path, 200, 0.24, 8), lineShader('.20', true));
  line.renderOrder = glow.renderOrder = 3; scene.add(line, glow);

  // First light behind the city.
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(420, 200), new THREE.ShaderMaterial({
    depthWrite: false, uniforms: { uTime: time, uGrow: grow }, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 v; uniform float uTime, uGrow; float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      void main(){ float y = (v.y - .5) * 2., x = (v.x - .5) * 5.8; vec3 c = mix(vec3(.030, .080, .175), vec3(.012, .026, .066), smoothstep(0., .34, y));
        float d = length(vec2(x * .8, y * 4.6)); c += vec3(1., .58, .16) * exp(-d * 2.6) * 1.05 * uGrow; c += vec3(1., .84, .52) * exp(-d * 9.) * uGrow; c += vec3(.10, .34, .78) * exp(-length(vec2(x * .42, y * 3.6)) * 2.4) * .55 * uGrow;
        vec2 q = v * vec2(300., 142.), g = floor(q); float s = step(.985, hash(g)) * smoothstep(.10, .3, y) * smoothstep(.16, .0, length(fract(q) - .5)); c += s * (.5 + .4 * sin(uTime * 1.3 + hash(g + 3.) * 40.));
        gl_FragColor = vec4(c, 1.); 
      }`,
  }));
  sky.position.set(6, 0, -92); sky.renderOrder = -1; scene.add(sky);

  const at = { x: 0, y: 0, tx: 0, ty: 0 };
  let w = 0, h = 0, seen = true, raf = 0, last = 0, scroll = 0;
  const place = () => {
    const wide = w > 820, s = scroll;
    camera.position.set((wide ? -1.1 : 0) + at.x * 0.55, 2.0 + s * 5.5 - at.y * 0.35, 9.5 - s * 17);
    camera.lookAt((wide ? -4.2 : 0.6) + at.x * 1.4, (wide ? 3.3 : 5.6) + s * 1.2 - at.y * 0.6, -24 - s * 14);
  };
  const size = () => {
    const r = hero.getBoundingClientRect(); w = r.width; h = r.height;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w > 820 ? 48 : 62; camera.updateProjectionMatrix();
    if (still || !raf) { place(); renderer.render(scene, camera); }
  };
  const read = () => { scroll = Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / Math.max(1, h))); };
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
    time.value += dt; grow.value = Math.min(1, grow.value + dt / 2.6);
    at.x += (at.tx - at.x) * 0.045; at.y += (at.ty - at.y) * 0.045;
    read(); place(); renderer.render(scene, camera);
  }
  const run = () => { const on = seen && !document.hidden && !still && !hero.closest('[hidden]'); if (on && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); } else if (!on && raf) { cancelAnimationFrame(raf); raf = 0; } };
  new ResizeObserver(() => { if (hero.offsetHeight) size(); run(); }).observe(hero);
  new IntersectionObserver(e => { seen = e[0].isIntersecting; run(); }).observe(hero);
  document.addEventListener('visibilitychange', run);
  if (matchMedia('(pointer: fine)').matches) hero.addEventListener('pointermove', e => { at.tx = e.clientX / innerWidth * 2 - 1; at.ty = e.clientY / innerHeight * 2 - 1; });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; canvas.remove(); hero.classList.remove('has-city'); });
  if (hero.offsetHeight) { size(); run(); }
}
