import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { useI18n } from '../i18n';

interface Props {
  children: ReactNode;
  /** Spoken label; the button itself shows a short "Reset". */
  resetLabel: string;
  resetDisabled: boolean;
  onReset: () => void;
}

/** Tool chips that scroll sideways, with Reset pinned at the right so it is always in reach. */
export function ToolRow({ children, resetLabel, resetDisabled, onReset }: Props) {
  const { t } = useI18n();
  return (
    <div className="tool-row-wrap">
      <div className="tool-row" role="tablist">
        {children}
      </div>
      <button className="reset-btn" disabled={resetDisabled} onClick={onReset} aria-label={resetLabel}>
        <RotateCcw size={16} />
        <span>{t('common.reset')}</span>
      </button>
    </div>
  );
}
