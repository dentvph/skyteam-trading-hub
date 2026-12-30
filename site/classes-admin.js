// CRM → Member Hub: upload, replace or remove the free 3-minute classes. Owner only (the server checks it too).
(() => {
  const $ = s => document.querySelector(s);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const say = (text, kind = 'info') => { const m = $('#classes-msg'); m.className = `msg ${kind}`; m.textContent = text; };
  const two = n => String(n).padStart(2, '0');
  let owner = false;

  async function call(path, options = {}) {
    const r = await fetch(path, { credentials: 'same-origin', ...options });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }
  async function load() {
    try {
      const me = await call('/api/crm/me'); owner = (me.user || me).role === 'owner'; $('#classes-pick').hidden = !owner;
      const { classes } = await call('/api/classes', { cache: 'no-store' });
      $('#classes-list').replaceChildren(...(classes.length ? classes.map(c => {
        const row = el('p', {}, el('b', { textContent: `Class ${c.number}: ` }), `${c.title} (${(c.bytes / 1e6).toFixed(0)} MB) `);
        if (owner) {
          const x = el('button', { type: 'button', className: 'btn small ghost', textContent: 'Remove' });
          x.addEventListener('click', async () => {
            if (!confirm(`Remove Class ${c.number} from the website? A Facebook post that is still scheduled with it would fail.`)) return;
            try { await call(`/api/crm/classes/${c.number}`, { method: 'DELETE' }); say(`Class ${c.number} is removed.`, 'ok'); load(); } catch (e) { say(e.message, 'error'); }
          });
          row.append(x);
        }
        return row;
      }) : [el('p', { className: 'dim', textContent: owner ? 'No class videos yet, so the section stays hidden on the website.' : 'No class videos yet. Only the owner can upload them.' })]));
    } catch (e) { say(e.message, 'error'); }
  }
  // "SkyTeam-ad-01-Anatomy-of-a-chart.mp4" becomes class 1, "Anatomy of a chart"
  function read(name) {
    const m = /(?:^|[^\d])(\d{1,2})[\s._-]+([^\d].*)\.mp4$/i.exec(name);
    return m && Number(m[1]) ? { n: Number(m[1]), title: m[2].replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) } : null;
  }
  async function look(file) {
    const v = el('video', { muted: true, playsInline: true, preload: 'auto', src: URL.createObjectURL(file) });
    const wait = name => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('slow')), 15000); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); no(new Error('unreadable')); }, { once: true }); });
    try {
      await wait('loadeddata');
      const seeked = wait('seeked'); v.currentTime = Math.min(3, v.duration / 2); await seeked;
      const c = el('canvas', { width: 540, height: Math.round(540 * v.videoHeight / v.videoWidth) });
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      return { seconds: Math.round(v.duration), cover: await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82)) };
    } finally { URL.revokeObjectURL(v.src); }
  }
  $('#classes-file').addEventListener('change', async e => {
    const files = [...e.target.files].sort((a, b) => a.name.localeCompare(b.name)); e.target.value = '';
    if (!files.length) return;
    const bad = files.filter(f => !read(f.name)), good = files.filter(f => read(f.name)), failed = [];
    $('#classes-pick').hidden = true;
    for (const [i, f] of good.entries()) {
      const { n, title } = read(f.name);
      say(`Uploading ${i + 1} of ${good.length}: Class ${n}, ${title}. Keep this page open.`);
      try {
        const { seconds, cover } = await look(f);
        await call(`/api/crm/classes/${two(n)}.mp4?${new URLSearchParams({ title, seconds })}`, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: f });
        if (cover) await call(`/api/crm/classes/${two(n)}.jpg`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: cover });
      } catch (err) { failed.push(`Class ${n}: ${err.message === 'unreadable' ? 'this browser cannot open the video.' : err.message}`); }
    }
    await load();
    const problems = [...failed, ...bad.map(f => `${f.name}: put the class number in the name, like 08-My-title.mp4.`)];
    say(problems.length ? `${good.length - failed.length} uploaded. Not uploaded: ${problems.join(' ')}` : `Done. ${good.length} ${good.length === 1 ? 'class is' : 'classes are'} on the website.`, problems.length ? 'error' : 'ok');
  });
  document.querySelectorAll('[role=tab][data-tab="hub"]').forEach(t => t.addEventListener('click', load));
})();
