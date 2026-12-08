// In-app console for iPhone testing without a Mac.
// ?debug=1 turns it on and remembers it (so it also works in the home-screen app);
// ?debug=0 turns it off.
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

export async function initDebug(): Promise<void> {
  if (!isDebugEnabled()) return;
  const { default: eruda } = await import('eruda');
  eruda.init();
  console.info(`[debug] Beauty Editor ${__APP_VERSION__} (${__BUILD_SHA__}, ${__BUILD_TIME__})`);
}
