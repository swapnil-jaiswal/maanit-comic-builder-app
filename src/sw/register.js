/**
 * Register the service worker (production builds only) and tell the page when
 * an update is waiting, so it can show an "Update available" button.
 * The page reloads only after that button is pressed, never on a first visit.
 * @param {(applyUpdate: () => void) => void} onUpdate
 */
export function registerServiceWorker(onUpdate) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const base = import.meta.env.BASE_URL;
  let updateRequested = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested) return;
    updateRequested = false;
    window.location.reload();
  });
  navigator.serviceWorker
    .register(`${base}sw.js`, { scope: base })
    .then((reg) => {
      const offer = (worker) =>
        onUpdate(() => {
          updateRequested = true;
          worker.postMessage('SKIP_WAITING');
        });
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
        });
      });
      // An editor can stay open for hours, so look for a new version now and then.
      const check = () => reg.update().catch(() => {});
      setInterval(check, 30 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    })
    .catch((e) => console.warn('Offline mode is not available:', e));
}
