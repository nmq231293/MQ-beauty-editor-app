import { useCallback, useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';
import type { ViewState } from '../hdr/preview';

export interface ViewportHandle {
  canvas: HTMLCanvasElement | null;
  fit: () => void;
  /** Current zoom/pan and box size (CSS px). */
  getView: () => ViewState | null;
}

interface Props {
  imageWidth: number;
  imageHeight: number;
  ref?: Ref<ViewportHandle>;
  /** Called in the animation frame that applies a new zoom/pan (used by the HDR preview). */
  onView?: (v: ViewState) => void;
  /** Overlays drawn above the canvas, filling the box (no pointer events). */
  children?: ReactNode;
}

interface View {
  s: number;
  tx: number;
  ty: number;
}

const DOUBLE_TAP_MS = 300;
const MAX_ZOOM_DEVICE_PX = 4; // max: 1 image px = 4 device px

/** Pinch-zoom / pan stage for the render canvas. Transforms are written straight to the DOM. */
export function Viewport({ imageWidth, imageHeight, ref, onView, children }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ s: 1, tx: 0, ty: 0 });
  const fitScale = useRef(1);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; cx: number; cy: number } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const raf = useRef(0);
  const onViewRef = useRef(onView);
  onViewRef.current = onView;

  const getView = useCallback((): ViewState | null => {
    const box = boxRef.current;
    if (!box) return null;
    return { ...view.current, bw: box.clientWidth, bh: box.clientHeight };
  }, []);

  const apply = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      if (!c) return;
      const { s, tx, ty } = view.current;
      c.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
      const v = getView();
      if (v) onViewRef.current?.(v);
    });
  }, [getView]);

  const maxScale = () => Math.max(fitScale.current * 2, MAX_ZOOM_DEVICE_PX / devicePixelRatio);

  /** Keep the image covering the box when zoomed in, centred when smaller than the box. */
  const clamp = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    const v = view.current;
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    const w = imageWidth * v.s;
    const h = imageHeight * v.s;
    v.tx = w <= bw ? (bw - w) / 2 : Math.min(0, Math.max(bw - w, v.tx));
    v.ty = h <= bh ? (bh - h) / 2 : Math.min(0, Math.max(bh - h, v.ty));
  }, [imageWidth, imageHeight]);

  const fit = useCallback(() => {
    const box = boxRef.current;
    if (!box || !imageWidth) return;
    fitScale.current = Math.min(box.clientWidth / imageWidth, box.clientHeight / imageHeight);
    view.current = { s: fitScale.current, tx: 0, ty: 0 };
    clamp();
    apply();
  }, [imageWidth, imageHeight, clamp, apply]);

  const zoomAt = useCallback(
    (nextScale: number, cx: number, cy: number) => {
      const v = view.current;
      const s = Math.min(maxScale(), Math.max(fitScale.current, nextScale));
      v.tx = cx - ((cx - v.tx) * s) / v.s;
      v.ty = cy - ((cy - v.ty) * s) / v.s;
      v.s = s;
      clamp();
      apply();
    },
    [clamp, apply],
  );

  useImperativeHandle(ref, () => ({ canvas: canvasRef.current, fit, getView }), [fit, getView]);

  // Refit on image change and on box resize (rotation, panel open/close).
  useEffect(() => {
    fit();
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(box);
    return () => ro.disconnect();
  }, [fit]);

  // Stop Safari's own page pinch-zoom while the editor is open.
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', stop);
    document.addEventListener('gesturechange', stop);
    return () => {
      document.removeEventListener('gesturestart', stop);
      document.removeEventListener('gesturechange', stop);
    };
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = boxRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const pinchState = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    boxRef.current?.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2) pinch.current = pinchState();

    if (pointers.current.size === 1) {
      const now = performance.now();
      const lt = lastTap.current;
      if (lt && now - lt.t < DOUBLE_TAP_MS && Math.hypot(p.x - lt.x, p.y - lt.y) < 30) {
        lastTap.current = null;
        const zoomedIn = view.current.s > fitScale.current * 1.05;
        if (zoomedIn) fit();
        else zoomAt(fitScale.current * 3, p.x, p.y);
      } else {
        lastTap.current = { t: now, ...p };
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);

    if (pointers.current.size === 1) {
      view.current.tx += p.x - prev.x;
      view.current.ty += p.y - prev.y;
      clamp();
      apply();
    } else if (pointers.current.size === 2 && pinch.current) {
      const now = pinchState();
      const last = pinch.current;
      // Pan with the pinch centre, then zoom around it.
      view.current.tx += now.cx - last.cx;
      view.current.ty += now.cy - last.cy;
      zoomAt(view.current.s * (now.dist / last.dist), now.cx, now.cy);
      pinch.current = now;
    }
  };

  const onPointerEnd = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 2) pinch.current = pinchState();
  };

  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    zoomAt(view.current.s * Math.exp(-e.deltaY * 0.002), p.x, p.y);
  };

  return (
    <div
      ref={boxRef}
      className="viewport"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onWheel={onWheel}
    >
      <canvas ref={canvasRef} className="viewport-canvas" style={{ width: imageWidth, height: imageHeight }} />
      {children}
    </div>
  );
}
