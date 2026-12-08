// HDR lab (debug only, Phase 1b spike): which gain-map formats the phones produce,
// whether Safari decodes them, whether our JPEGs show HDR, and whether a WebGPU HDR
// canvas works. Everything ends up in one JSON report to paste into the chat.
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ClipboardCopy, FlaskConical, ImagePlus, Loader2, Share } from 'lucide-react';
import { useI18n, type MessageKey } from '../i18n';
import { decodeImage, releaseImage } from '../editor/canvas';
import { sniffFormat } from '../editor/photo';
import { decodeGainMap, probeGainMap, toInternal, type DecodeMethod } from '../hdr/gainmap';
import { buildChart } from '../hdr/testChart';
import { runWebGpuHdrTest, type WebGpuHdrResult } from '../hdr/webgpuProbe';

const ACCEPT = 'image/*,.heic,.heif,.avif,.webp';

interface DecodeTry {
  method: DecodeMethod;
  ok: boolean;
  ms?: number;
  width?: number;
  height?: number;
  aspectMatches?: boolean;
  raw?: { min: number; max: number; mean: number };
  internal?: { min: number; max: number; mean: number; ms: number };
  error?: string;
  thumb?: string;
}

interface PhotoResult {
  name: string;
  type: string;
  bytes: number;
  sniffed: string;
  primary?: { width: number; height: number };
  probeMs: number;
  gainMap: Record<string, unknown> | null;
  report: Record<string, unknown>;
  decodes: DecodeTry[];
}

type Seen = 'yes' | 'no' | undefined;
interface Chart {
  id: 'reference' | 'both' | 'iso' | 'xmp';
  file: File;
  url: string;
  inApp?: Seen;
  inPhotos?: Seen;
}

function stats(d: Uint8ClampedArray | Uint8Array, stride: number) {
  let min = 255;
  let max = 0;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += stride * 7) {
    const v = d[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    n++;
  }
  return { min, max, mean: Math.round((sum / Math.max(n, 1)) * 10) / 10 };
}

function thumbnail(src: HTMLCanvasElement): string {
  const s = Math.min(1, 220 / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * s);
  c.height = Math.round(src.height * s);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.8);
  c.width = c.height = 0;
  return url;
}

async function analyse(file: File): Promise<PhotoResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const t0 = performance.now();
  const { info, report } = probeGainMap(bytes);
  const probeMs = Math.round(performance.now() - t0);
  const result: PhotoResult = {
    name: file.name,
    type: file.type,
    bytes: file.size,
    sniffed: sniffFormat(bytes),
    probeMs,
    gainMap: info ? { ...info, heic: undefined, jpeg: undefined } : null,
    report,
    decodes: [],
  };

  try {
    const img = await decodeImage(file);
    result.primary = { width: img.naturalWidth, height: img.naturalHeight };
    releaseImage(img);
  } catch {
    // HEIC on desktop: primary not decodable either
  }
  if (!info) return result;

  const methods: DecodeMethod[] = info.container === 'heic' ? ['patch', 'rebuild'] : ['jpeg'];
  for (const method of methods) {
    const tryRes: DecodeTry = { method, ok: false };
    try {
      const dec = await decodeGainMap(file, info, method);
      const c = dec.canvas;
      tryRes.ok = true;
      tryRes.ms = Math.round(dec.ms);
      tryRes.width = c.width;
      tryRes.height = c.height;
      if (result.primary) {
        const a = result.primary.width / result.primary.height;
        tryRes.aspectMatches = Math.abs(a - c.width / c.height) < 0.02 * a;
      }
      const rgba = c.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
      tryRes.raw = stats(rgba, 4);
      const t1 = performance.now();
      const internal = toInternal(c, info);
      tryRes.internal = { ...stats(internal.data, internal.channels), ms: Math.round(performance.now() - t1) };
      tryRes.thumb = thumbnail(c);
      c.width = c.height = 0;
    } catch (err) {
      tryRes.error = err instanceof Error ? err.message : String(err);
    }
    result.decodes.push(tryRes);
  }
  return result;
}

async function shareFile(file: File) {
  const data = { files: [file] };
  if (navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function YesNo({ label, value, onChange }: { label: string; value: Seen; onChange: (v: Seen) => void }) {
  const { t } = useI18n();
  return (
    <div className="row">
      <span className="small">{label}</span>
      <div className="segmented" role="radiogroup">
        {(['yes', 'no'] as const).map((v) => (
          <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(value === v ? undefined : v)}>
            {t(`lab.${v}` as MessageKey)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function HdrLab({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const gpuCanvas = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PhotoResult[]>([]);
  const [charts, setCharts] = useState<Chart[]>([]);
  const [gpu, setGpu] = useState<WebGpuHdrResult | null>(null);
  const [gpuSeen, setGpuSeen] = useState<Seen>();
  const [copyState, setCopyState] = useState<MessageKey | null>(null);

  // Object URLs live until the lab closes (chart answers re-create the list, not the URLs).
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const onFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = [...list];
    for (let i = 0; i < files.length; i++) {
      setBusy(`${t('lab.working')} ${i + 1}/${files.length}`);
      const r = await analyse(files[i]);
      console.info('[hdr-lab]', r.name, r);
      setPhotos((p) => [...p, r]);
    }
    setBusy(null);
    if (input.current) input.current.value = '';
  };

  const makeCharts = async () => {
    setBusy(t('lab.working'));
    try {
      const ref = await fetch(`${import.meta.env.BASE_URL}hdr-test/reference-ultrahdr.jpg`).then((r) => r.blob());
      const list: Chart[] = [{ id: 'reference', file: new File([ref], 'hdr-test-reference.jpg', { type: 'image/jpeg' }), url: '' }];
      for (const [id, opts] of [
        ['both', { iso: true, xmp: true }],
        ['iso', { iso: true, xmp: false }],
        ['xmp', { iso: false, xmp: true }],
      ] as const) {
        list.push({ id, file: await buildChart(opts), url: '' });
      }
      for (const c of list) urls.current.push((c.url = URL.createObjectURL(c.file)));
      setCharts(list);
    } catch (err) {
      console.error('[hdr-lab] charts failed', err);
    } finally {
      setBusy(null);
    }
  };

  const runGpu = async () => {
    const c = gpuCanvas.current;
    if (!c) return;
    c.width = 800;
    c.height = 200;
    setBusy(t('lab.working'));
    const dpr = devicePixelRatio || 1;
    setGpu(await runWebGpuHdrTest(c, { width: Math.round(screen.width * dpr), height: Math.round(screen.height * dpr) }));
    setBusy(null);
  };

  const setSeen = (id: Chart['id'], key: 'inApp' | 'inPhotos', v: Seen) =>
    setCharts((cs) => cs.map((c) => (c.id === id ? { ...c, [key]: v } : c)));

  const report = {
    app: { version: __APP_VERSION__, build: __BUILD_SHA__ },
    device: {
      ua: navigator.userAgent,
      screen: `${screen.width}x${screen.height}@${devicePixelRatio}`,
      dynamicRangeHigh: matchMedia('(dynamic-range: high)').matches,
      videoDynamicRangeHigh: matchMedia('(video-dynamic-range: high)').matches,
      standalone: matchMedia('(display-mode: standalone)').matches,
    },
    photos: photos.map((p) => ({ ...p, decodes: p.decodes.map((d) => ({ ...d, thumb: undefined })) })),
    displayTest: charts.map((c) => ({ id: c.id, bytes: c.file.size, inApp: c.inApp ?? null, inPhotos: c.inPhotos ?? null })),
    webgpu: gpu ? { ...gpu, squaresBrighter: gpuSeen ?? null } : null,
  };
  const json = JSON.stringify(report, null, 1);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopyState('lab.copied');
    } catch {
      setCopyState('lab.copyFailed');
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <button className="icon-btn soft" onClick={onClose} aria-label={t('lab.back')}>
          <ArrowLeft size={20} />
        </button>
        <h1 className="title">
          <FlaskConical size={20} /> {t('lab.title')}
        </h1>
        <span />
      </header>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void onFiles(e.target.files)} />

      <main className="content">
        <p className="muted small">{t('lab.intro')}</p>

        <section className="card">
          <h2>{t('lab.photos')}</h2>
          <p className="muted small">{t('lab.photosHint')}</p>
          <button className="primary block" onClick={() => input.current?.click()} disabled={!!busy}>
            <ImagePlus size={18} />
            {t('lab.pick')}
          </button>
          {photos.map((p, i) => (
            <div className="result lab-photo" key={i}>
              <p>
                <strong>{p.name}</strong> · {p.type || '?'} · {p.sniffed} · {(p.bytes / 1e6).toFixed(1)} MB
                {p.primary && ` · ${p.primary.width}×${p.primary.height}`}
                <br />
                {p.gainMap ? (
                  <span>
                    {String(p.gainMap.kind)} · {String(p.gainMap.width)}×{String(p.gainMap.height)}
                    {p.gainMap.appleHeadroom ? ` · headroom ${Number(p.gainMap.appleHeadroom).toFixed(2)} (${String(p.gainMap.headroomSource)})` : ''}
                  </span>
                ) : (
                  <span className="muted">{t('lab.noGainMap')}</span>
                )}
              </p>
              {p.decodes.map((d) => (
                <div className="lab-decode" key={d.method}>
                  {d.thumb && <img src={d.thumb} alt="" className="lab-thumb" />}
                  <span className="small">
                    {d.method}:{' '}
                    {d.ok
                      ? `${d.width}×${d.height}, ${d.ms} ms, aspect ${d.aspectMatches === undefined ? '?' : d.aspectMatches ? 'ok' : 'MISMATCH'}, raw ${d.raw?.min}–${d.raw?.max} (mean ${d.raw?.mean})`
                      : t('lab.decodeFailed', { msg: d.error ?? '?' })}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </section>

        <section className="card">
          <h2>{t('lab.display')}</h2>
          <p className="muted small">{t('lab.displayHint')}</p>
          {!charts.length && (
            <button className="primary block" onClick={makeCharts} disabled={!!busy}>
              {t('lab.build')}
            </button>
          )}
          {charts.map((c) => (
            <div className="result" key={c.id}>
              <p className="small">
                <strong>{t(`lab.chart.${c.id}` as MessageKey)}</strong> · {(c.file.size / 1024).toFixed(0)} KB
              </p>
              <img src={c.url} alt="" className="lab-chart" />
              <YesNo label={t('lab.seenInApp')} value={c.inApp} onChange={(v) => setSeen(c.id, 'inApp', v)} />
              <YesNo label={t('lab.seenInPhotos')} value={c.inPhotos} onChange={(v) => setSeen(c.id, 'inPhotos', v)} />
              <button className="ghost block" onClick={() => void shareFile(c.file)}>
                <Share size={16} />
                {t('lab.save')}
              </button>
            </div>
          ))}
        </section>

        <section className="card">
          <h2>{t('lab.gpu')}</h2>
          <p className="muted small">{t('lab.gpuHint')}</p>
          <canvas ref={gpuCanvas} className="lab-chart" width={800} height={200} />
          <button className="primary block" onClick={runGpu} disabled={!!busy}>
            {t('lab.gpuRun')}
          </button>
          {gpu && (
            <>
              <p className="small">
                available {String(gpu.available)} · configured {String(gpu.configured)} · toneMapping {gpu.toneMapping ?? '-'}
                {gpu.perf && ` · ${gpu.perf.width}×${gpu.perf.height}: ${gpu.perf.medianMs} ms (p90 ${gpu.perf.p90Ms})`}
                {gpu.error && ` · error: ${gpu.error}`}
              </p>
              <YesNo label={t('lab.gpuSeen')} value={gpuSeen} onChange={setGpuSeen} />
            </>
          )}
        </section>

        <section className="card">
          <button className="primary block" onClick={copy}>
            <ClipboardCopy size={18} />
            {t('lab.copy')}
          </button>
          {copyState && <p className="muted small">{t(copyState)}</p>}
          <details>
            <summary className="small">{t('lab.report')}</summary>
            <pre className="lab-pre">{json}</pre>
          </details>
        </section>
      </main>

      {busy && (
        <div className="loading-overlay" role="status">
          <Loader2 size={28} className="spin" />
          <span>{busy}</span>
        </div>
      )}
    </div>
  );
}
