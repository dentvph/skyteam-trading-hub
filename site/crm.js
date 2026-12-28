(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children.filter(c => c != null)); return n; };
  const when = iso => iso ? new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto' }).format(new Date(iso)) : '';

  async function api(path, options = {}) {
    const init = { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'content-type': 'application/json' } : {}) } };
    if (init.body && typeof init.body !== 'string') init.body = JSON.stringify(init.body);
    const r = await fetch(path, init);
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
    if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }
  function busy(button, label) { const old = button.textContent; button.disabled = true; button.textContent = label; return () => { button.disabled = false; button.textContent = old; }; }
  const say = (node, text, kind = 'error') => { node.className = `msg ${kind}`; node.textContent = text; };
  let user = null;
  const canEdit = () => user && ['owner', 'manager'].includes(user.role);
  const isOwner = () => user && user.role === 'owner';

  // ---------- Sign-in ----------
  let challenge = null;
  function showLogin() { $('#app-view').hidden = true; $('#logout').hidden = true; $('#who').textContent = ''; $('#login-view').hidden = false; }
  $('#email-form').addEventListener('submit', async e => {
    e.preventDefault();
    const done = busy($('#email-submit'), 'Sending…');
    say($('#login-msg'), '');
    try {
      const res = await api('/api/crm/auth/request', { method: 'POST', body: { email: new FormData(e.target).get('email') } });
      challenge = res.challenge;
      $('#email-form').hidden = true; $('#code-form').hidden = false;
      say($('#code-info'), 'If this email has team access, a 6-digit code is on its way. Check spam too.', 'info');
      if (res.devCode) say($('#code-msg'), `Test mode code: ${res.devCode}`, 'ok');
      $('#code-form [name=code]').focus();
    } catch (err) { say($('#login-msg'), err.message); } finally { done(); }
  });
  $('#code-form').addEventListener('submit', async e => {
    e.preventDefault();
    const done = busy($('#code-submit'), 'Checking…');
    try { await api('/api/crm/auth/verify', { method: 'POST', body: { challenge, code: new FormData(e.target).get('code') } }); await boot(); }
    catch (err) { say($('#code-msg'), err.message); } finally { done(); }
  });
  $('#code-restart').addEventListener('click', () => { challenge = null; $('#code-form').reset(); say($('#code-msg'), ''); $('#code-form').hidden = true; $('#email-form').hidden = false; });
  $('#logout').addEventListener('click', async () => { await api('/api/crm/logout', { method: 'POST' }).catch(() => {}); location.reload(); });

  // ---------- Tabs ----------
  function showTab(name) {
    $$('[role=tab]').forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    $$('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== name; });
    ({ leads: loadLeads, members: loadMembers, team: () => { loadTeam(); loadCoachesAdmin(); }, hub: () => { loadLive(); loadBen(); loadLinks(); loadPlansHook(); } })[name]();
  }
  $$('[role=tab]').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));

  // ---------- Contacts ----------
  const STAGES = ['new', 'contacted', 'registered', 'joined', 'archived'];
  let searchTimer;
  $('#lead-q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadLeads, 300); });
  $('#lead-status').addEventListener('change', loadLeads);
  let leadKind = '';
  function leadQuery() { const p = new URLSearchParams(); if ($('#lead-q').value.trim()) p.set('q', $('#lead-q').value.trim()); if ($('#lead-status').value) p.set('status', $('#lead-status').value); if (leadKind) p.set('kind', leadKind); return p.toString(); }
  // Prospects (registered on the site, not an approved member yet) vs Members (approved, same email).
  $$('#lead-kind button').forEach(b => b.addEventListener('click', () => {
    leadKind = b.dataset.kind;
    $$('#lead-kind button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    loadLeads();
  }));

  async function loadLeads() {
    const body = $('#lead-rows');
    try {
      const data = await api(`/api/crm/leads?${leadQuery()}`);
      $('#export').href = `/api/crm/leads.csv?${leadQuery()}`;
      $('#lead-stats').replaceChildren(...STAGES.map(s => el('span', { textContent: `${s[0].toUpperCase() + s.slice(1)}: ${data.counts[s] || 0}` })));
      $('#lead-more').hidden = !data.more;
      $('#n-prospects').textContent = data.prospects ?? ''; $('#n-members').textContent = data.members ?? '';
      body.replaceChildren();
      if (!data.leads.length) body.append(el('tr', {}, el('td', { colSpan: 5, className: 'empty', textContent: leadKind === 'members'
        ? 'No website-form contacts have become members yet. Approved members are listed in the Member requests tab.'
        : 'No contacts match. Website form sign-ups appear here; member access requests are in the Member requests tab.' })));
      for (const l of data.leads) {
        const row = el('tr', { style: 'cursor:pointer' },
          el('td', {}, el('b', { textContent: l.name }), l.is_member ? el('span', { className: 'pill approved', textContent: 'member', title: 'An approved member uses this email' }) : el('span', { className: 'pill prospect', textContent: 'prospect' }), el('small', { textContent: l.email }), el('small', { textContent: l.phone })),
          el('td', { textContent: [l.city, l.country].filter(Boolean).join(', ') }),
          el('td', {}, el('small', { textContent: `Email ${l.email_opt_in ? 'yes' : 'no'} · SMS ${l.sms_opt_in ? 'yes' : 'no'}` })),
          el('td', {}, el('span', { className: `pill ${l.status}`, textContent: l.status })),
          el('td', {}, el('small', { textContent: when(l.created_at) }), el('small', { textContent: l.source || '' })));
        row.addEventListener('click', () => toggleLead(row, l));
        body.append(row);
      }
    } catch (err) { body.replaceChildren(el('tr', {}, el('td', { colSpan: 5 }, el('p', { className: 'msg error', textContent: err.message })))); }
  }
  function toggleLead(row, l) {
    const next = row.nextElementSibling;
    if (next && next.classList.contains('editor')) { next.remove(); row.classList.remove('open'); return; }
    row.classList.add('open');
    const select = el('select', {}, ...STAGES.map(s => el('option', { value: s, textContent: s[0].toUpperCase() + s.slice(1), selected: s === l.status })));
    const notes = el('textarea', { value: l.notes || '', maxLength: 4000, placeholder: 'Private notes' });
    const msg = el('div', { className: 'msg' });
    const save = el('button', { className: 'btn small', textContent: 'Save' });
    const editable = canEdit();
    select.disabled = notes.disabled = save.disabled = !editable;
    save.addEventListener('click', async () => {
      const done = busy(save, 'Saving…');
      try { await api(`/api/crm/leads/${l.id}`, { method: 'PATCH', body: { status: select.value, notes: notes.value } }); done(); loadLeads(); }
      catch (err) { done(); say(msg, err.message); }
    });
    const actions = el('div', {}, save);
    if (isOwner()) {
      const del = el('button', { className: 'btn small danger', textContent: 'Delete' });
      del.addEventListener('click', async () => {
        if (!confirm(`Permanently delete ${l.name}'s record? This cannot be undone.`)) return;
        try { await api(`/api/crm/leads/${l.id}`, { method: 'DELETE' }); loadLeads(); } catch (err) { say(msg, err.message); }
      });
      actions.append(' ', del);
    }
    // Any contact who isn't a member yet can be given member access once you have their ACCM UID.
    const approve = editable && !l.is_member
      ? el('div', { className: 'approve-wrap' }, el('b', { textContent: l.source === REVIEW_SOURCE ? 'Member access request' : 'Give member access' }),
          approveForm(l, () => { loadLeads(); })) : null;
    row.after(el('tr', { className: 'editor open' }, el('td', { colSpan: 5 }, msg, approve,
      el('div', { className: 'rowedit' }, el('label', {}, 'Stage', select), el('label', {}, 'Notes', notes), actions))));
  }

  // ---------- Members ----------
  $('#member-status').addEventListener('change', loadMembers);
  $('#add-member-toggle').addEventListener('click', () => { $('#add-member').hidden = !$('#add-member').hidden; });
  $('#add-member').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, msg = form.querySelector('.msg');
    const done = busy(form.querySelector('button'), 'Adding…');
    try { const r = await api('/api/crm/members', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); form.reset(); say(msg, r.emailed ? 'Member added and approved. Welcome email sent.' : 'Member added and approved.', 'ok'); loadMembers(); }
    catch (err) { say(msg, err.message); } finally { done(); }
  });
  async function loadMembers() {
    const body = $('#member-rows');
    try {
      const status = $('#member-status').value;
      const { members, reviews = [], betaCount = 0, betaLimit = 10 } = await api(`/api/crm/members${status ? `?status=${status}` : ''}`);
      $('#beta-count').textContent = `⭐ Premium Beta: ${betaCount} / ${betaLimit} seats used`;
      const pending = members.filter(m => m.status === 'pending').length;
      if (!status) $('#pending-badge').textContent = pending + reviews.length ? `(${pending + reviews.length})` : '';
      renderReviews(reviews);
      body.replaceChildren();
      if (!members.length) body.append(el('tr', {}, el('td', { colSpan: 5, className: 'empty', textContent: status === 'beta' ? 'No beta testers yet. Use ⭐ Add to beta on an approved member.' : status === 'vip' ? 'No VIP members yet. Use 👑 Make VIP on an approved member.' : status === 'new' ? 'No new requests in the last 7 days.' : 'No member requests yet.' })));
      for (const m of members) {
        const actions = el('td');
        if (canEdit()) {
          const act = (action, label, cls) => {
            const b = el('button', { className: `btn small ${cls}`, textContent: label });
            b.addEventListener('click', async () => {
              const note = action === 'approve' ? '' : prompt(`Optional note for ${action === 'reject' ? 'rejecting' : 'revoking'} ${m.name}:`, '');
              if (note === null) return;
              if (action !== 'approve' && !confirm(`${label} ${m.name}? ${action === 'revoke' ? 'They will be signed out immediately.' : ''}`)) return;
              try { await api(`/api/crm/members/${m.id}`, { method: 'POST', body: { action, note } }); loadMembers(); } catch (err) { alert(err.message); }
            });
            return b;
          };
          if (m.status !== 'approved') actions.append(act('approve', 'Approve', 'ok'), ' ');
          if (m.status === 'pending') actions.append(act('reject', 'Reject', 'danger'));
          if (m.status === 'approved') actions.append(act('revoke', 'Revoke', 'danger'));
        }
        if (isOwner() && m.status === 'approved') {
          const b = el('button', { className: `btn small ${m.beta ? 'ghost' : 'ok'}`, textContent: m.beta ? 'Remove from beta' : '⭐ Add to beta' });
          b.addEventListener('click', async () => {
            if (m.beta && !confirm(`Remove ${m.name} from the Premium Beta?`)) return;
            try { await api(`/api/crm/members/${m.id}/beta`, { method: 'POST', body: { on: !m.beta } }); loadMembers(); } catch (err) { alert(err.message); }
          });
          actions.append(' ', b);
          const v = el('button', { className: `btn small ${m.vip ? 'ghost' : 'ok'}`, textContent: m.vip ? 'Remove VIP' : '👑 Make VIP' });
          v.addEventListener('click', async () => {
            if (m.vip && !confirm(`Remove VIP from ${m.name}? Lolo Ben's Masterclass closes for them at once.`)) return;
            try { await api(`/api/crm/members/${m.id}/vip`, { method: 'POST', body: { on: !m.vip } }); loadMembers(); } catch (err) { alert(err.message); }
          });
          actions.append(' ', v);
          const c = el('button', { className: `btn small ${m.coach ? 'ghost' : 'ok'}`, textContent: m.coach ? 'Remove coach' : '🎙 Make coach' });
          c.addEventListener('click', async () => {
            if (m.coach && !confirm(`Remove ${m.name} as a coach? Their coach page and posts are hidden (not deleted).`)) return;
            try { await api(`/api/crm/members/${m.id}/coach`, { method: 'POST', body: { on: !m.coach } }); loadMembers(); if (typeof loadCoachesAdmin === 'function') loadCoachesAdmin(); } catch (err) { alert(err.message); }
          });
          actions.append(' ', c);
        }
        body.append(el('tr', {},
          el('td', {}, el('b', { textContent: m.name }), el('small', { textContent: m.email }), m.admin_note ? el('small', { textContent: `Note: ${m.admin_note}` }) : null),
          el('td', { textContent: m.vt_uid }),
          el('td', {}, el('span', { className: `pill ${m.status}`, textContent: m.status }), m.beta ? el('span', { className: 'pill beta', textContent: '⭐ beta' }) : null, m.vip ? el('span', { className: 'pill beta', textContent: '👑 VIP' }) : null, m.coach ? el('span', { className: 'pill beta', textContent: '🎙 coach' }) : null, m.reviewed_by ? el('small', { textContent: `by ${m.reviewed_by}` }) : null),
          el('td', {}, el('small', { textContent: when(m.created_at) })),
          actions));
      }
    } catch (err) { body.replaceChildren(el('tr', {}, el('td', { colSpan: 5 }, el('p', { className: 'msg error', textContent: err.message })))); }
  }

  // Requests that clashed with an existing member (same email or same UID). They can't be approved from
  // here as-is: fix the member record or add them with the right details, then mark the request done.
  function renderReviews(reviews) {
    const box = $('#review-box');
    box.hidden = !reviews.length;
    box.replaceChildren();
    if (!reviews.length) return;
    box.append(el('h3', { textContent: `⚠ ${reviews.length} request${reviews.length > 1 ? 's' : ''} need${reviews.length > 1 ? '' : 's'} a manual check` }),
      el('p', { className: 'dim', textContent: 'The email or UID is already on another member. Check the UID, then Approve (it becomes a member) or Dismiss.' }));
    for (const r of reviews) {
      const row = el('div', { className: 'review-row' },
        el('div', {}, el('b', { textContent: r.name }), el('small', { textContent: r.email }), el('small', { textContent: r.notes || '' }), el('small', { textContent: when(r.created_at) })));
      box.append(row);
      if (canEdit()) {
        const approve = el('button', { className: 'btn small ok', textContent: 'Approve…' });
        const dismiss = el('button', { className: 'btn small ghost', textContent: 'Dismiss', title: 'Not a member: archive this request' });
        approve.addEventListener('click', () => { if (!row.nextElementSibling?.classList.contains('approve-form')) row.after(approveForm(r, () => { loadMembers(); })); });
        dismiss.addEventListener('click', async () => {
          if (!confirm(`Dismiss ${r.name}'s request? It stays in Contacts as Archived and you can still approve it from there.`)) return;
          try { await api(`/api/crm/leads/${r.id}`, { method: 'PATCH', body: { status: 'archived', notes: `${r.notes || ''} [Dismissed]` } }); loadMembers(); } catch (err) { alert(err.message); }
        });
        row.append(el('div', { className: 'review-actions' }, approve, ' ', dismiss));
      }
    }
  }

  // Approve a "needs review" access request: confirm or correct the UID, then it becomes an approved member.
  const REVIEW_SOURCE = 'Member access request (needs review)';
  const submittedUid = notes => ((notes || '').match(/Submitted UID: ([A-Za-z0-9-]+)/) || [])[1] || '';
  function approveForm(l, onDone) {
    const uid = el('input', { value: submittedUid(l.notes), placeholder: 'ACCM UID', maxLength: 64 });
    const msg = el('div', { className: 'msg', role: 'alert' });
    const go = el('button', { className: 'btn small ok', textContent: 'Approve as member' });
    go.addEventListener('click', async e => {
      e.stopPropagation();
      const done = busy(go, 'Approving…');
      try { await api(`/api/crm/leads/${l.id}/approve`, { method: 'POST', body: { uid: uid.value.trim() } }); done(); onDone(); }
      catch (err) { done(); say(msg, err.message); }
    });
    return el('div', { className: 'approve-form', onclick: e => e.stopPropagation() },
      el('small', { textContent: submittedUid(l.notes)
        ? 'Check the UID against ACCM (fix it if they typed it wrong), then approve. They can sign in to the Member Hub right away.'
        : 'Enter their ACCM UID (check it in your ACCM referral list), then approve. They sign in to the Member Hub with this email and a code.' }),
      el('div', { className: 'approve-row' }, uid, go), msg);
  }

  // ---------- Member Hub settings: live trading room ----------
  async function loadLive() {
    const f = $('#live-form');
    try {
      const s = await api('/api/crm/live');
      f.zoomUrl.value = s.zoomUrl; f.note.value = s.note;
      $('#live-updated').textContent = s.updatedAt ? `Last saved ${when(s.updatedAt)} by ${s.updatedBy}` : 'Not set yet';
    } catch (err) { say($('#live-msg'), err.message); }
  }
  $('#live-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, done = busy($('#live-save'), 'Saving…');
    try {
      const r = await api('/api/crm/live', { method: 'PUT', body: { zoomUrl: f.zoomUrl.value, note: f.note.value } });
      f.zoomUrl.value = r.zoomUrl; say($('#live-msg'), r.zoomUrl ? 'Saved. Members see the Join button now.' : 'Saved. The live room is hidden.', 'ok'); loadLive();
    } catch (err) { say($('#live-msg'), err.message); }
    finally { done(); }
  });

  // ---------- Member Hub settings: Lolo Ben's Masterclass (VIP) ----------
  async function loadBen() {
    $('#ben-upload').hidden = !isOwner();
    try {
      const { classes, vips } = await api('/api/crm/lolo-ben');
      $('#ben-state').textContent = `${classes.length ? `${classes.length} classes uploaded, last ${when(classes.map(c => c.updated_at).sort().pop())}` : 'No classes uploaded yet, so members do not see the tab'}. ${vips} VIP ${vips === 1 ? 'member' : 'members'}.${isOwner() ? '' : ' Only the owner can upload.'}`;
    } catch (err) { $('#ben-state').textContent = err.message; }
  }
  $('#ben-file').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    const msg = $('#ben-msg');
    try {
      let data; try { data = JSON.parse(await file.text()); } catch { throw new Error('That is not the Lolo Ben class file.'); }
      if (data.kind !== 'lolo-ben-vip' || !Array.isArray(data.classes) || !data.classes.length) throw new Error('That is not the Lolo Ben class file.');
      for (const [i, c] of data.classes.entries()) { say(msg, `Uploading class ${i + 1} of ${data.classes.length}…`, 'info'); await api(`/api/crm/lolo-ben/${i + 1}`, { method: 'PUT', body: c }); }
      say(msg, `Done. ${data.classes.length} classes are ready. Now make members VIP in Member requests.`, 'ok');
    } catch (err) { say(msg, `${err.message} You can upload the file again; nothing is doubled.`); }
    loadBen();
  });

  // ---------- Member Hub settings: ACCM dashboard links ----------
  async function loadLinks() {
    const f = $('#links-form');
    try {
      const s = await api('/api/crm/links');
      f.links.value = s.links.map(l => [l.title, l.url, l.note].filter(Boolean).join(' | ')).join('\n');
      $('#links-updated').textContent = s.updatedAt ? `Last saved ${when(s.updatedAt)} by ${s.updatedBy}` : 'Not set yet';
    } catch (err) { say($('#links-msg'), err.message); }
  }
  $('#links-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, done = busy($('#links-save'), 'Saving…');
    const links = f.links.value.split('\n').map(s => s.trim()).filter(Boolean).map(line => {
      const [title = '', url = '', ...rest] = line.split('|').map(s => s.trim());
      return /^https?:/i.test(title) && !url ? { title: '', url: title, note: '' } : { title, url, note: rest.join(' | ') };
    });
    try {
      const r = await api('/api/crm/links', { method: 'PUT', body: { links } });
      say($('#links-msg'), `Saved ${r.links.length} link${r.links.length === 1 ? '' : 's'}. Members see them in Member Hub → ACCM dashboard.`, 'ok'); loadLinks();
    } catch (err) { say($('#links-msg'), err.message); }
    finally { done(); }
  });

  // ---------- Member Hub settings: session plans webhook (owner) ----------
  async function loadPlansHook() {
    try { $('#plans-url').value = (await api('/api/crm/plans/webhook')).url; say($('#plans-msg'), '', 'ok'); }
    catch (err) { $('#plans-url').value = ''; say($('#plans-msg'), /role/i.test(err.message) ? 'Only the owner can see the webhook address.' : err.message); }
  }
  $('#plans-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#plans-url').value); say($('#plans-msg'), 'Copied. Paste it into the TradingView alert → Webhook URL.', 'ok'); }
    catch { $('#plans-url').select(); say($('#plans-msg'), 'Select the address and copy it.', 'info'); }
  });
  $('#plans-rotate').addEventListener('click', async () => {
    if (!confirm('Make a new address? The old one stops working, so you must update every TradingView alert.')) return;
    try { $('#plans-url').value = (await api('/api/crm/plans/webhook', { method: 'POST' })).url; say($('#plans-msg'), 'New address made. Update your TradingView alerts.', 'ok'); }
    catch (err) { say($('#plans-msg'), err.message); }
  });

  // ---------- Post a session plan by hand ----------
  const ROLE_OPTS = [['trigger', 'Sweep / trigger (IF)'], ['tp', 'Target (TP)'], ['sl', 'Stop loss'], ['entry', 'Entry'], ['poi-top', 'Zone top'], ['poi-bottom', 'Zone bottom'], ['pool', 'Liquidity (open)'], ['taken', 'Liquidity (taken)']];
  function levelRow(l = {}) {
    const row = el('div', { className: 'plan-level' });
    const label = el('input', { name: 'lv-label', placeholder: 'TP1', maxLength: 40, value: l.label || '' });
    const price = el('input', { name: 'lv-price', placeholder: '3777.96', inputMode: 'decimal', value: l.price || '' });
    const role = el('select', { name: 'lv-role' }, ...ROLE_OPTS.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === (l.role || 'tp') })));
    const x = el('button', { type: 'button', className: 'link', textContent: 'Remove' });
    x.addEventListener('click', () => { row.remove(); drawPlanPreview(); });
    row.append(label, price, role, x); return row;
  }
  const num = v => Number(String(v || '').replace(/,/g, ''));
  function planFromForm() {
    const f = $('#plan-form');
    const levels = $$('.plan-level', f).map(r => ({ label: $('[name=lv-label]', r).value.trim(), price: num($('[name=lv-price]', r).value), role: $('[name=lv-role]', r).value }))
      .filter(l => l.price > 0);
    return { kind: f.kind.value, symbol: f.symbol.value.trim().toUpperCase(), side: f.side.value, grade: f.grade.value, price: num(f.price.value), text: f.text.value, levels };
  }
  function drawPlanPreview() {
    const box = $('#plan-preview'), plan = planFromForm();
    const svg = plan.price > 0 ? SkyFeed.levelMap(plan, box.clientWidth || 640, 'Plan preview') : null;
    box.replaceChildren(...(svg ? [svg] : []));
  }
  function planTemplate() {
    const p = planFromForm(), f = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const names = { ny: 'NY plan (killzone 8:30 AM)', london: 'London plan (killzone 2 AM)', asia: 'Asia plan (killzone 8 PM)', daily: 'Daily (5 PM close)' };
    const by = r => p.levels.filter(l => l.role === r);
    const trig = by('trigger'), tps = by('tp'), sl = by('sl');
    const lines = [`SKY TEAM | ${p.symbol} | ${names[p.kind]}`, `Price now: ${f(p.price)}`, ''];
    const buyT = trig.filter(l => l.price < p.price).sort((a, b) => b.price - a.price)[0];
    const sellT = trig.filter(l => l.price > p.price).sort((a, b) => a.price - b.price)[0];
    if (buyT && p.side !== 'sell') {
      const t = tps.filter(l => l.price > p.price).sort((a, b) => a.price - b.price), s1 = sl.filter(l => l.price < p.price);
      lines.push(`BUY${p.grade && p.side === 'buy' ? ` (${p.grade})` : ''}: IF price sweeps ${f(buyT.price)} AND 1m/5m MSS up → BUY`, '     SL below the sweep wick' + (s1.length ? ` (${f(Math.max(...s1.map(l => l.price)))})` : ''), `     ${t.map((l, i) => `TP${i + 1} ${f(l.price)}`).join(' · ')}`, '');
    }
    if (sellT && p.side !== 'buy') {
      const t = tps.filter(l => l.price < p.price).sort((a, b) => b.price - a.price), s2 = sl.filter(l => l.price > p.price);
      lines.push(`SELL${p.grade && p.side === 'sell' ? ` (${p.grade})` : ''}: IF price sweeps ${f(sellT.price)}, closes back AND 1m/5m MSS down → SELL`, '     SL above the sweep wick' + (s2.length ? ` (${f(Math.min(...s2.map(l => l.price)))})` : ''), `     ${t.map((l, i) => `TP${i + 1} ${f(l.price)}`).join(' · ')}`, '');
    }
    lines.push('NO TRADE: neither trigger prints, or inside a news window.');
    $('#plan-form').text.value = lines.join('\n');
  }
  $('#plan-levels').append(levelRow({ label: 'Sweep', role: 'trigger' }), levelRow({ label: 'TP1', role: 'tp' }), levelRow({ label: 'SL', role: 'sl' }));
  $('#plan-add-level').addEventListener('click', () => { $('#plan-levels').append(levelRow()); });
  $('#plan-form').addEventListener('input', drawPlanPreview);
  $('#plan-template').addEventListener('click', () => { planTemplate(); drawPlanPreview(); });
  $('#plan-form').addEventListener('submit', async e => {
    e.preventDefault(); const done = busy($('#plan-post'), 'Posting…');
    try { await api('/api/crm/plans', { method: 'POST', body: planFromForm() }); say($('#plan-msg'), 'Posted. Members see it now in Member Hub → Session plans.', 'ok'); }
    catch (err) { say($('#plan-msg'), err.message); } finally { done(); }
  });

  // ---------- Import contacts from CSV (owner) ----------
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(v => v.trim()));
  }
  const HEAD = { name: /^(full ?)?name$/, email: /e-?mail/, phone: /phone|mobile|number/, country: /country/, city: /city|town/,
    created_at: /created|date|submitted|received|time/, source: /source/, notes: /note/, email_opt_in: /email.?opt/, sms_opt_in: /sms.?opt/ };
  $('#import-file').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    const box = $('#import-box'); box.hidden = false; box.replaceChildren();
    const table = parseCsv(await file.text());
    if (table.length < 2) { box.append(el('p', { className: 'msg error', textContent: 'That file has no rows.' })); return; }
    const head = table[0].map(h => h.trim().toLowerCase());
    const map = {};
    for (const [k, re] of Object.entries(HEAD)) { const i = head.findIndex((h, j) => re.test(h) && !Object.values(map).includes(j)); if (i >= 0) map[k] = i; }
    if (map.email == null || map.name == null) { box.append(el('p', { className: 'msg error', textContent: 'The file needs a "name" and an "email" column.' })); return; }
    const rows = table.slice(1).map(r => Object.fromEntries(Object.entries(map).map(([k, i]) => [k, (r[i] || '').trim()])));
    const msg = el('div', { className: 'msg', role: 'alert' });
    const go = el('button', { className: 'btn small ok', textContent: `Import ${rows.length} contact${rows.length === 1 ? '' : 's'}` });
    const cancel = el('button', { className: 'btn small ghost', textContent: 'Cancel' });
    cancel.addEventListener('click', () => { box.hidden = true; });
    go.addEventListener('click', async () => {
      const done = busy(go, 'Importing…');
      try {
        const r = await api('/api/crm/leads/import', { method: 'POST', body: { rows, source: 'old-site' } });
        done(); go.remove(); cancel.textContent = 'Close';
        say(msg, `Added ${r.added}. Skipped ${r.skipped.length} already in Contacts${r.errors.length ? `. ${r.errors.length} row(s) couldn't be read: ${r.errors.slice(0, 5).join('; ')}` : ''}.`, r.errors.length ? 'error' : 'ok');
        loadLeads();
      } catch (err) { done(); say(msg, err.message); }
    });
    box.append(el('h3', { textContent: `Import ${file.name}` }),
      el('p', { className: 'dim', textContent: `${rows.length} rows found. Columns used: ${Object.keys(map).join(', ')}. Anyone already in Contacts with the same email is skipped, so nobody is added twice.` }),
      el('div', { className: 'import-preview' }, ...rows.slice(0, 5).map(r => el('small', { textContent: `${r.name} · ${r.email}${r.city ? ' · ' + r.city : ''}` })),
        rows.length > 5 ? el('small', { textContent: `…and ${rows.length - 5} more` }) : null),
      el('div', { className: 'review-actions' }, go, cancel), msg);
  });

  // ---------- Team ----------
  $('#team-form').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('/api/crm/team', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); say($('#team-msg'), 'Access saved. They can now sign in with a code sent to that email.', 'ok'); loadTeam(); }
    catch (err) { say($('#team-msg'), err.message); }
  });
  async function loadTeam() {
    const body = $('#team-rows');
    try {
      const { owners, managers = [], team } = await api('/api/crm/team');
      const fixed = (who, role) => el('tr', {}, el('td', { textContent: who }), el('td', {}, el('span', { className: `pill ${role === 'owner' ? 'approved' : 'contacted'}`, textContent: role })), el('td', {}, el('small', { textContent: 'Site settings' })), el('td'));
      body.replaceChildren(...owners.map(o => fixed(o, 'owner')), ...managers.map(m => fixed(m, 'manager')));
      for (const t of team) {
        const remove = el('button', { className: 'btn small danger', textContent: 'Remove' });
        remove.addEventListener('click', async () => {
          if (!confirm(`Remove ${t.email}'s access? They'll be signed out.`)) return;
          try { await api(`/api/crm/team?email=${encodeURIComponent(t.email)}`, { method: 'DELETE' }); loadTeam(); } catch (err) { alert(err.message); }
        });
        body.append(el('tr', {}, el('td', { textContent: t.email }), el('td', {}, el('span', { className: 'pill', textContent: t.role })), el('td', {}, el('small', { textContent: `${when(t.created_at)} by ${t.added_by}` })), el('td', {}, remove)));
      }
    } catch (err) { body.replaceChildren(el('tr', {}, el('td', { colSpan: 4 }, el('p', { className: 'msg error', textContent: err.message })))); }
  }

  // ---------- Coaches (owner) ----------
  async function loadCoachesAdmin() {
    const body = $('#coach-rows');
    try {
      const { coaches } = await api('/api/crm/coaches');
      if (!coaches.length) { body.replaceChildren(el('tr', {}, el('td', { colSpan: 4, className: 'dim', textContent: 'No coaches yet. Add one above.' }))); return; }
      body.replaceChildren(...coaches.map(c => {
        const toggle = el('button', { className: `btn small ${c.active ? 'danger' : 'ok'}`, textContent: c.active ? 'Turn off' : 'Turn on' });
        toggle.addEventListener('click', async () => {
          if (c.active && !confirm(`Turn off ${c.name}? Their page and posts disappear from the Member Hub.`)) return;
          try { await api(`/api/crm/coaches/${c.id}`, { method: 'POST', body: { active: !c.active } }); loadCoachesAdmin(); } catch (err) { alert(err.message); }
        });
        const edit = el('button', { className: 'btn small ghost', textContent: 'Edit' });
        const remove = el('button', { className: 'btn small danger ghost', textContent: 'Remove' });
        remove.addEventListener('click', async () => {
          const posts = Number(c.posts) ? ` and delete their ${c.posts} post${c.posts == 1 ? '' : 's'} (with likes, questions and images)` : '';
          if (!confirm(`Remove ${c.name} (${c.email})${posts}? This can't be undone. To hide them for now, use Turn off instead.`)) return;
          try { await api(`/api/crm/coaches/${c.id}`, { method: 'DELETE' }); loadCoachesAdmin(); } catch (err) { alert(err.message); }
        });
        const who = el('td', {}, el('b', { textContent: c.name }), el('small', { textContent: c.email }));
        const actions = el('div', { className: 'row-actions' }, edit, toggle, remove);
        const row = el('tr', {}, who, el('td', { textContent: String(c.posts) }),
          el('td', {}, el('span', { className: `pill ${c.active ? 'approved' : 'revoked'}`, textContent: c.active ? 'active' : 'off' })), el('td', {}, actions));
        edit.addEventListener('click', () => {
          const name = el('input', { value: c.name, maxLength: 80, ariaLabel: 'Coach name' });
          const mail = el('input', { value: c.email, type: 'email', maxLength: 254, ariaLabel: 'Coach email' });
          const msg = el('div', { className: 'msg', role: 'alert' });
          const save = el('button', { className: 'btn small', textContent: 'Save' });
          const cancel = el('button', { className: 'btn small ghost', textContent: 'Cancel' });
          who.replaceChildren(el('div', { className: 'coach-edit' }, name, mail, el('small', { className: 'dim', textContent: 'Changing the email changes where their sign-in code goes. Their posts stay.' }), msg));
          actions.replaceChildren(save, cancel);
          cancel.addEventListener('click', loadCoachesAdmin);
          save.addEventListener('click', async () => {
            try { await api(`/api/crm/coaches/${c.id}`, { method: 'PUT', body: { name: name.value, email: mail.value } }); loadCoachesAdmin(); }
            catch (err) { say(msg, err.message); }
          });
          name.focus();
        });
        return row;
      }));
    } catch (err) { body.replaceChildren(el('tr', {}, el('td', { colSpan: 4 }, el('p', { className: 'msg error', textContent: err.message })))); }
  }
  $('#coach-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    try { await api('/api/crm/coaches', { method: 'POST', body: { name: f.name.value, email: f.email.value } }); f.reset(); say($('#coach-msg'), 'Coach added. Send them the link skyteamtradinghub.com/coach to sign in.', 'ok'); loadCoachesAdmin(); }
    catch (err) { say($('#coach-msg'), err.message); }
  });

  async function boot() {
    try {
      ({ user } = await api('/api/crm/me'));
      $('#login-view').hidden = true; $('#app-view').hidden = false; $('#logout').hidden = false;
      $('#who').textContent = `${user.email} · ${user.role}`;
      $('#team-tab').hidden = !isOwner();
      $('#hub-tab').hidden = !canEdit();
      $('#export').hidden = !isOwner();
      $('#import-btn').hidden = !isOwner();
      $('#add-member-toggle').hidden = !canEdit();
      showTab('leads');
      api('/api/crm/members?status=pending').then(r => { const n = r.members.length + (r.reviews || []).length; $('#pending-badge').textContent = n ? `(${n})` : ''; }).catch(() => {});
    } catch { showLogin(); }
  }
  boot();
})();
