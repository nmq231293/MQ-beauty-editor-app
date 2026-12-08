import { useState } from 'react';
import { Contrast, Droplet, RotateCcw, Sun, Thermometer, type LucideIcon } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { ADJUST_KEYS, NEUTRAL_EDIT, withAdjust, type AdjustKey, type EditState } from '../editor/editState';
import { Slider } from './Slider';

interface Props {
  edit: EditState;
  onPreview: (e: EditState) => void;
  onCommit: (e?: EditState) => void;
}

const ICONS: Record<AdjustKey, LucideIcon> = {
  exposure: Sun,
  contrast: Contrast,
  saturation: Droplet,
  warmth: Thermometer,
};

/** Compact layout: pick a tool from the row, one slider below. Keeps the photo large. */
export function AdjustPanel({ edit, onPreview, onCommit }: Props) {
  const { t } = useI18n();
  const [active, setActive] = useState<AdjustKey>('exposure');
  const changed = ADJUST_KEYS.some((k) => edit.adjust[k] !== 0);

  return (
    <div className="panel tight">
      <div className="tool-row" role="tablist">
        {ADJUST_KEYS.map((key) => {
          const Icon = ICONS[key];
          return (
            <button
              key={key}
              role="tab"
              aria-selected={active === key}
              className={`chip tool-chip${active === key ? ' active' : ''}`}
              onClick={() => setActive(key)}
            >
              <Icon size={16} />
              {t(`adjust.${key}` as MessageKey)}
              {edit.adjust[key] !== 0 && <span className="dot" />}
            </button>
          );
        })}
        <button
          className="chip"
          disabled={!changed}
          onClick={() => onCommit({ ...edit, adjust: NEUTRAL_EDIT.adjust })}
          aria-label={t('adjust.reset')}
        >
          <RotateCcw size={16} />
          {t('adjust.reset')}
        </button>
      </div>
      <Slider
        label={t(`adjust.${active}` as MessageKey)}
        value={edit.adjust[active]}
        min={-100}
        max={100}
        onChange={(v) => onPreview(withAdjust(edit, active, v))}
        onCommit={(v) => onCommit(withAdjust(edit, active, v))}
      />
    </div>
  );
}
