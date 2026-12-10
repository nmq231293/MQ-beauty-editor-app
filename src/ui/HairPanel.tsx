import { useEffect, useRef, useState } from 'react';
import { Ban, Blend, Cloud, Eye, EyeOff, Palette, RotateCw, Sparkle, User, type LucideIcon } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { DEFAULT_LOOK, volumeOf, withHairLook, type EditState, type HairLook } from '../editor/editState';
import { customColor, HAIR_PRESETS, presetColor, swatchHex, type HairColor } from '../hair/color';
import { MODEL_DOWNLOAD_MB, gpuPreferred } from '../vision/models';
import type { PersonLayerState } from './usePersonLayer';
import { ProgressRing } from './ProgressRing';
import { Slider } from './Slider';

/** Debug views of the person layer (values match the shader's mask view). */
export const MASK_VIEWS: { id: number; label: MessageKey }[] = [
  { id: 1, label: 'hair.view.hair' },
  { id: 2, label: 'hair.view.people' },
  { id: 3, label: 'hair.view.edges' },
  { id: 4, label: 'hair.view.hairEdges' },
  { id: 5, label: 'hair.view.matte' },
  { id: 6, label: 'hair.view.skin' },
  { id: 7, label: 'hair.view.rootTip' },
  { id: 8, label: 'hair.view.volume' },
];

type HairTool = 'color' | 'ombre' | 'shine' | 'volume';
const TOOLS: { id: HairTool; icon: LucideIcon }[] = [
  { id: 'color', icon: Palette },
  { id: 'ombre', icon: Blend },
  { id: 'shine', icon: Sparkle },
  { id: 'volume', icon: Cloud },
];

interface Props {
  state: PersonLayerState;
  person: number;
  onPerson: (i: number) => void;
  edit: EditState;
  onPreview: (e: EditState) => void;
  onCommit: (e?: EditState) => void;
  debug: boolean;
  debugView: number;
  onDebugView: (v: number) => void;
  showHair: boolean;
  onShowHair: (v: boolean) => void;
  refined: boolean;
  onRefined: (v: boolean) => void;
}

/** Hair tab: colour, ombré, shine and volume for the selected person's hair. */
export function HairPanel(props: Props) {
  const { state, person, onPerson, edit, onPreview, onCommit, debug } = props;
  const { t } = useI18n();
  const [tool, setTool] = useState<HairTool>('color');
  const { layer, progress, error } = state;

  if (error) {
    return (
      <div className="panel tight">
        <p className="error panel-hint">{t(`hair.error.${error}` as MessageKey)}</p>
        <div className="chips panel-pad">
          <button className="chip" onClick={state.retry}>
            <RotateCw size={16} />
            {t('hair.retry')}
          </button>
        </div>
      </div>
    );
  }

  if (!layer) {
    const p = progress;
    const label = !p ? 'hair.prep.init' : p.stage === 'download' ? 'hair.prep.download' : p.stage === 'init' ? 'hair.prep.init' : p.stage === 'detect' ? 'hair.prep.detect' : 'hair.prep.refine';
    return (
      <div className="panel tight">
        <div className="prep-row">
          <ProgressRing value={p?.fraction ?? 0} />
          <div>
            <p className="prep-title">{t(label as MessageKey, { mb: MODEL_DOWNLOAD_MB })}</p>
            <p className="muted small">{t(p?.downloading ? 'hair.prep.firstTime' : 'hair.prep.note')}</p>
          </div>
        </div>
      </div>
    );
  }

  const n = layer.persons.length;
  const k = n ? Math.min(person, n - 1) : 0;
  const look: HairLook = edit.hair.looks[k] ?? DEFAULT_LOOK;
  const preview = (patch: Partial<HairLook>) => onPreview(withHairLook(edit, k, patch));
  const commit = (patch: Partial<HairLook>) => onCommit(withHairLook(edit, k, patch));
  const used: Record<HairTool, boolean> = { color: !!look.color, ombre: !!look.tips, shine: look.shine > 0, volume: volumeOf(look) > 0 };
  const noOutline = !layer.maps.hairVol.fields[k];
  const colorName = (c: HairColor | null) => (!c ? '' : c.id.startsWith('custom:') ? t('hair.custom') : t(`hair.color.${c.id}` as MessageKey));

  return (
    <div className="panel tight">
      <div className="tool-row" role="tablist">
        {TOOLS.map(({ id, icon: Icon }) => (
          <button key={id} role="tab" aria-selected={tool === id} className={`chip tool-chip${tool === id ? ' active' : ''}`} onClick={() => setTool(id)}>
            <Icon size={16} />
            {t(`hair.tool.${id}` as MessageKey)}
            {used[id] && <span className="dot" />}
          </button>
        ))}
      </div>

      {n > 1 && (
        <div className="tool-row person-row" role="radiogroup" aria-label={t('hair.whose')}>
          {layer.persons.map((_, i) => (
            <button key={i} role="radio" aria-checked={k === i} className={`chip small-chip${k === i ? ' active' : ''}`} onClick={() => onPerson(i)}>
              <User size={14} />
              {t('hair.person', { n: i + 1 })}
            </button>
          ))}
        </div>
      )}

      {tool === 'color' && (
        <>
          <Swatches
            value={look.color}
            noneLabel={t('hair.none')}
            customLabel={t('hair.custom')}
            nameOf={(id) => t(`hair.color.${id}` as MessageKey)}
            onPick={(c) => commit({ color: c })}
            onPreview={(c) => preview({ color: c })}
          />
          <Slider
            label={look.color ? colorName(look.color) : t('hair.amount')}
            value={look.amount}
            min={0}
            max={100}
            disabled={!look.color}
            onChange={(v) => preview({ amount: v })}
            onCommit={(v) => commit({ amount: v })}
          />
        </>
      )}

      {tool === 'ombre' && (
        <>
          <Swatches
            value={look.tips}
            noneLabel={t('hair.noOmbre')}
            customLabel={t('hair.custom')}
            nameOf={(id) => t(`hair.color.${id}` as MessageKey)}
            onPick={(c) => commit({ tips: c })}
            onPreview={(c) => preview({ tips: c })}
          />
          <Slider
            label={t('hair.length')}
            value={look.length}
            min={0}
            max={100}
            disabled={!look.tips}
            onChange={(v) => preview({ length: v })}
            onCommit={(v) => commit({ length: v })}
          />
        </>
      )}

      {tool === 'shine' && (
        <Slider label={t('hair.shine')} value={look.shine} min={0} max={100} onChange={(v) => preview({ shine: v })} onCommit={(v) => commit({ shine: v })} />
      )}

      {tool === 'volume' && (
        <Slider
          label={t('hair.volume')}
          value={volumeOf(look)}
          min={0}
          max={100}
          disabled={noOutline}
          onChange={(v) => preview({ volume: v })}
          onCommit={(v) => commit({ volume: v })}
        />
      )}

      <p className="muted small panel-hint">
        {n === 0
          ? t(tool === 'volume' ? 'hair.volumeNoPerson' : 'hair.noPose')
          : tool === 'volume' && noOutline
            ? t('hair.volumeNone')
            : (tool === 'color' && !look.color) || (tool === 'ombre' && !look.tips)
              ? t('hair.pickFirst')
              : t(`hair.hint.${tool}` as MessageKey)}
      </p>

      {debug && <DebugBox {...props} />}
    </div>
  );
}

interface SwatchProps {
  value: HairColor | null;
  noneLabel: string;
  customLabel: string;
  nameOf: (id: string) => string;
  onPick: (c: HairColor | null) => void;
  onPreview: (c: HairColor | null) => void;
}

/** "None" + preset colours + a custom colour picker (the native one on iOS). */
function Swatches({ value, noneLabel, customLabel, nameOf, onPick, onPreview }: SwatchProps) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const custom = value?.id.startsWith('custom:') ? value : null;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  // The native "change" event fires once when the picker closes: one undo step.
  useEffect(() => {
    const el = pickerRef.current;
    if (!el) return;
    const onEnd = () => pickRef.current(customColor(el.value));
    el.addEventListener('change', onEnd);
    return () => el.removeEventListener('change', onEnd);
  }, []);

  return (
    <div className="swatch-row" role="radiogroup">
      <button role="radio" aria-checked={!value} aria-label={noneLabel} title={noneLabel} className={`swatch none${!value ? ' active' : ''}`} onClick={() => onPick(null)}>
        <Ban size={18} />
      </button>
      {HAIR_PRESETS.map((p) => (
        <button
          key={p.id}
          role="radio"
          aria-checked={value?.id === p.id}
          aria-label={nameOf(p.id)}
          title={nameOf(p.id)}
          className={`swatch${value?.id === p.id ? ' active' : ''}`}
          style={{ background: p.hex }}
          onClick={() => onPick(presetColor(p))}
        />
      ))}
      <label className={`swatch custom${custom ? ' active' : ''}`} aria-label={customLabel} title={customLabel} style={custom ? { background: swatchHex(custom) } : undefined}>
        <input ref={pickerRef} type="color" defaultValue={custom ? swatchHex(custom) : '#8c6a52'} onInput={(e) => onPreview(customColor((e.target as HTMLInputElement).value))} />
      </label>
    </div>
  );
}

function DebugBox({ state, debugView, onDebugView, showHair, onShowHair, refined, onRefined }: Props) {
  const { t } = useI18n();
  const layer = state.layer!;
  const ms = layer.ms;
  const r = (v: number | undefined) => Math.round(v ?? 0);
  const m = layer.maps.hairModel;
  const f = (v: number) => v.toFixed(2);
  const vol = layer.maps.hairVol.info;
  const head = (k: number) => Math.max(1e-6, layer.persons[k].head);
  const stats = layer.persons
    .map((_, k) => {
      const o = k * 16;
      const v = vol[k];
      const grow = v ? `, volume ${Math.round((100 * v.grow) / head(k))}% head (J ${f(v.jac)}${v.scale < 1 ? ` → ×${f(v.scale)}` : ''})` : '';
      return `#${k + 1} hair L ${f(m[o])}±${f(m[o + 3])}, skin L ${f(m[o + 6])}±${f(m[o + 9])}, gate ${f(m[o + 12])}${grow}`;
    })
    .join(' · ');
  return (
    <div className="debug-box">
      <div className="tool-row">
        <button className={`chip tool-chip${showHair ? ' active' : ''}`} aria-pressed={showHair} onClick={() => onShowHair(!showHair)}>
          {showHair ? <Eye size={16} /> : <EyeOff size={16} />}
          {t('hair.showArea')}
        </button>
        {MASK_VIEWS.map((v) => (
          <button key={v.id} className={`chip tool-chip${debugView === v.id ? ' active' : ''}`} onClick={() => onDebugView(debugView === v.id ? 0 : v.id)}>
            {t(v.label)}
          </button>
        ))}
        <button className={`chip tool-chip${refined ? ' active' : ''}`} aria-pressed={refined} onClick={() => onRefined(!refined)}>
          {t('hair.refined')}
        </button>
        <button
          className={`chip tool-chip${gpuPreferred() ? ' active' : ''}`}
          aria-pressed={gpuPreferred()}
          onClick={() => {
            try {
              if (gpuPreferred()) localStorage.removeItem('be.visionGpu');
              else localStorage.setItem('be.visionGpu', '1');
            } catch {
              /* private mode */
            }
            state.restart();
          }}
        >
          {t('hair.gpu')}
        </button>
      </div>
      <p className="muted small panel-hint">
        {t('hair.debugTimes', {
          d: layer.delegate,
          n: layer.persons.length,
          total: r(ms.total),
          load: r(ms.load),
          pose: r(ms.pose),
          seg: r(ms.segment),
          crops: r(ms.crops),
          refine: r(ms.refine),
        })}
      </p>
      <p className="muted small panel-hint">{t('hair.debugStats', { stats })}</p>
    </div>
  );
}
