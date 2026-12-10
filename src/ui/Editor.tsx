import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Download,
  PersonStanding,
  Redo2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { isDebugEnabled } from '../debug/eruda';
import { hairActive, isNeutral, NEUTRAL_EDIT, type EditState } from '../editor/editState';
import type { Photo } from '../editor/photo';
import { useHistory } from '../editor/useHistory';
import type { Display } from '../gpu/display';
import type { MaskData } from '../gpu/core';
import { setKeepRawMasks, toMaskData } from '../vision/personLayer';
import { WarpEngine } from '../warp/engine';
import type { LiquifyStroke } from '../warp/liquify';
import { AdjustPanel } from './AdjustPanel';
import { ConfirmDialog } from './ConfirmDialog';
import { ExportPanel } from './ExportPanel';
import { HairPanel } from './HairPanel';
import { usePersonLayer } from './usePersonLayer';
import { LiquifyPanel } from './LiquifyPanel';
import { Viewport, type ViewportHandle } from './Viewport';
import { useDisplay } from './useDisplay';
import { DEFAULT_SIZE, ringRadiusCss, useLiquifyBrush, type BrushSettings } from './useLiquifyBrush';

type Tab = 'adjust' | 'face' | 'body' | 'hair' | 'export';
const TABS: { id: Tab; label: MessageKey; icon: LucideIcon; soon?: MessageKey }[] = [
  { id: 'adjust', label: 'tabs.adjust', icon: SlidersHorizontal },
  { id: 'face', label: 'tabs.face', icon: Smile, soon: 'soon.face' },
  { id: 'body', label: 'tabs.body', icon: PersonStanding },
  { id: 'hair', label: 'tabs.hair', icon: Scissors },
  { id: 'export', label: 'tabs.export', icon: Download },
];

const BRUSH_KEY = 'be.brush2'; // v2: Classic became the default (v0.5.5)

/** Tool and style are remembered; sizes start at the middle each time the editor opens. */
function loadBrush(): BrushSettings {
  const s = DEFAULT_SIZE;
  const d: BrushSettings = { tool: 'push', style: 'classic', sizes: { push: s, bloat: s, pinch: s, restore: s } };
  try {
    const saved = JSON.parse(localStorage.getItem(BRUSH_KEY) ?? '{}');
    return { ...d, tool: saved.tool ?? d.tool, style: saved.style ?? d.style };
  } catch {
    return d;
  }
}

interface Props {
  photo: Photo;
  onClose: () => void;
}

export function Editor({ photo, onClose }: Props) {
  const { t } = useI18n();
  const history = useHistory();
  const viewport = useRef<ViewportHandle>(null);
  const [tab, setTab] = useState<Tab>('adjust');
  const [comparing, setComparing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [debug] = useState(isDebugEnabled);
  const [brush, setBrush] = useState<BrushSettings>(loadBrush);
  const [sizePreview, setSizePreview] = useState(false);
  const engine = useMemo(() => new WarpEngine(photo.working.width, photo.working.height), [photo]);
  const lWork = Math.max(photo.working.width, photo.working.height);

  // Person layer (masks): prepared the first time the Hair tab opens.
  const [person, setPerson] = useState(0);
  const [showHair, setShowHair] = useState(false);
  const [debugView, setDebugView] = useState(0);
  const [refined, setRefined] = useState(true);
  setKeepRawMasks(debug); // raw masks are kept only for the debug comparison
  const people = usePersonLayer(photo, tab === 'hair');
  // Select the most prominent person when the layer arrives.
  useEffect(() => {
    if (people.layer) setPerson(people.layer.primary);
  }, [people.layer]);
  const maskData = useMemo<MaskData | null>(() => (people.layer ? toMaskData(people.layer, !refined) : null), [people.layer, refined]);
  const maskView = tab === 'hair' && !comparing ? debugView || (showHair ? 1 : 0) : 0;
  const maskRef = useRef({ data: maskData, view: maskView, person });
  maskRef.current = { data: maskData, view: maskView, person };

  // Latest edit for the display's first frame (the display is created asynchronously).
  const editRef = useRef(history.edit);
  editRef.current = history.edit;
  const onDisplayReady = useCallback(
    (d: Display) => {
      engine.sync(editRef.current);
      d.dabTimes = () => engine.liquify.dabTimes;
      d.setLayers(engine.layers());
      d.setEdit(editRef.current, false);
      d.setMasks(maskRef.current.data);
      d.setMaskView(maskRef.current.view, maskRef.current.person);
    },
    [engine],
  );
  const view = useDisplay(
    photo,
    () => viewport.current?.canvas ?? null,
    () => viewport.current?.getView() ?? null,
    onDisplayReady,
    debug,
  );
  const [hdrNotice, setHdrNotice] = useState(false);

  // Tell the user once when HDR display had to switch off.
  useEffect(() => {
    if (!view.hdr.failed) return;
    setHdrNotice(true);
    const id = setTimeout(() => setHdrNotice(false), 5000);
    return () => clearTimeout(id);
  }, [view.hdr.failed]);

  // Every edit change: fields follow the edit (undo/redo of strokes), then redraw.
  useEffect(() => {
    engine.sync(history.edit);
    const d = view.display.current;
    if (!d) return;
    d.setLayers(engine.layers());
    d.setEdit(history.edit, comparing);
  }, [history.edit, comparing, engine, view.display, view.ready]);

  useEffect(() => {
    const d = view.display.current;
    if (!d) return;
    d.setMasks(maskData);
    d.setMaskView(maskView, person);
  }, [maskData, maskView, person, view.display, view.ready]);

  // Hair volume base fields come with the person layer.
  useEffect(() => {
    engine.setHairVolume(people.layer?.maps.hairVol ?? null);
    engine.sync(editRef.current);
    view.display.current?.setLayers(engine.layers());
  }, [people.layer, engine, view.display, view.ready]);

  const onStroke = useCallback(
    (stroke: LiquifyStroke) => history.commit({ ...editRef.current, liquify: [...editRef.current.liquify, stroke] }),
    [history.commit],
  );
  const brushHandlers = useLiquifyBrush(engine, () => view.display.current, lWork, brush, onStroke);

  const setBrushSettings = (b: BrushSettings) => {
    setBrush(b);
    try {
      localStorage.setItem(BRUSH_KEY, JSON.stringify({ tool: b.tool, style: b.style }));
    } catch {
      /* private mode */
    }
  };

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
  // Reset for the open tab (top bar, next to undo/redo); disabled when the tab has nothing to reset.
  const e = history.edit;
  const resetFor: Partial<Record<Tab, { show: boolean; label: MessageKey; next: EditState }>> = {
    adjust: { show: Object.values(e.adjust).some((v) => v !== 0), label: 'adjust.reset', next: { ...e, adjust: NEUTRAL_EDIT.adjust } },
    body: { show: e.liquify.length > 0, label: 'liquify.reset', next: { ...e, liquify: [] } },
    hair: { show: hairActive(e.hair), label: 'hair.reset', next: { ...e, hair: NEUTRAL_EDIT.hair } },
  };
  const reset = resetFor[tab];
  const brushMode = tab === 'body' && !comparing;
  const stats = view.stats;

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
          <button className="icon-btn" onClick={() => reset && history.commit(reset.next)} disabled={!reset?.show} aria-label={t(reset?.label ?? 'common.reset')}>
            <RotateCcw size={19} />
          </button>
        </div>
        <div className="pill">
          {view.hdr.available && (
            <button
              className={`compare-btn hdr-btn${view.hdr.on ? ' active' : ''}`}
              onClick={() => view.hdr.setOn(!view.hdr.on)}
              aria-pressed={view.hdr.on}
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
        <Viewport
          ref={viewport}
          imageWidth={photo.working.width}
          imageHeight={photo.working.height}
          onView={view.onView}
          brush={brushMode ? brushHandlers : null}
        />
        {sizePreview && brushMode && (
          <div className="brush-ring preview" style={{ width: 2 * ringRadiusCss(brush.sizes[brush.tool]), height: 2 * ringRadiusCss(brush.sizes[brush.tool]) }} />
        )}
        {comparing && <span className="badge">{t('editor.original')}</span>}
        {debug && stats && (
          <span className="debug-stats">{t('editor.renderStats', { fps: stats.fps, ms: stats.medianMs, p90: stats.p90Ms, dab: stats.dabMs })}</span>
        )}
        {view.error && <p className="error overlay">{t('editor.glError', { msg: view.error === 'webgpu-unavailable' ? t('editor.noWebGpu') : view.error })}</p>}
        {hdrNotice && <p className="error overlay">{t('editor.hdrFailed')}</p>}
      </div>

      <div className="sheet">
        <section className={`tool-panel ${tab === 'export' ? 'tall' : 'compact'}`}>
          {tab === 'adjust' && <AdjustPanel edit={history.edit} onPreview={history.preview} onCommit={history.commit} />}
          {tab === 'body' && (
            <LiquifyPanel
              edit={history.edit}
              settings={brush}
              onSettings={setBrushSettings}
              onSizePreview={setSizePreview}
              onPreview={history.preview}
              onCommit={history.commit}
              debug={debug}
            />
          )}
          {tab === 'hair' && (
            <HairPanel
              state={people}
              person={person}
              onPerson={setPerson}
              edit={history.edit}
              onPreview={history.preview}
              onCommit={history.commit}
              showHair={showHair}
              onShowHair={setShowHair}
              debug={debug}
              debugView={debugView}
              onDebugView={setDebugView}
              refined={refined}
              onRefined={setRefined}
            />
          )}
          {tab === 'export' && <ExportPanel photo={photo} edit={history.committed} warp={engine} />}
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
