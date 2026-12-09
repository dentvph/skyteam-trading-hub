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
  window.SkyApp = {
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
