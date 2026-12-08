import { useCallback, useEffect, useRef, useState } from 'react';
import type { Photo } from '../editor/photo';
import { HdrPreview, hdrPreviewLikely, type PreviewStats, type ViewState } from '../hdr/preview';
import { getPhotoGainMap } from '../hdr/source';

const PREF_KEY = 'be.hdrPreview';

function loadPref(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

/**
 * HDR preview state for the editor: offered when the photo has a gain map and the
 * screen is HDR; on by default, choice remembered. Falls back to SDR on any failure.
 */
export function useHdrPreview(photo: Photo, source: () => HTMLCanvasElement | null, view: () => ViewState | null, debug: boolean) {
  const supported = !!photo.gainMap && hdrPreviewLikely();
  const [on, setOnState] = useState(loadPref);
  const [failed, setFailed] = useState(false);
  const [stats, setStats] = useState<PreviewStats | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const presenter = useRef<HdrPreview | null>(null);
  // A lost device (e.g. app sent to the background) recreates the preview, at most twice.
  const [generation, setGeneration] = useState(0);
  const active = supported && on && !failed;

  const setOn = useCallback((v: boolean) => {
    setOnState(v);
    try {
      localStorage.setItem(PREF_KEY, v ? '1' : '0');
    } catch {
      /* private mode */
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const fail = (reason: unknown) => {
      if (cancelled) return;
      console.warn('[hdr-preview] off:', reason);
      setFailed(true);
    };
    (async () => {
      const gm = await getPhotoGainMap(photo);
      const canvas = canvasRef.current;
      const src = source();
      if (cancelled) return;
      if (!gm || !canvas || !src) return fail('gain map or canvas missing');
      const lost = (reason: string) => {
        if (cancelled) return;
        if (generation >= 2) return fail(reason);
        console.warn('[hdr-preview] device lost, recreating:', reason);
        setGeneration((g) => g + 1);
      };
      const p = await HdrPreview.create(canvas, src, gm, lost);
      if (cancelled) return p.dispose();
      presenter.current = p;
      const v = view();
      if (v) p.setView(v);
      p.invalidate();
      console.info('[hdr-preview] on');
    })().catch(fail);
    return () => {
      cancelled = true;
      presenter.current?.dispose();
      presenter.current = null;
      setStats(null);
    };
    // source/view are stable getters into refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, photo, generation]);

  // Debug: per-frame timings, refreshed once a second.
  useEffect(() => {
    if (!active || !debug) return;
    const id = setInterval(() => setStats(presenter.current?.stats() ?? null), 1000);
    return () => clearInterval(id);
  }, [active, debug]);

  return {
    /** Show the HDR button. */
    available: supported && !failed,
    active,
    failed,
    on,
    setOn,
    canvasRef,
    stats,
    onView: useCallback((v: ViewState) => presenter.current?.setView(v), []),
    invalidate: useCallback(() => presenter.current?.invalidate(), []),
  };
}
