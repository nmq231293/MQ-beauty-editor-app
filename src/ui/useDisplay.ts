import { useCallback, useEffect, useRef, useState } from 'react';
import type { Photo } from '../editor/photo';
import { Display, hdrScreenLikely, type DisplayStats, type ViewState } from '../gpu/display';
import { getPhotoGainMap } from '../hdr/source';

const HDR_PREF = 'be.hdrPreview';
const MAX_RECREATE = 3;

function loadPref(): boolean {
  try {
    return localStorage.getItem(HDR_PREF) !== '0';
  } catch {
    return true;
  }
}

/**
 * The editor's on-screen renderer. Created once per photo; recreated after a lost
 * GPU device (e.g. the app was in the background), at most MAX_RECREATE times.
 * HDR is offered when the photo has a gain map and the screen is HDR; on by default.
 */
export function useDisplay(photo: Photo, canvas: () => HTMLCanvasElement | null, view: () => ViewState | null, onReady: (d: Display) => void, debug: boolean) {
  const display = useRef<Display | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [hdrOn, setHdrOnState] = useState(loadPref);
  const [hdrFailed, setHdrFailed] = useState(false);
  const [stats, setStats] = useState<DisplayStats | null>(null);
  const hdrSupported = !!photo.gainMap && hdrScreenLikely();
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const hdrRef = useRef(hdrOn && hdrSupported && !hdrFailed);
  hdrRef.current = hdrOn && hdrSupported && !hdrFailed;

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      const c = canvas();
      if (!c) return;
      const lost = (reason: string) => {
        if (cancelled) return;
        if (generation >= MAX_RECREATE) setError(reason);
        else {
          console.warn('[display] device lost, recreating:', reason);
          setGeneration((g) => g + 1);
        }
      };
      const d = await Display.create(c, photo.working, lost);
      if (cancelled) return d.dispose();
      display.current = d;
      onReadyRef.current(d);
      const v = view();
      if (v) d.setView(v);
      setReady(true);
      // Gain map decode can take a moment; the SDR image shows meanwhile.
      if (hdrSupported) {
        const gm = await getPhotoGainMap(photo);
        if (cancelled || !gm) return;
        d.setGainMap(gm);
        if (hdrRef.current && !d.setHdr(true)) setHdrFailed(true);
      }
    })().catch((err) => {
      if (cancelled) return;
      console.error('[display] failed', err);
      setError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
      display.current?.dispose();
      display.current = null;
      setStats(null);
    };
    // canvas/view are stable getters into refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo, generation]);

  const hdrActive = hdrOn && hdrSupported && !hdrFailed;
  useEffect(() => {
    const d = display.current;
    if (!d || !ready) return;
    if (!d.setHdr(hdrActive) && hdrActive) setHdrFailed(true);
  }, [hdrActive, ready]);

  // Debug: timings, refreshed twice a second.
  useEffect(() => {
    if (!debug || !ready) return;
    const id = setInterval(() => setStats(display.current?.stats() ?? null), 500);
    return () => clearInterval(id);
  }, [debug, ready]);

  const setHdrOn = useCallback((v: boolean) => {
    setHdrOnState(v);
    try {
      localStorage.setItem(HDR_PREF, v ? '1' : '0');
    } catch {
      /* private mode */
    }
  }, []);

  return {
    display,
    ready,
    error,
    stats,
    hdr: { available: hdrSupported && !hdrFailed, on: hdrOn, setOn: setHdrOn, failed: hdrFailed },
    onView: useCallback((v: ViewState) => display.current?.setView(v), []),
  };
}
