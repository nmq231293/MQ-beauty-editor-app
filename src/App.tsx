import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  FlaskConical,
  ImagePlus,
  Info,
  Languages,
  Moon,
  Palette,
  PersonStanding,
  Scissors,
  Smile,
  Sparkles,
  Sun,
  SunMoon,
} from 'lucide-react';
import { LANGS, useI18n, type MessageKey } from './i18n';
import { useTheme } from './theme';
import { THEMES, type Mode } from './theme/themes';
import { usePwa } from './pwa/usePwa';
import { isDebugEnabled, setDebugEnabled } from './debug/eruda';
import { freeCanvas } from './editor/canvas';
import { loadPhoto, PhotoError, type Photo } from './editor/photo';
import { Editor } from './ui/Editor';
import { HdrLab } from './ui/HdrLab';

// iOS: listing HEIC explicitly makes Photos hand over the original instead of a JPEG copy.
const ACCEPT = 'image/*,.heic,.heif,.avif,.webp';

export function App() {
  const { t, lang, setLang } = useI18n();
  const { theme, mode, resolved, setTheme, setMode, toggleDark } = useTheme();
  const pwa = usePwa();
  const [debug] = useState(isDebugEnabled);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [lab, setLab] = useState(false);
  const versionTaps = useRef({ n: 0, t: 0 });

  // Hidden switch: tap the version 5 times within 3 s to toggle debug, then reload.
  const onVersionTap = () => {
    const now = Date.now();
    const v = versionTaps.current;
    v.n = now - v.t < 3000 ? v.n + 1 : 1;
    v.t = v.n === 1 ? now : v.t;
    if (v.n < 5) return;
    v.n = 0;
    setDebugEnabled(!debug);
    location.reload();
  };
  const fileInput = useRef<HTMLInputElement>(null);

  // The "works offline" note is informational; hide it after a few seconds.
  const { offlineReadyToast, dismissOfflineToast } = pwa;
  useEffect(() => {
    if (!offlineReadyToast) return;
    const id = setTimeout(dismissOfflineToast, 4000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineReadyToast]);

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
      ) : lab ? (
        <HdrLab onClose={() => setLab(false)} />
      ) : (
        <div className="app">
          <header className="topbar">
            <div className="brand">
              <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
              <h1 className="title">{t('app.name')}</h1>
            </div>
            <div className="topbar-actions">
              <button className="icon-btn soft" onClick={toggleDark} aria-label={t('theme.toggleDark')}>
                {resolved === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
              </button>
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
            </div>
          </header>

          <main className="content">
            <section className="hero">
              <div className="hero-art">
                <Sparkles size={44} strokeWidth={1.6} />
              </div>
              <h2>{t('home.headline')}</h2>
              <p className="tagline">{t('app.tagline')}</p>
              <button className="primary big" onClick={() => fileInput.current?.click()} disabled={loading}>
                <ImagePlus size={20} />
                {loading ? t('home.loading') : t('home.open')}
              </button>
              <p className="muted small">{t('home.formats')}</p>
              {error && <p className="error">{t(error)}</p>}
              {pwa.displayMode === 'browser' && <p className="hint">{t('install.hint')}</p>}
            </section>

            <section className="features" aria-label={t('home.features')}>
              {(
                [
                  [Smile, 'tabs.face'],
                  [PersonStanding, 'tabs.body'],
                  [Scissors, 'tabs.hair'],
                ] as const
              ).map(([Icon, label]) => (
                <div className="feature" key={label}>
                  <span className="feature-icon">
                    <Icon size={20} />
                  </span>
                  {t(label)}
                  <span className="soon">{t('home.soon')}</span>
                </div>
              ))}
            </section>

            <section className="card">
              <h2>
                <Palette size={18} className="card-icon" />
                {t('theme.title')}
              </h2>
              <div className="segmented wide" style={{ '--n': 3 } as React.CSSProperties} role="radiogroup">
                {(
                  [
                    ['light', Sun],
                    ['dark', Moon],
                    ['system', SunMoon],
                  ] as const
                ).map(([m, Icon]) => (
                  <button
                    key={m}
                    role="radio"
                    aria-checked={mode === m}
                    className={mode === m ? 'active' : ''}
                    onClick={() => setMode(m as Mode)}
                  >
                    <Icon size={16} />
                    {t(`theme.mode.${m}` as MessageKey)}
                  </button>
                ))}
              </div>
              <div className="themes" role="radiogroup" aria-label={t('theme.title')}>
                {THEMES.map((th) => {
                  const a = th[resolved];
                  return (
                    <button
                      key={th.id}
                      role="radio"
                      aria-checked={theme.id === th.id}
                      className={`theme-swatch${theme.id === th.id ? ' active' : ''}`}
                      onClick={() => setTheme(th.id)}
                    >
                      <span className="theme-dot" style={{ background: `linear-gradient(135deg, ${a.accent}, ${a.accent2})`, color: a.onAccent }}>
                        {theme.id === th.id && <Check size={20} strokeWidth={3} />}
                      </span>
                      {t(`theme.name.${th.id}` as MessageKey)}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="card">
              <h2>
                <Languages size={18} className="card-icon" />
                {t('settings.title')}
              </h2>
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
              <details>
                <summary>
                  <Info size={18} className="card-icon" />
                  {t('status.title')}
                  <ChevronDown size={18} className="chev" />
                </summary>
                <dl className="status">
                  <dt>{t('status.version')}</dt>
                  <dd onClick={onVersionTap}>{__APP_VERSION__}</dd>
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
                {debug && (
                  <button className="ghost block" onClick={() => setLab(true)}>
                    <FlaskConical size={18} />
                    {t('lab.open')}
                  </button>
                )}
              </details>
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
