(() => {
  const dialog = document.querySelector('#lead-dialog');
  const videoView = document.querySelector('#lead-video-view');
  const formView = document.querySelector('#lead-form-view');
  const doneView = document.querySelector('#lead-done-view');
  const form = document.querySelector('#lead-form');
  const error = document.querySelector('#lead-form-error');
  const submit = document.querySelector('#lead-submit');
  const continueButton = document.querySelector('#lead-register-continue');
  const submitLabel = submit.innerHTML;
  const apiOrigin = document.documentElement.dataset.leadApiOrigin || '';
  const apiCredentials = apiOrigin ? 'omit' : 'same-origin';
  const day = 24 * 60 * 60 * 1000;
  const submittedKey = 'sky-lead-submitted-until';
  let submitted = remembered(submittedKey);
  let tokenPromise = null;
  let requestId = newRequestId();
  let source = 'landing:cta';

  function newRequestId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }
  function remembered(key) {
    for (const storage of ['localStorage', 'sessionStorage']) {
      try {
        const until = Number(window[storage].getItem(key));
        if (Number.isFinite(until) && until > Date.now()) return true;
        window[storage].removeItem(key);
      } catch { /* Registration still works without browser storage. */ }
    }
    return false;
  }
  function remember() {
    const until = String(Date.now() + 30 * day);
    for (const storage of ['localStorage', 'sessionStorage']) {
      try { window[storage].setItem(submittedKey, until); } catch { /* Remembered for this visit only. */ }
    }
  }
  // Preserve successful enquiries made before the video-first welcome flow.
  try {
    if (!submitted && sessionStorage.getItem('sky-lead-submitted') === '1') {
      submitted = true; remember(); sessionStorage.removeItem('sky-lead-submitted');
    }
  } catch { /* No contact details are stored in the browser. */ }
  function alreadySubmitted() {
    submitted = submitted || remembered(submittedKey);
    return submitted;
  }
  // The website is open to everybody. This box opens only when a visitor asks for the video or the form.
  function open(step, title, intro) {
    videoView.hidden = step !== 'video'; formView.hidden = step !== 'register'; doneView.hidden = step !== 'done';
    dialog.dataset.step = step;
    dialog.setAttribute('aria-labelledby', title);
    if (intro) dialog.setAttribute('aria-describedby', intro); else dialog.removeAttribute('aria-describedby');
    if (step !== 'video') window.SkyOverview.pause();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    document.getElementById(title).focus({ preventScroll: true });
  }
  function openVideo() {
    document.querySelector('.lead-video-next').hidden = alreadySubmitted();
    open('video', 'lead-title', 'lead-intro');
    void window.SkyOverview.load();
  }
  async function getToken() {
    const response = await fetch(`${apiOrigin}/api/leads/token`, { cache: 'no-store', credentials: apiCredentials });
    const value = await response.json();
    if (!response.ok || !value.token) throw new Error(value.error || 'Please try again or message Sky Team on Facebook.');
    return value.token;
  }
  function openRegistration(origin) {
    if (alreadySubmitted()) { open('done', 'lead-done-title'); return; }
    source = origin;
    error.textContent = '';
    tokenPromise = getToken();
    tokenPromise.catch(() => {});
    open('register', 'lead-form-title', 'lead-form-intro');
  }
  document.querySelectorAll('[data-open-overview], #play-video').forEach(control => control.addEventListener('click', event => {
    event.preventDefault(); openVideo();
  }));
  document.querySelectorAll('[data-open-registration]').forEach(control => control.addEventListener('click', () => openRegistration('landing:classes')));
  document.querySelectorAll('[data-open-lead]').forEach(control => control.addEventListener('click', event => {
    event.preventDefault(); openRegistration('landing:cta');
  }));
  continueButton.addEventListener('click', () => openRegistration('landing:video-registration'));
  // Nothing is locked: ×, Escape and a click beside the box all close it. What was typed stays until the page is left.
  document.querySelectorAll('#lead-close, #lead-done-close').forEach(b => b.addEventListener('click', () => dialog.close()));
  let pressedOutside = false;
  const outside = e => { const b = dialog.getBoundingClientRect(); return e.target === dialog && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom); };
  dialog.addEventListener('pointerdown', e => { pressedOutside = outside(e); });
  dialog.addEventListener('click', e => { if (pressedOutside && outside(e)) dialog.close(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    submit.disabled = true;
    submit.textContent = 'Saving your registration…';
    error.textContent = '';
    try {
      const token = await (tokenPromise || getToken());
      const values = new FormData(form);
      const params = new URLSearchParams(location.search);
      const campaign = ['utm_source','utm_medium','utm_campaign'].map(key => params.get(key)).filter(Boolean).join(' / ');
      const response = await fetch(`${apiOrigin}/api/leads`, {
        method: 'POST', credentials: apiCredentials,
        headers: { 'content-type': 'application/json', 'x-sky-lead-token': token },
        body: JSON.stringify({ requestId, name: values.get('name'), email: values.get('email'), phone: values.get('phone'), country: values.get('country'), city: values.get('city'), consent: values.get('consent') === 'on', emailOptIn: values.get('emailOptIn') === 'on', smsOptIn: values.get('smsOptIn') === 'on', website: values.get('website'), source: campaign ? `${source} / ${campaign}` : source })
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true) throw new Error(result.error || 'We could not save your registration. Please try again.');
      submitted = true;
      remember();
      form.reset(); requestId = newRequestId(); tokenPromise = null;
      open('done', 'lead-done-title');
    } catch (problem) {
      tokenPromise = null;
      error.textContent = problem.message || 'Please try again or message Sky Team on Facebook.';
      if (dialog.open) error.scrollIntoView({ block: 'nearest' });
    } finally {
      submit.disabled = false;
      submit.innerHTML = submitLabel;
    }
  });
})();
