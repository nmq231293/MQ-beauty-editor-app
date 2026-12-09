import { useMemo, useRef } from 'react';
import type { Display } from '../gpu/display';
import type { WarpEngine } from '../warp/engine';
import { CLASSIC_MAX_DRAG, LIQUIFY_GRID, type LiquifyStroke, type BrushStyle, type LiquifyTool } from '../warp/liquify';
import type { BrushHandlers } from './Viewport';

export interface BrushSettings {
  tool: LiquifyTool;
  /** Standard (builds up along the path) or Classic (one effect at the start point, set by the drag). */
  style: BrushStyle;
  size: number; // 1..100
  strength: number; // 1..100 (Standard only; Classic takes its amount from the drag)
}

/** Brush radius on screen (CSS px): 10..120, independent of zoom (zoom in for fine work). */
export const ringRadiusCss = (size: number) => 10 + size * 1.1;

/** Dab spacing as a fraction of the radius. */
const SPACING = 0.2;
/** Per-dab amount at full strength (bloat/pinch: fraction of the radius; restore: fraction removed). */
const MOVE_AMOUNT: Record<LiquifyTool, number> = { push: 1, bloat: 0.08, pinch: 0.08, restore: 0.25 };
/** Amount per second when the finger is held still. */
const HOLD_RATE: Record<LiquifyTool, number> = { push: 0, bloat: 1.2, pinch: 1.2, restore: 3 };
/** Classic amount when the finger is one radius from the start (Enlarge 2x, Shrink 1/1.5x). */
const CLASSIC_FULL: Record<LiquifyTool, number> = { push: 0, bloat: 0.5, pinch: 0.5, restore: 0 };

/** Liquify brush: turns finger movement into dabs on the live field; one stroke = one undo step. */
export function useLiquifyBrush(
  engine: WarpEngine,
  display: () => Display | null,
  lWork: number,
  settings: BrushSettings,
  onStroke: (s: LiquifyStroke) => void,
): BrushHandlers {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onStrokeRef = useRef(onStroke);
  onStrokeRef.current = onStroke;
  const state = useRef({ x: 0, y: 0, sx: 0, sy: 0, radius: 0, lastMove: 0, raf: 0, lastFrame: 0, active: false, classic: false, tool: 'push' as LiquifyTool });

  return useMemo<BrushHandlers>(() => {
    const liq = engine.liquify;
    const s = state.current;

    const redraw = () => {
      const d = display();
      d?.setLayers(engine.layers());
      d?.requestFrame();
    };

    const holdLoop = (t: number) => {
      if (!s.active) return;
      const { tool, strength } = settingsRef.current;
      const dt = Math.min(0.05, (t - s.lastFrame) / 1000);
      s.lastFrame = t;
      if (HOLD_RATE[tool] > 0 && t - s.lastMove > 60) {
        liq.dab(s.x, s.y, Math.min(0.3, HOLD_RATE[tool] * (strength / 100) * dt), 0);
        redraw();
      }
      s.raf = requestAnimationFrame(holdLoop);
    };

    return {
      ringRadius: () => ringRadiusCss(settingsRef.current.size),
      anchor: () => (s.active && s.classic ? { x: s.sx * lWork, y: s.sy * lWork } : null),
      start(x, y, view) {
        const { tool, style, size, strength } = settingsRef.current;
        // Screen-size brush -> L units at the current zoom, at least 3 grid cells.
        s.radius = Math.max(3 / LIQUIFY_GRID, ringRadiusCss(size) / view.s / lWork);
        s.x = s.sx = x / lWork;
        s.y = s.sy = y / lWork;
        s.active = true;
        s.tool = tool;
        s.classic = style === 'classic' && tool !== 'restore'; // Restore is always painted
        if (s.classic) {
          liq.begin(`classic-${tool}`, s.radius);
          redraw();
          return;
        }
        liq.begin(tool, s.radius);
        if (tool !== 'push') liq.dab(s.x, s.y, MOVE_AMOUNT[tool] * (strength / 100), 0);
        s.lastMove = s.lastFrame = performance.now();
        s.raf = requestAnimationFrame(holdLoop);
        redraw();
      },
      move(x, y) {
        if (!s.active) return;
        const { tool, strength } = settingsRef.current;
        const k = strength / 100;
        const nx = x / lWork;
        const ny = y / lWork;
        if (s.classic) {
          let vx = nx - s.sx;
          let vy = ny - s.sy;
          const len = Math.hypot(vx, vy);
          if (s.tool === 'push') {
            // One move of the start circle by the whole drag, capped so it never folds.
            const max = s.radius * CLASSIC_MAX_DRAG;
            if (len > max) {
              vx *= max / len;
              vy *= max / len;
            }
            liq.drag(s.sx, s.sy, vx, vy);
          } else {
            // Drag distance sets the amount: full at one radius from the start.
            liq.drag(s.sx, s.sy, Math.min(1, len / s.radius) * CLASSIC_FULL[s.tool], 0);
          }
          redraw();
          return;
        }
        const step = s.radius * SPACING;
        let dist = Math.hypot(nx - s.x, ny - s.y);
        if (dist < step) return;
        const ux = (nx - s.x) / dist;
        const uy = (ny - s.y) / dist;
        // Equal steps along the path; a push dab moves content by one step × strength.
        while (dist >= step) {
          const px = s.x + ux * step;
          const py = s.y + uy * step;
          if (tool === 'push') liq.dab(px, py, ux * step * k, uy * step * k);
          else liq.dab(px, py, MOVE_AMOUNT[tool] * k * SPACING, 0);
          s.x = px;
          s.y = py;
          dist -= step;
        }
        s.lastMove = performance.now();
        redraw();
      },
      end() {
        if (!s.active) return;
        s.active = false;
        cancelAnimationFrame(s.raf);
        const stroke = liq.end();
        if (stroke) onStrokeRef.current(stroke);
        redraw();
      },
      cancel() {
        s.active = false;
        cancelAnimationFrame(s.raf);
        liq.cancel();
        redraw();
      },
    };
  }, [engine, display, lWork]);
}
