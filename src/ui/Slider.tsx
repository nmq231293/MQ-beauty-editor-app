import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../i18n';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Live update while dragging. */
  onChange: (v: number) => void;
  /** Drag finished or a value was typed: one undo step. */
  onCommit?: (v: number) => void;
  disabled?: boolean;
}

/** Range slider with the number shown; tap the number to type an exact value. */
export function Slider({ label, value, min, max, step = 1, onChange, onCommit, disabled }: Props) {
  const { t } = useI18n();
  const id = useId();
  const rangeRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  // The native "change" event fires once on release (React's onChange fires on every input).
  useEffect(() => {
    const el = rangeRef.current;
    if (!el) return;
    const onEnd = () => commitRef.current?.(Number(el.value));
    el.addEventListener('change', onEnd);
    return () => el.removeEventListener('change', onEnd);
  }, []);

  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));

  const startEdit = () => {
    if (disabled) return;
    setText(String(value));
    setEditing(true);
  };

  const finishEdit = () => {
    const v = Number(text.replace(',', '.'));
    setEditing(false);
    if (Number.isFinite(v)) {
      const c = clamp(v);
      onChange(c);
      onCommit?.(c);
    }
  };

  const fillPct = ((value - min) / (max - min)) * 100;
  const zeroPct = ((Math.min(max, Math.max(min, 0)) - min) / (max - min)) * 100;
  const lo = Math.min(fillPct, zeroPct);
  const hi = Math.max(fillPct, zeroPct);

  return (
    <div className={`slider${disabled ? ' disabled' : ''}`}>
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        {editing ? (
          <span className="slider-edit">
            {min < 0 && (
              <button
                type="button"
                className="chip"
                aria-label={t('slider.toggleSign')}
                onPointerDown={(e) => e.preventDefault()} // keep the keyboard open
                onClick={() => setText((s) => (s.startsWith('-') ? s.slice(1) : `-${s}`))}
              >
                ±
              </button>
            )}
            <input
              className="slider-input"
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={finishEdit}
              onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
            />
          </span>
        ) : (
          <button type="button" className="slider-value" onClick={startEdit} aria-label={t('slider.typeValue', { label })}>
            {value > 0 && min < 0 ? `+${value}` : value}
          </button>
        )}
      </div>
      <input
        ref={rangeRef}
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--lo': `${lo}%`, '--hi': `${hi}%` } as React.CSSProperties}
      />
    </div>
  );
}
