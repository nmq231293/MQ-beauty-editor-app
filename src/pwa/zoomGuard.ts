// Keep the app at 1:1 page scale on iOS. Safari zooms the whole page on a pinch or a
// quick double-tap outside the photo (seen on the 12 Pro Max: panels zoomed in, hard to
// undo). The photo has its own zoom in Viewport, so page zoom is never wanted here.
//  1. Block Safari's pinch gestures everywhere (gesturestart/change/end).
//  2. CSS touch-action: manipulation (styles.css) removes double-tap zoom.
//  3. If the page still ends up zoomed (e.g. after an app switch), reset it by
//     rewriting the viewport meta tag, which makes Safari re-apply initial-scale.

const SCALE_EPS = 0.01;

function resetZoom(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const base = meta.content.replace(/,\s*minimum-scale=1$/, '');
  meta.content = `${base}, minimum-scale=1`;
  // Restore on the next frame; the reset has already happened.
  requestAnimationFrame(() => (meta.content = base));
  console.info('[zoom] page zoom reset');
}

function checkZoom(): void {
  const vv = window.visualViewport;
  if (vv && vv.scale > 1 + SCALE_EPS) resetZoom();
}

export function initZoomGuard(): void {
  const stop = (e: Event) => e.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, stop, { passive: false });

  // After fingers lift (zoom finished) and when the app comes back to the front.
  document.addEventListener('touchend', (e) => {
    if (e.touches.length === 0) setTimeout(checkZoom, 300);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') setTimeout(checkZoom, 300);
  });
  window.visualViewport?.addEventListener('resize', () => setTimeout(checkZoom, 500));
}
