import { useCallback, useEffect, useState } from 'react';
import type { Photo } from '../editor/photo';
import { preparePersonLayer, restartPersonLayer, type PersonLayer, type PrepProgress } from '../vision/personLayer';
import { VisionError } from '../vision/models';

export interface PersonLayerState {
  layer: PersonLayer | null;
  progress: PrepProgress | null;
  error: 'offline' | 'download' | 'init' | 'failed' | null;
  retry: () => void;
  /** Debug: drop the layer and the models and prepare again (after a GPU/CPU switch). */
  restart: () => void;
}

/** Prepares the photo's person layer once `want` turns true; keeps it for the photo. */
export function usePersonLayer(photo: Photo, want: boolean): PersonLayerState {
  const [started, setStarted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [layer, setLayer] = useState<PersonLayer | null>(null);
  const [progress, setProgress] = useState<PrepProgress | null>(null);
  const [error, setError] = useState<PersonLayerState['error']>(null);

  useEffect(() => {
    if (want) setStarted(true);
  }, [want]);

  useEffect(() => {
    if (!started) return;
    let cancelled = false;
    setError(null);
    preparePersonLayer(photo, (p) => !cancelled && setProgress(p))
      .then((l) => !cancelled && setLayer(l))
      .catch((err) => {
        if (cancelled) return;
        console.error('[vision] preparation failed', err);
        setError(err instanceof VisionError ? err.code : 'failed');
      });
    return () => {
      cancelled = true;
    };
  }, [photo, started, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const restart = useCallback(() => {
    setLayer(null);
    setProgress(null);
    void restartPersonLayer(photo).then(() => setAttempt((a) => a + 1));
  }, [photo]);
  return { layer, progress: layer ? null : progress, error, retry, restart };
}
