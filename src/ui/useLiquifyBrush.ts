import { useMemo, useRef } from 'react';
import type { Display } from '../gpu/display';
import type { WarpEngine } from '../warp/engine';
import { LIQUIFY_GRID, type LiquifyStroke, type BrushStyle, type LiquifyTool } from '../warp/liquify';
import type { BrushHandlers } from './Viewport';

export interface BrushSettings {
  tool: LiquifyTool;
  /** Standard (builds up along the path) or Classic (one effect at the start point, set by the drag). */
  style: BrushStyle;
  size: number; // 1..100
}

/** Brush radius on screen (CSS px): 10..70, independent of zoom (zoom in for fine work). */
export const ringRadiusCss = (size: number) => 10 + size * 0.6;

/** Dab spacing as a fraction of the radius. */
const SPACING = 0.2;
// No strength setting (like Meitu): amounts are fixed and each stroke is capped, so one
// stroke cannot overdo it.
// Push limits keep every stroke fold-free (|move| well under the radius), so several
// strokes can reshape a lot but cannot tear the picture.
/** Standard Push: content moves this fraction of the finger's path... */
const PUSH_FOLLOW = 0.35;
/** ...up to this many radii in total per stroke. */
const PUSH_STROKE_MAX = 0.5;
/** Classic Push: content moves this fraction of the drag, at most CLASSIC_MAX_MOVE radii. */
const CLASSIC_FOLLOW = 0.4;
const CLASSIC_MAX_MOVE = 0.3;
/** Enlarge/Shrink amount: first dab, per dab while moving, per second while held. */
const FIRST_AMOUNT = 0.04;
const MOVE_AMOUNT = 0.01;
const HOLD_RATE = 0.5;
/** Most Enlarge/Shrink one stroke can add (Standard and Classic): 1.4x / 1/1.3x at the centre. */
const STROKE_MAX = 0.3;
/** Restore: each dab fully restores the brush centre (soft towards the rim). */
const RESTORE_AMOUNT = 1;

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
  const state = useRef({ x: 0, y: 0, sx: 0, sy: 0, radius: 0, lastMove: 0, raf: 0, lastFrame: 0, used: 0, active: false, classic: false, tool: 'push' as LiquifyTool });

  return useMemo<BrushHandlers>(() => {
    const liq = engine.liquify;
    const s = state.current;

    const redraw = () => {
      const d = display();
      d?.setLayers(engine.layers());
      d?.requestFrame();
    };

    /** Enlarge/Shrink dab within what is left of the stroke's budget. */
    const sizeDab = (x: number, y: number, amount: number) => {
      const a = Math.min(amount, STROKE_MAX - s.used);
      if (a <= 1e-4) return;
      s.used += a;
      liq.dab(x, y, a, 0);
    };

    const holdLoop = (t: number) => {
      if (!s.active) return;
      const dt = Math.min(0.05, (t - s.lastFrame) / 1000);
      s.lastFrame = t;
      if ((s.tool === 'bloat' || s.tool === 'pinch') && t - s.lastMove > 60) {
        sizeDab(s.x, s.y, HOLD_RATE * dt);
        redraw();
      }
      s.raf = requestAnimationFrame(holdLoop);
    };

    return {
      ringRadius: () => ringRadiusCss(settingsRef.current.size),
      anchor: () => (s.active && s.classic ? { x: s.sx * lWork, y: s.sy * lWork } : null),
      start(x, y, view) {
        const { tool, style, size } = settingsRef.current;
        // Screen-size brush -> L units at the current zoom, at least 3 grid cells.
        s.radius = Math.max(3 / LIQUIFY_GRID, ringRadiusCss(size) / view.s / lWork);
        s.x = s.sx = x / lWork;
        s.y = s.sy = y / lWork;
        s.active = true;
        s.used = 0;
        s.tool = tool;
        s.classic = style === 'classic' && tool !== 'restore'; // Restore is always painted
        if (s.classic) {
          liq.begin(`classic-${tool}`, s.radius);
          redraw();
          return;
        }
        liq.begin(tool, s.radius);
        if (tool === 'restore') liq.dab(s.x, s.y, RESTORE_AMOUNT, 0);
        else if (tool !== 'push') sizeDab(s.x, s.y, FIRST_AMOUNT);
        s.lastMove = s.lastFrame = performance.now();
        s.raf = requestAnimationFrame(holdLoop);
        redraw();
      },
      move(x, y) {
        if (!s.active) return;
        const tool = s.tool;
        const nx = x / lWork;
        const ny = y / lWork;
        if (s.classic) {
          let vx = nx - s.sx;
          let vy = ny - s.sy;
          const len = Math.hypot(vx, vy);
          if (s.tool === 'push') {
            // One move of the start circle by a fraction of the drag, capped.
            const move = Math.min(len * CLASSIC_FOLLOW, s.radius * CLASSIC_MAX_MOVE);
            const k = len > 0 ? move / len : 0;
            vx *= k;
            vy *= k;
            liq.drag(s.sx, s.sy, vx, vy);
          } else {
            // Drag distance sets the amount: full at one radius from the start.
            liq.drag(s.sx, s.sy, Math.min(1, len / s.radius) * STROKE_MAX, 0);
          }
          redraw();
          return;
        }
        const step = s.radius * SPACING;
        let dist = Math.hypot(nx - s.x, ny - s.y);
        if (dist < step) return;
        const ux = (nx - s.x) / dist;
        const uy = (ny - s.y) / dist;
        // Equal steps along the path; a push dab moves content by PUSH_FOLLOW of one step.
        while (dist >= step) {
          const px = s.x + ux * step;
          const py = s.y + uy * step;
          if (tool === 'push') {
            // Stroke budget in L units: s.used counts how far content has been pushed.
            const m = Math.min(step * PUSH_FOLLOW, s.radius * PUSH_STROKE_MAX - s.used);
            if (m > 1e-6) {
              s.used += m;
              liq.dab(px, py, ux * m, uy * m);
            }
          }
          else if (tool === 'restore') liq.dab(px, py, RESTORE_AMOUNT, 0);
          else sizeDab(px, py, MOVE_AMOUNT);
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
