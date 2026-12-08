import { useRef, useState } from 'react';
import { LANGS, useI18n, type MessageKey } from './i18n';
import { usePwa } from './pwa/usePwa';
import { isDebugEnabled } from './debug/eruda';
import { freeCanvas } from './editor/canvas';
import { loadPhoto, PhotoError, type Photo } from './editor/photo';
import { Editor } from './ui/Editor';

// iOS: listing HEIC explicitly makes Photos hand over the original instead of a JPEG copy.
const ACCEPT = 'image/*,.heic,.heif,.avif,.webp';

export function App() {
  const { t, lang, setLang } = useI18n();
  const pwa = usePwa();
  const [debug] = useState(isDebugEnabled);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const storageLabel =
    pwa.persisted === null ? t('status.storageUnknown') : pwa.persisted ? t('status.storageGranted') : t('status.storageNotGranted');

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setLoading(true);
    const t0 = performance.now();
    try {
      const p = await loadPhoto(file);
      console.info(
        `[import] ${p.format} ${p.width}x${p.height} -> working ${p.working.width}x${p.working.height} in ${Math.round(performance.now() - t0)} ms`,
        p.exif ? { orientation: p.exif.orientation, hasLocation: p.exif.hasLocation } : 'no EXIF',
      );
      setPhoto(p);
    } catch (err) {
      console.error('[import] failed', err);
      const code = err instanceof PhotoError ? err.code : 'decode-failed';
      setError(`import.error.${code}` as MessageKey);
    } finally {
      setLoading(false);
      if (fileInput.current) fileInput.current.value = ''; // allow re-picking the same file
    }
  };

  const closePhoto = () => {
    if (photo) freeCanvas(photo.working);
    setPhoto(null);
  };

  return (
    <>
      <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => void onFile(e.target.files?.[0])} />

      {photo ? (
        <Editor photo={photo} onClose={closePhoto} />
      ) : (
        <div className="app">
          <header className="topbar">
            <h1 className="title">{t('app.name')}</h1>
            <div className="segmented" role="radiogroup" aria-label={t('settings.language')}>
              {LANGS.map((l) => (
                <button
                  key={l.code}
                  role="radio"
                  aria-checked={lang === l.code}
                  className={lang === l.code ? 'active' : ''}
                  onClick={() => setLang(l.code)}
                >
                  {l.code.toUpperCase()}
                </button>
              ))}
            </div>
          </header>

          <main className="content">
            <section className="hero">
              <p className="tagline">{t('app.tagline')}</p>
              <button className="primary" onClick={() => fileInput.current?.click()} disabled={loading}>
                {loading ? t('home.loading') : t('home.open')}
              </button>
              <p className="muted small">{t('home.formats')}</p>
              {error && <p className="error">{t(error)}</p>}
              {pwa.displayMode === 'browser' && <p className="hint">{t('install.hint')}</p>}
            </section>

            <section className="card">
              <h2>{t('settings.title')}</h2>
              <label className="row">
                <span>{t('settings.language')}</span>
                <select value={lang} onChange={(e) => setLang(e.target.value as typeof lang)}>
                  {LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section className="card">
              <h2>{t('status.title')}</h2>
              <dl className="status">
                <dt>{t('status.version')}</dt>
                <dd>{__APP_VERSION__}</dd>
                <dt>{t('status.build')}</dt>
                <dd>
                  {__BUILD_SHA__} · {new Date(__BUILD_TIME__).toLocaleString(lang)}
                </dd>
                <dt>{t('status.displayMode')}</dt>
                <dd>{pwa.displayMode === 'standalone' ? t('status.standalone') : t('status.browser')}</dd>
                <dt>{t('status.network')}</dt>
                <dd>{pwa.online ? t('status.online') : t('status.offline')}</dd>
                <dt>{t('status.offlineReady')}</dt>
                <dd>{pwa.offlineCapable ? t('status.offlineReadyYes') : t('status.offlineReadyNo')}</dd>
                <dt>{t('status.storage')}</dt>
                <dd>{storageLabel}</dd>
              </dl>
              {debug && <p className="muted small">{t('debug.on')}</p>}
            </section>
          </main>
        </div>
      )}

      {loading && (
        <div className="loading-overlay" role="status">
          <div className="spinner" />
          <span>{t('home.loading')}</span>
        </div>
      )}

      {pwa.needRefresh && (
        <div className="toast" role="alert">
          <span>{t('update.available')}</span>
          <button onClick={pwa.dismissUpdate}>{t('update.later')}</button>
          <button className="primary small" onClick={pwa.applyUpdate}>
            {t('update.reload')}
          </button>
        </div>
      )}
      {!pwa.needRefresh && pwa.offlineReadyToast && (
        <div className="toast" role="status">
          <span>{t('offline.ready')}</span>
          <button onClick={pwa.dismissOfflineToast}>{t('common.close')}</button>
        </div>
      )}
    </>
  );
}
