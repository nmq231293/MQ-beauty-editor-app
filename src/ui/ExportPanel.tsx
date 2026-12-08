import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Share } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import type { EditState } from '../editor/editState';
import type { Photo } from '../editor/photo';
import {
  canKeepHdr,
  canKeepMetadata,
  estimateSize,
  exportPhoto,
  FORMATS,
  formatInfo,
  resolveLongSide,
  type ExportFormat,
  type ExportResult,
  type ExportStage,
  type SizePreset,
} from '../editor/exporter';
import { fitLongSide } from '../editor/limits';
import { Slider } from './Slider';

interface Props {
  photo: Photo;
  edit: EditState;
  displayCanvas: () => HTMLCanvasElement | null;
}

const PRESETS: SizePreset[] = ['original', '3840', '2048', '1080', 'custom'];
const SETTINGS_KEY = 'be.export';

interface Settings {
  format: ExportFormat;
  quality: number;
  preset: SizePreset;
  custom: number;
  strip: boolean;
  hdr: boolean;
}

const DEFAULTS: Settings = { format: 'jpeg', quality: 95, preset: 'original', custom: 1600, strip: true, hdr: true };

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

export function formatBytes(n: number, lang: string): string {
  const fmt = (v: number, d: number) => v.toLocaleString(lang, { maximumFractionDigits: d });
  if (n < 1024 * 1024) return `${fmt(n / 1024, 0)} KB`;
  return `${fmt(n / 1024 / 1024, 1)} MB`;
}

export function ExportPanel({ photo, edit, displayCanvas }: Props) {
  const { t, lang } = useI18n();
  const [s, setS] = useState<Settings>(loadSettings);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [stage, setStage] = useState<ExportStage | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const estimateSeq = useRef(0);

  const update = (patch: Partial<Settings>) => {
    setS((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
    setResult(null);
  };

  const info = formatInfo(s.format);
  const { longSide, capped } = resolveLongSide(photo, s.preset, s.custom);
  const outSize = fitLongSide(photo.width, photo.height, longSide);
  const keepPossible = canKeepMetadata(photo, s.format);
  const hdrPossible = canKeepHdr(photo, s.format);
  const opts = { format: s.format, quality: s.quality, longSide, stripMetadata: s.strip, hdr: s.hdr };

  // Debounced size estimate; AVIF is slow, so wait a little longer.
  useEffect(() => {
    const seq = ++estimateSeq.current;
    setEstimate(null);
    const timer = setTimeout(async () => {
      const canvas = displayCanvas();
      if (!canvas) return;
      try {
        const bytes = await estimateSize(canvas, photo, opts);
        if (seq === estimateSeq.current) setEstimate(bytes);
      } catch (err) {
        console.warn('[export] estimate failed', err);
      }
    }, s.format === 'avif' ? 700 : 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.format, s.quality, longSide, edit, photo]);

  const run = async () => {
    setError(null);
    setResult(null);
    try {
      const r = await exportPhoto(photo, edit, opts, setStage);
      console.info(
        `[export] ${r.file.name} ${r.width}x${r.height} ${r.file.size} B (estimate ${estimate ?? '?'} B) in ${Math.round(r.ms)} ms, profile=${r.colorProfile}`,
        r.hdr ? `hdr: gain map ${r.hdr.gainMapWidth}x${r.hdr.gainMapHeight} ${r.hdr.gainMapBytes} B, +${Math.round(r.hdr.ms)} ms` : `hdr: none${r.hdrError ? ` (${r.hdrError})` : ''}`,
      );
      setResult(r);
    } catch (err) {
      console.error('[export] failed', err);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStage(null);
    }
  };

  const share = async () => {
    if (!result) return;
    const data = { files: [result.file] };
    if (navigator.canShare?.(data)) {
      try {
        await navigator.share(data);
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return; // user closed the sheet
        console.warn('[export] share failed, falling back to download', err);
      }
    }
    download();
  };

  const download = () => {
    if (!result) return;
    const url = URL.createObjectURL(result.file);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const busy = stage !== null;

  return (
    <div className="panel">
      <div className="field">
        <span className="field-label">{t('export.format')}</span>
        <div className="segmented wide" role="radiogroup">
          {FORMATS.map((f) => (
            <button key={f.id} role="radio" aria-checked={s.format === f.id} className={s.format === f.id ? 'active' : ''} onClick={() => update({ format: f.id })}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {info.lossy ? (
        <Slider label={t('export.quality')} value={s.quality} min={10} max={100} onChange={(v) => update({ quality: v })} />
      ) : (
        <p className="muted small">{t('export.pngLossless')}</p>
      )}
      {info.lossy && s.quality < 90 && <p className="muted small">{t('export.qualityHint')}</p>}

      <div className="field">
        <span className="field-label">{t('export.size')}</span>
        <div className="chips">
          {PRESETS.map((p) => (
            <button key={p} className={`chip${s.preset === p ? ' active' : ''}`} onClick={() => update({ preset: p })}>
              {t(`export.size.${p}` as MessageKey)}
            </button>
          ))}
        </div>
        {s.preset === 'custom' && (
          <label className="row">
            <span>{t('export.customLongSide')}</span>
            <input
              className="num-input"
              type="number"
              inputMode="numeric"
              min={16}
              max={Math.max(photo.width, photo.height)}
              value={s.custom}
              onChange={(e) => update({ custom: Math.max(16, Number(e.target.value) || 16) })}
            />
          </label>
        )}
        <p className="muted small">
          {t('export.output', { w: outSize.width, h: outSize.height })}
          {capped && ` · ${t('export.cappedNote')}`}
        </p>
      </div>

      <label className="row toggle">
        <span>{t('export.strip')}</span>
        <input type="checkbox" checked={s.strip} onChange={(e) => update({ strip: e.target.checked })} />
      </label>
      {!s.strip && !keepPossible && <p className="muted small">{t('export.keepUnsupported')}</p>}
      {photo.exif?.hasLocation && s.strip && <p className="muted small">{t('export.locationRemoved')}</p>}

      {photo.gainMap &&
        (hdrPossible ? (
          <>
            <label className="row toggle">
              <span>{t('export.hdr')}</span>
              <input type="checkbox" checked={s.hdr} onChange={(e) => update({ hdr: e.target.checked })} />
            </label>
            <p className="muted small">{t(s.hdr ? 'export.hdrHint' : 'export.hdrOff')}</p>
          </>
        ) : (
          <p className="muted small">{t('export.hdrJpegOnly', { format: info.label })}</p>
        ))}

      <p className="estimate">
        <span>{t('export.estimate')}</span>
        <strong>{estimate === null ? '…' : `≈ ${formatBytes(estimate, lang)}`}</strong>
      </p>

      <button className="primary block" onClick={run} disabled={busy}>
        {busy ? <Loader2 size={18} className="spin" /> : <Download size={18} />}
        {busy ? t(`export.stage.${stage}` as MessageKey) : t('export.run')}
      </button>

      {error && <p className="error">{t('export.failed', { msg: error })}</p>}

      {result && (
        <div className="result">
          <p>
            <strong>{result.file.name}</strong>
            <br />
            {result.width}×{result.height} · {formatBytes(result.file.size, lang)} · {(result.ms / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} s
            <br />
            <span className="muted small">
              {result.colorProfile ? t('export.profileYes') : t('export.profileNo')} ·{' '}
              {result.metadataKept ? t('export.metaKept') : t('export.metaStripped')}
              {result.hdr && (
                <>
                  <br />
                  {t('export.resultHdr', {
                    w: result.hdr.gainMapWidth,
                    h: result.hdr.gainMapHeight,
                    s: (result.hdr.ms / 1000).toLocaleString(lang, { maximumFractionDigits: 2 }),
                  })}
                </>
              )}
              {!result.hdr && photo.gainMap && (
                <>
                  <br />
                  {result.hdrError ? t('export.hdrFailed', { msg: result.hdrError }) : t('export.resultSdr')}
                </>
              )}
            </span>
          </p>
          <div className="row-buttons">
            <button className="primary" onClick={share}>
              <Share size={18} />
              {t('export.save')}
            </button>
            <button className="ghost" onClick={download}>
              <Download size={18} />
              {t('export.download')}
            </button>
          </div>
          <p className="muted small">{t('export.saveHint')}</p>
        </div>
      )}
    </div>
  );
}
