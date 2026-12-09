// Home-screen app on iOS: with viewport-fit=cover and the black-translucent status bar,
// the page starts at the top of the screen but its viewport is short by the status bar
// height (~59 pt on the 14 Pro Max), leaving an empty band at the bottom
// (WebKit bug 236445). We size the app to the whole screen instead:
//   --app-h   full screen height (CSS px), used for html/body/#root and overlays
//   --app-gap how much the browser's viewport falls short (moves fixed bottom items)
// If a later iOS fixes the bug, innerHeight equals the screen height and both are no-ops.

/** One-line summary for the debug console (eruda starts after this runs). */
export let viewportInfo = 'browser tab: no viewport fix';

function isStandalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
}

function update(): void {
  const portrait = matchMedia('(orientation: portrait)').matches;
  const screenH = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const h = Math.max(innerHeight, screenH);
  const root = document.documentElement.style;
  root.setProperty('--app-h', `${h}px`);
  root.setProperty('--app-gap', `${h - innerHeight}px`);
  viewportInfo = `standalone: screen ${screen.width}x${screen.height}, innerHeight ${innerHeight}, app height ${h}px (gap ${h - innerHeight}px)`;
}

export function initViewportFix(): void {
  if (!isStandalone()) return;
  update();
  addEventListener('resize', update);
  addEventListener('orientationchange', () => setTimeout(update, 300));
}
