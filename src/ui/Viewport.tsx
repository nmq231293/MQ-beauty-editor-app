import { useCallback, useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';
import type { ViewState } from '../gpu/display';

export interface ViewportHandle {
  canvas: HTMLCanvasElement | null;
  fit: () => void;
  /** Current zoom/pan and box size (CSS px). */
  getView: () => ViewState | null;
}

/** One-finger drawing on the photo (liquify). Points are in working-image px. */
export interface BrushHandlers {
  /** Brush radius in CSS px, for the ring under the finger. */
  ringRadius: (view: ViewState) => number;
  /** Classic push: where the stroke started (image px), drawn as a dashed circle joined to the finger. */
  anchor?: () => { x: number; y: number } | null;
  start: (x: number, y: number, view: ViewState) => void;
  move: (x: number, y: number) => void;
  end: () => void;
  /** A second finger came down: undo the stroke in progress. */
  cancel: () => void;
}

interface Props {
  imageWidth: number;
  imageHeight: number;
  ref?: Ref<ViewportHandle>;
  /** Called in the animation frame that applies a new zoom/pan; the renderer draws there. */
  onView?: (v: ViewState) => void;
  /** When set, one finger draws and two fingers zoom/pan. */
  brush?: BrushHandlers | null;
  children?: ReactNode;
}

interface View {
  s: number;
  tx: number;
  ty: number;
}

const DOUBLE_TAP_MS = 300;
const MAX_ZOOM_DEVICE_PX = 4; // max: 1 image px = 4 device px

/** Pinch-zoom / pan stage. The WebGPU canvas fills the box; zoom/pan are applied in the shader. */
export function Viewport({ imageWidth, imageHeight, ref, onView, brush, children }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ s: 1, tx: 0, ty: 0 });
  const fitScale = useRef(1);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; cx: number; cy: number } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  /** Brush mode: a stroke is in progress / the gesture became a pinch (no drawing until all fingers lift). */
  const stroke = useRef(false);
  const gestureLock = useRef(false);
  const raf = useRef(0);
  const onViewRef = useRef(onView);
  onViewRef.current = onView;
  const brushRef = useRef(brush);
  brushRef.current = brush;

  const getView = useCallback((): ViewState | null => {
    const box = boxRef.current;
    if (!box) return null;
    return { ...view.current, bw: box.clientWidth, bh: box.clientHeight };
  }, []);

  const apply = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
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

  // Leaving brush mode mid-stroke (tab switch) ends the stroke.
  useEffect(() => {
    if (brush) return;
    if (stroke.current) {
      stroke.current = false;
      brushRef.current?.end();
    }
    showRing(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brush]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = boxRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const toImage = (p: { x: number; y: number }) => {
    const v = view.current;
    return { x: (p.x - v.tx) / v.s, y: (p.y - v.ty) / v.s };
  };

  const showRing = (p: { x: number; y: number } | null) => {
    const ring = ringRef.current;
    const anchor = anchorRef.current;
    const line = lineRef.current;
    const b = brushRef.current;
    const v = getView();
    if (!ring || !anchor || !line) return;
    const a = p && b && v ? b.anchor?.() : null;
    anchor.style.display = line.style.display = a ? 'block' : 'none';
    if (!p || !b || !v) {
      ring.style.display = 'none';
      return;
    }
    const r = b.ringRadius(v);
    const place = (el: HTMLDivElement, x: number, y: number) => {
      el.style.display = 'block';
      el.style.width = el.style.height = `${2 * r}px`;
      el.style.transform = `translate3d(${x - r}px, ${y - r}px, 0)`;
    };
    place(ring, p.x, p.y);
    if (a) {
      // Anchor in screen px, and a line from it to the finger.
      const ax = a.x * v.s + v.tx;
      const ay = a.y * v.s + v.ty;
      place(anchor, ax, ay);
      const len = Math.hypot(p.x - ax, p.y - ay);
      line.style.width = `${len}px`;
      line.style.transform = `translate3d(${ax}px, ${ay}px, 0) rotate(${Math.atan2(p.y - ay, p.x - ax)}rad)`;
    }
  };

  const pinchState = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    boxRef.current?.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const b = brushRef.current;

    if (b) {
      if (pointers.current.size === 1 && !gestureLock.current) {
        const v = getView();
        if (!v) return;
        const ip = toImage(p);
        stroke.current = true;
        b.start(ip.x, ip.y, v);
        showRing(p);
      } else if (pointers.current.size >= 2) {
        if (stroke.current) {
          stroke.current = false;
          b.cancel();
        }
        gestureLock.current = true;
        showRing(null);
        if (pointers.current.size === 2) pinch.current = pinchState();
      }
      return;
    }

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
      if (brushRef.current) {
        if (stroke.current) {
          const ip = toImage(p);
          brushRef.current.move(ip.x, ip.y);
          showRing(p);
        }
        return; // in brush mode one finger never pans
      }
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
    if (pointers.current.size === 0) {
      gestureLock.current = false;
      if (stroke.current) {
        stroke.current = false;
        brushRef.current?.end();
      }
      showRing(null);
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    zoomAt(view.current.s * Math.exp(-e.deltaY * 0.002), p.x, p.y);
  };

  return (
    <div
      ref={boxRef}
      className={`viewport${brush ? ' brush' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onWheel={onWheel}
    >
      <canvas ref={canvasRef} className="viewport-canvas" />
      <div ref={anchorRef} className="brush-ring anchor" />
      <div ref={lineRef} className="brush-line" />
      <div ref={ringRef} className="brush-ring" />
      {children}
    </div>
  );
}
