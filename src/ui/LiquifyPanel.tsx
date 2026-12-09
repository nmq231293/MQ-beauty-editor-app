import { Eraser, Expand, Hand, RotateCcw, Shrink, type LucideIcon } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { withTest, type EditState } from '../editor/editState';
import { LIQUIFY_TOOLS, type LiquifyTool, type PushStyle } from '../warp/liquify';
import { Slider } from './Slider';
import type { BrushSettings } from './useLiquifyBrush';

interface Props {
  edit: EditState;
  settings: BrushSettings;
  onSettings: (s: BrushSettings) => void;
  /** Show the brush ring while the size slider moves. */
  onSizePreview: (active: boolean) => void;
  onPreview: (e: EditState) => void;
  onCommit: (e?: EditState) => void;
  debug: boolean;
}

const ICONS: Record<LiquifyTool, LucideIcon> = { push: Hand, bloat: Expand, pinch: Shrink, restore: Eraser };
const PUSH_STYLES: PushStyle[] = ['standard', 'classic'];

/** Manual reshape: brush tools, size and strength. Drawing happens on the photo. */
export function LiquifyPanel({ edit, settings, onSettings, onSizePreview, onPreview, onCommit, debug }: Props) {
  const { t } = useI18n();
  const set = (patch: Partial<BrushSettings>) => onSettings({ ...settings, ...patch });
  // Classic follows the finger exactly, so it has no strength.
  const classic = settings.tool === 'push' && settings.pushStyle === 'classic';

  return (
    <div className="panel tight">
      <div className="tool-row" role="tablist">
        {LIQUIFY_TOOLS.map((tool) => {
          const Icon = ICONS[tool];
          return (
            <button
              key={tool}
              role="tab"
              aria-selected={settings.tool === tool}
              className={`chip tool-chip${settings.tool === tool ? ' active' : ''}`}
              onClick={() => set({ tool })}
            >
              <Icon size={16} />
              {t(`liquify.${tool}` as MessageKey)}
            </button>
          );
        })}
        <button className="chip" disabled={!edit.liquify.length} onClick={() => onCommit({ ...edit, liquify: [] })} aria-label={t('liquify.resetHint')}>
          <RotateCcw size={16} />
          {t('liquify.reset')}
        </button>
      </div>
      {settings.tool === 'push' && (
        <div className="segmented wide small" role="radiogroup" aria-label={t('liquify.pushStyle')} style={{ '--n': 2 } as React.CSSProperties}>
          {PUSH_STYLES.map((st) => (
            <button key={st} role="radio" aria-checked={settings.pushStyle === st} className={settings.pushStyle === st ? 'active' : ''} onClick={() => set({ pushStyle: st })}>
              {t(`liquify.style.${st}` as MessageKey)}
            </button>
          ))}
        </div>
      )}
      <div className={classic ? 'single-slider' : 'slider-pair'}>
        <Slider
          label={t('liquify.size')}
          value={settings.size}
          min={1}
          max={100}
          onChange={(v) => {
            onSizePreview(true);
            set({ size: v });
          }}
          onCommit={() => onSizePreview(false)}
        />
        {!classic && <Slider label={t('liquify.strength')} value={settings.strength} min={1} max={100} onChange={(v) => set({ strength: v })} />}
      </div>
      <p className="muted small panel-hint">{t(classic ? 'liquify.hintClassic' : 'liquify.hint')}</p>
      {debug && (
        <div className="debug-box">
          <p className="muted small">{t('liquify.testTitle')}</p>
          <Slider
            label={t('liquify.testBulge')}
            value={edit.test.bulge}
            min={-100}
            max={100}
            onChange={(v) => onPreview(withTest(edit, 'bulge', v))}
            onCommit={(v) => onCommit(withTest(edit, 'bulge', v))}
          />
          <Slider
            label={t('liquify.testSqueeze')}
            value={edit.test.squeeze}
            min={-100}
            max={100}
            onChange={(v) => onPreview(withTest(edit, 'squeeze', v))}
            onCommit={(v) => onCommit(withTest(edit, 'squeeze', v))}
          />
        </div>
      )}
    </div>
  );
}
