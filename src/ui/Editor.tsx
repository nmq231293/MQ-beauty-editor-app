import { useEffect, useRef, useState } from 'react';
import {
  Columns2,
  Download,
  Moon,
  PersonStanding,
  Redo2,
  Scissors,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Sun,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { isDebugEnabled } from '../debug/eruda';
import { useTheme } from '../theme';
import { isNeutral, NEUTRAL_EDIT } from '../editor/editState';
import type { Photo } from '../editor/photo';
import { Renderer } from '../editor/renderer';
import { useHistory } from '../editor/useHistory';
import { AdjustPanel } from './AdjustPanel';
import { ConfirmDialog } from './ConfirmDialog';
import { ExportPanel } from './ExportPanel';
import { Viewport, type ViewportHandle } from './Viewport';
import { useHdrPreview } from './useHdrPreview';

type Tab = 'adjust' | 'face' | 'body' | 'hair' | 'export';
const TABS: { id: Tab; label: MessageKey; icon: LucideIcon; soon?: MessageKey }[] = [
  { id: 'adjust', label: 'tabs.adjust', icon: SlidersHorizontal },
  { id: 'face', label: 'tabs.face', icon: Smile, soon: 'soon.face' },
  { id: 'body', label: 'tabs.body', icon: PersonStanding, soon: 'soon.body' },
  { id: 'hair', label: 'tabs.hair', icon: Scissors, soon: 'soon.hair' },
  { id: 'export', label: 'tabs.export', icon: Download },
];

interface Props {
  photo: Photo;
  onClose: () => void;
}

export function Editor({ photo, onClose }: Props) {
  const { t } = useI18n();
  const { resolved, toggleDark } = useTheme();
  const history = useHistory();
  const viewport = useRef<ViewportHandle>(null);
  const renderer = useRef<Renderer | null>(null);
  const [tab, setTab] = useState<Tab>('adjust');
  const [comparing, setComparing] = useState(false);
  const [glError, setGlError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [debug] = useState(isDebugEnabled);
  const hdr = useHdrPreview(
    photo,
    () => viewport.current?.canvas ?? null,
    () => viewport.current?.getView() ?? null,
    debug,
  );
  const [hdrNotice, setHdrNotice] = useState(false);

  // Tell the user once when the HDR preview had to switch off.
  useEffect(() => {
    if (!hdr.failed) return;
    setHdrNotice(true);
    const id = setTimeout(() => setHdrNotice(false), 5000);
    return () => clearTimeout(id);
  }, [hdr.failed]);

  // One renderer per photo; GPU memory is released when the photo closes.
  useEffect(() => {
    const canvas = viewport.current?.canvas;
    if (!canvas) return;
    try {
      const r = new Renderer(canvas, { preserveDrawingBuffer: true });
      r.setSource(photo.working);
      renderer.current = r;
      r.render(NEUTRAL_EDIT);
    } catch (err) {
      console.error('[editor] renderer failed', err);
      setGlError(err instanceof Error ? err.message : String(err));
    }
    return () => {
      // Keep the context: React StrictMode re-runs this effect on the same canvas in dev.
      renderer.current?.dispose(false);
      renderer.current = null;
    };
  }, [photo]);

  // Re-render on every edit change (cheap: one full-screen pass).
  useEffect(() => {
    renderer.current?.render(comparing ? NEUTRAL_EDIT : history.edit);
    hdr.invalidate();
  }, [history.edit, comparing, hdr.invalidate]);

  // Desktop shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) history.undo();
      else if ((k === 'z' && e.shiftKey) || k === 'y') history.redo();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [history.undo, history.redo]);

  // Ask only when there is something to lose (edits applied, or edits that redo could bring back).
  const dirty = !isNeutral(history.committed) || history.canRedo;
  const close = () => (dirty ? setConfirmClose(true) : onClose());

  const current = TABS.find((x) => x.id === tab)!;

  return (
    <div className="editor">
      <header className="editor-bar">
        <div className="pill">
          <button className="icon-btn" onClick={close} aria-label={t('editor.close')}>
            <X size={20} />
          </button>
        </div>
        <div className="pill">
          <button className="icon-btn" onClick={history.undo} disabled={!history.canUndo} aria-label={t('editor.undo')}>
            <Undo2 size={20} />
          </button>
          <button className="icon-btn" onClick={history.redo} disabled={!history.canRedo} aria-label={t('editor.redo')}>
            <Redo2 size={20} />
          </button>
          <button className="icon-btn" onClick={toggleDark} aria-label={t('theme.toggleDark')}>
            {resolved === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </div>
        <div className="pill">
          {hdr.available && (
            <button
              className={`compare-btn hdr-btn${hdr.on ? ' active' : ''}`}
              onClick={() => hdr.setOn(!hdr.on)}
              aria-pressed={hdr.on}
              aria-label={t('editor.hdrToggle')}
            >
              {t('editor.hdr')}
            </button>
          )}
          <button
            className={`compare-btn${comparing ? ' active' : ''}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setComparing(true);
            }}
            onPointerUp={() => setComparing(false)}
            onPointerCancel={() => setComparing(false)}
            onContextMenu={(e) => e.preventDefault()}
            aria-label={t('editor.compareHint')}
          >
            <Columns2 size={18} />
            {t('editor.compare')}
          </button>
        </div>
      </header>

      <div className="stage">
        <Viewport ref={viewport} imageWidth={photo.working.width} imageHeight={photo.working.height} onView={hdr.onView}>
          {hdr.active && <canvas ref={hdr.canvasRef} className="viewport-hdr" />}
        </Viewport>
        {comparing && <span className="badge">{t('editor.original')}</span>}
        {debug && hdr.stats && (
          <span className="debug-stats">
            {t('editor.hdrStats', { ms: hdr.stats.medianMs, copy: hdr.stats.copyMedianMs, p90: hdr.stats.p90Ms, path: hdr.stats.copyPath })}
          </span>
        )}
        {glError && <p className="error overlay">{t('editor.glError', { msg: glError })}</p>}
        {hdrNotice && <p className="error overlay">{t('editor.hdrFailed')}</p>}
      </div>

      <div className="sheet">
        <section className={`tool-panel ${tab === 'export' ? 'tall' : 'compact'}`}>
          {tab === 'adjust' && <AdjustPanel edit={history.edit} onPreview={history.preview} onCommit={history.commit} />}
          {tab === 'export' && (
            <ExportPanel photo={photo} edit={history.committed} displayCanvas={() => viewport.current?.canvas ?? null} />
          )}
          {current.soon && (
            <div className="soon-box">
              <Sparkles size={22} />
              {t(current.soon)}
            </div>
          )}
        </section>

        <nav className="toolbar">
          {TABS.map((x) => {
            const Icon = x.icon;
            return (
              <button key={x.id} className={tab === x.id ? 'active' : ''} onClick={() => setTab(x.id)}>
                <span className="tab-icon">
                  <Icon size={19} />
                </span>
                {t(x.label)}
              </button>
            );
          })}
        </nav>
      </div>

      {confirmClose && (
        <ConfirmDialog
          title={t('editor.closeTitle')}
          message={t('editor.closeConfirm')}
          confirmLabel={t('editor.discard')}
          cancelLabel={t('editor.keepEditing')}
          danger
          onConfirm={onClose}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </div>
  );
}
