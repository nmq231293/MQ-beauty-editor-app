// Keep the app at 1:1 page scale on iOS. Safari zooms the whole page on a pinch or a
// quick double-tap outside the photo (seen on the 12 Pro Max: panels zoomed in, hard to
// undo). The photo has its own zoom in Viewport, so page zoom is never wanted here.
//  1. Block Safari's pinch gestures everywhere (gesturestart/change/end).
//  2. CSS touch-action: manipulation (styles.css) removes double-tap zoom.
//  3. If the page still ends up zoomed (e.g. after an app switch), reset it by
//     rewriting the viewport meta tag, which makes Safari re-apply initial-scale.
//  4. One-finger swipes that start outside a scrollable panel are cancelled, so iOS
//     cannot drag (rubber-band) the whole app up and down.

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

/** Does the touch start inside an element that can actually scroll? */
function inScroller(el: Element | null): boolean {
  for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (/(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1) return true;
    if (/(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) return true;
  }
  return false;
}

export function initZoomGuard(): void {
  const stop = (e: Event) => e.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, stop, { passive: false });

  // Page bounce: decide once per touch whether it may scroll anything.
  let mayScroll = true;
  document.addEventListener('touchstart', (e) => (mayScroll = inScroller(e.target as Element)), { passive: true });
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!mayScroll && e.cancelable) e.preventDefault();
    },
    { passive: false },
  );

  // After fingers lift (zoom finished) and when the app comes back to the front.
  document.addEventListener('touchend', (e) => {
    if (e.touches.length === 0) setTimeout(checkZoom, 300);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') setTimeout(checkZoom, 300);
  });
  window.visualViewport?.addEventListener('resize', () => setTimeout(checkZoom, 500));
}
