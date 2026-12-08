import { useEffect, useRef, useState } from 'react';
import { useI18n, type MessageKey } from '../i18n';
import { NEUTRAL_EDIT } from '../editor/editState';
import type { Photo } from '../editor/photo';
import { Renderer } from '../editor/renderer';
import { useHistory } from '../editor/useHistory';
import { AdjustPanel } from './AdjustPanel';
import { ExportPanel } from './ExportPanel';
import { Viewport, type ViewportHandle } from './Viewport';

type Tab = 'adjust' | 'face' | 'body' | 'hair' | 'export';
const TABS: { id: Tab; label: MessageKey; soon?: MessageKey }[] = [
  { id: 'adjust', label: 'tabs.adjust' },
  { id: 'face', label: 'tabs.face', soon: 'soon.face' },
  { id: 'body', label: 'tabs.body', soon: 'soon.body' },
  { id: 'hair', label: 'tabs.hair', soon: 'soon.hair' },
  { id: 'export', label: 'tabs.export' },
];

interface Props {
  photo: Photo;
  onClose: () => void;
}

export function Editor({ photo, onClose }: Props) {
  const { t } = useI18n();
  const history = useHistory();
  const viewport = useRef<ViewportHandle>(null);
  const renderer = useRef<Renderer | null>(null);
  const [tab, setTab] = useState<Tab>('adjust');
  const [comparing, setComparing] = useState(false);
  const [glError, setGlError] = useState<string | null>(null);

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
  }, [history.edit, comparing]);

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

  const close = () => {
    if (history.canUndo && !confirm(t('editor.closeConfirm'))) return;
    onClose();
  };

  const current = TABS.find((x) => x.id === tab)!;

  return (
    <div className="editor">
      <header className="editor-bar">
        <button className="icon-btn" onClick={close} aria-label={t('editor.close')}>
          ✕
        </button>
        <div className="editor-bar-mid">
          <button className="icon-btn" onClick={history.undo} disabled={!history.canUndo} aria-label={t('editor.undo')}>
            ↶
          </button>
          <button className="icon-btn" onClick={history.redo} disabled={!history.canRedo} aria-label={t('editor.redo')}>
            ↷
          </button>
        </div>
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
          {t('editor.compare')}
        </button>
      </header>

      <div className="stage">
        <Viewport ref={viewport} imageWidth={photo.working.width} imageHeight={photo.working.height} />
        {comparing && <span className="badge">{t('editor.original')}</span>}
        {glError && <p className="error overlay">{t('editor.glError', { msg: glError })}</p>}
      </div>

      <section className="tool-panel">
        {tab === 'adjust' && <AdjustPanel edit={history.edit} onPreview={history.preview} onCommit={history.commit} />}
        {tab === 'export' && <ExportPanel photo={photo} edit={history.committed} displayCanvas={() => viewport.current?.canvas ?? null} />}
        {current.soon && <p className="muted center">{t(current.soon)}</p>}
      </section>

      <nav className="toolbar five">
        {TABS.map((x) => (
          <button key={x.id} className={tab === x.id ? 'active' : ''} onClick={() => setTab(x.id)}>
            {t(x.label)}
          </button>
        ))}
      </nav>
    </div>
  );
}
