import { useI18n, type MessageKey } from '../i18n';
import { ADJUST_KEYS, NEUTRAL_EDIT, withAdjust, type EditState } from '../editor/editState';
import { Slider } from './Slider';

interface Props {
  edit: EditState;
  onPreview: (e: EditState) => void;
  onCommit: (e?: EditState) => void;
}

/** Basic light and colour; also exercises the render pipeline and undo/redo before the beauty tools land. */
export function AdjustPanel({ edit, onPreview, onCommit }: Props) {
  const { t } = useI18n();
  const changed = ADJUST_KEYS.some((k) => edit.adjust[k] !== 0);

  return (
    <div className="panel">
      {ADJUST_KEYS.map((key) => (
        <Slider
          key={key}
          label={t(`adjust.${key}` as MessageKey)}
          value={edit.adjust[key]}
          min={-100}
          max={100}
          onChange={(v) => onPreview(withAdjust(edit, key, v))}
          onCommit={(v) => onCommit(withAdjust(edit, key, v))}
        />
      ))}
      <button className="ghost" disabled={!changed} onClick={() => onCommit({ ...edit, adjust: NEUTRAL_EDIT.adjust })}>
        {t('adjust.reset')}
      </button>
    </div>
  );
}
