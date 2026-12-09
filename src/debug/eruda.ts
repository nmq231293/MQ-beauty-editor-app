// In-app console for iPhone testing without a Mac.
// ?debug=1 turns it on and remembers it (so it also works in the home-screen app);
// ?debug=0 turns it off.
import { viewportInfo } from '../pwa/viewportFix';

const KEY = 'be.debug';

export function isDebugEnabled(): boolean {
  const param = new URLSearchParams(location.search).get('debug');
  try {
    if (param === '1') localStorage.setItem(KEY, '1');
    if (param === '0') localStorage.removeItem(KEY);
    return localStorage.getItem(KEY) === '1';
  } catch {
    return param === '1';
  }
}

/** Turn debug on/off from inside the app (the home-screen app has no address bar for ?debug=1). */
export function setDebugEnabled(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

export async function initDebug(): Promise<void> {
  if (!isDebugEnabled()) return;
  const { default: eruda } = await import('eruda');
  eruda.init();
  console.info(`[debug] Beauty Editor ${__APP_VERSION__} (${__BUILD_SHA__}, ${__BUILD_TIME__})`);
  console.info(`[viewport] ${viewportInfo}`);
}
