// Installable app + coach-post alerts (Member Hub). Exposes window.SkyApp.
(() => {
  const supported = 'serviceWorker' in navigator;
  let reg = null, deferred = null;
  const ready = supported ? navigator.serviceWorker.register('/sw.js').then(r => (reg = r)).catch(() => null) : Promise.resolve(null);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; document.dispatchEvent(new Event('skyapp:change')); });
  window.addEventListener('appinstalled', () => { deferred = null; document.dispatchEvent(new Event('skyapp:change')); });
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const b64 = s => { const p = (s + '==='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p), c => c.charCodeAt(0)); };
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.'); return d;
  }
  // Original SkyTeam alert sounds: sax for BUY and regular posts, hype drop for SELL.
  const SOUNDS = { sax: '/assets/sounds/skyteam-sax.mp3', hype: '/assets/sounds/skyteam-hype.mp3' };
  const soundFor = side => (side === 'sell' ? SOUNDS.hype : SOUNDS.sax);
  function play(src) { try { const a = new Audio(src); a.volume = 1; return a.play().catch(() => {}); } catch { return Promise.resolve(); } }
  if (supported) navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'skyteam-alert') { play(soundFor(e.data.side)); document.dispatchEvent(new CustomEvent('skyapp:alert', { detail: e.data })); }
  });
  window.SkyApp = {
    sounds: SOUNDS,
    play,
    canInstall: () => !!deferred,
    installed: standalone,
    isIOS,
    async install() { if (!deferred) return false; deferred.prompt(); const c = await deferred.userChoice; deferred = null; return c.outcome === 'accepted'; },
    // 'unsupported' | 'needs-install' (iPhone: alerts only work from the home-screen app) | 'blocked' | 'on' | 'off'
    async alertState() {
      if (!supported || !('PushManager' in window) || !('Notification' in window)) return isIOS() && !standalone() ? 'needs-install' : 'unsupported';
      if (Notification.permission === 'denied') return 'blocked';
      const r = await ready; const s = r && await r.pushManager.getSubscription();
      return s ? 'on' : 'off';
    },
    async alertsOn() {
      const r = await ready; if (!r) throw new Error('Alerts need Chrome, Edge, Firefox or Safari.');
      const { key } = await fetch('/api/members/push/key', { credentials: 'same-origin' }).then(x => x.json());
      if (!key) throw new Error("Alerts aren't switched on yet. Please try again later.");
      if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings, then try again.');
      const sub = await r.pushManager.getSubscription() || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
      await post('/api/members/push/subscribe', { subscription: sub.toJSON() });
    },
    async alertsOff() {
      const r = await ready; const s = r && await r.pushManager.getSubscription(); if (!s) return;
      await post('/api/members/push/unsubscribe', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe();
    },
  };
})();
