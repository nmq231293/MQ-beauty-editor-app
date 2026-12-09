import { Eye, EyeOff, RotateCw, User } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { MODEL_DOWNLOAD_MB, gpuPreferred } from '../vision/models';
import type { PersonLayerState } from './usePersonLayer';
import { ProgressRing } from './ProgressRing';

/** Debug views of the person layer (values match the shader's mask view). */
export const MASK_VIEWS: { id: number; label: MessageKey }[] = [
  { id: 1, label: 'hair.view.hair' },
  { id: 2, label: 'hair.view.people' },
  { id: 3, label: 'hair.view.edges' },
  { id: 4, label: 'hair.view.hairEdges' },
  { id: 5, label: 'hair.view.matte' },
];

interface Props {
  state: PersonLayerState;
  person: number;
  onPerson: (i: number) => void;
  showHair: boolean;
  onShowHair: (v: boolean) => void;
  debug: boolean;
  debugView: number;
  onDebugView: (v: number) => void;
  refined: boolean;
  onRefined: (v: boolean) => void;
}

/** Hair tab (Phase 2b part 1): prepares the masks and shows the detected hair. */
export function HairPanel({ state, person, onPerson, showHair, onShowHair, debug, debugView, onDebugView, refined, onRefined }: Props) {
  const { t } = useI18n();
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
  const ms = layer.ms;
  const r = (v: number | undefined) => Math.round(v ?? 0);
  return (
    <div className="panel tight">
      <div className="tool-row">
        <button className={`chip tool-chip${showHair ? ' active' : ''}`} aria-pressed={showHair} onClick={() => onShowHair(!showHair)}>
          {showHair ? <Eye size={16} /> : <EyeOff size={16} />}
          {t('hair.showArea')}
        </button>
        {n > 1 &&
          layer.persons.map((_, i) => (
            <button key={i} className={`chip tool-chip${person === i ? ' active' : ''}`} aria-pressed={person === i} onClick={() => onPerson(i)}>
              <User size={16} />
              {t('hair.person', { n: i + 1 })}
            </button>
          ))}
      </div>
      <p className="muted small panel-hint">{t(n === 0 ? 'hair.noPose' : 'hair.hint')}</p>
      {debug && (
        <div className="debug-box">
          <div className="tool-row">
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
              n,
              total: r(ms.total),
              load: r(ms.load),
              pose: r(ms.pose),
              seg: r(ms.segment),
              crops: r(ms.crops),
              refine: r(ms.refine),
            })}
          </p>
        </div>
      )}
    </div>
  );
}
