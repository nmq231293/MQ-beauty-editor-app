import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

export type DisplayMode = 'standalone' | 'browser';

function getDisplayMode(): DisplayMode {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser';
}

/** Service worker state, display mode, network and storage status. */
export function usePwa() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // iOS keeps home-screen apps alive for a long time; check for updates hourly.
      if (reg) setInterval(() => void reg.update(), 60 * 60 * 1000);
    },
    onRegisterError(err) {
      console.error('[pwa] SW registration failed', err);
    },
  });

  const [online, setOnline] = useState(navigator.onLine);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [swControlled, setSwControlled] = useState(!!navigator.serviceWorker?.controller);
  const displayMode = getDisplayMode();

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    addEventListener('online', up);
    addEventListener('offline', down);
    const onCtrl = () => setSwControlled(true);
    navigator.serviceWorker?.addEventListener('controllerchange', onCtrl);
    return () => {
      removeEventListener('online', up);
      removeEventListener('offline', down);
      navigator.serviceWorker?.removeEventListener('controllerchange', onCtrl);
    };
  }, []);

  useEffect(() => {
    // Ask iOS not to evict cached files (models later). Safari may grant silently or not at all.
    const storage = navigator.storage;
    if (!storage?.persist) return;
    storage
      .persisted()
      .then((p) => (p ? true : storage.persist()))
      .then(setPersisted)
      .catch(() => setPersisted(null));
  }, []);

  return {
    displayMode,
    online,
    persisted,
    offlineCapable: offlineReady || swControlled,
    offlineReadyToast: offlineReady,
    dismissOfflineToast: () => setOfflineReady(false),
    needRefresh,
    dismissUpdate: () => setNeedRefresh(false),
    applyUpdate: () => updateServiceWorker(true),
  };
}
