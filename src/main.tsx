import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
// Display fonts for themes (headings only; both include Vietnamese).
import '@fontsource/playfair-display/700.css';
import '@fontsource/baloo-2/700.css';
import './styles.css';
import { I18nProvider } from './i18n';
import { ThemeProvider, initTheme } from './theme';
import { App } from './App';
import { initDebug } from './debug/eruda';
import { initZoomGuard } from './pwa/zoomGuard';
import { initViewportFix } from './pwa/viewportFix';

initTheme(); // before first paint: no flash of the wrong theme
void initDebug();
initViewportFix();
initZoomGuard();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>,
);
