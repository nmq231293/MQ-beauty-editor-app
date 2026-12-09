import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const MEDIAPIPE_VERSION: string = JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8')).version;

// Must match the GitHub Pages project path (and the PWA scope).
const BASE = '/MQ-beauty-editor-app/';

export default defineConfig({
  base: BASE,
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'),
    __BUILD_SHA__: JSON.stringify((process.env.GITHUB_SHA ?? 'local').slice(0, 7)),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __MEDIAPIPE_VERSION__: JSON.stringify(MEDIAPIPE_VERSION),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false, // registered from src/pwa/usePwa.ts
      includeAssets: ['favicon.svg', 'favicon-32.png', 'icons/apple-touch-icon-180.png'],
      manifest: {
        id: BASE,
        name: 'Beauty Editor',
        short_name: 'Beauty Editor',
        description: 'Free on-device photo beauty editor',
        lang: 'en',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#121016',
        theme_color: '#121016',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json,wasm}'],
        // eruda is only loaded with ?debug=1; the multi-threaded AVIF encoder needs
        // cross-origin isolation, which GitHub Pages cannot provide. Keep both out of the precache.
        // AI models and their runtime (~41 MB) are cached on first use instead (runtimeCaching).
        globIgnores: ['**/eruda-*.js', '**/avif_enc_mt*', '**/*-cyrillic-*', '**/*-devanagari-*', '**/models/**', '**/mediapipe/**'],
        // AVIF encoder WASM is ~3.5 MB.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: `${BASE}index.html`,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: /\/(models|mediapipe)\/[^?]+\.(task|tflite|wasm|js)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'be-ai-models', cacheableResponse: { statuses: [200] } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  // jSquash loads its WASM via import.meta.url; pre-bundling breaks those URLs.
  optimizeDeps: { exclude: ['@jsquash/webp', '@jsquash/avif', '@jsquash/jpeg'] },
  worker: { format: 'es' },
  build: {
    target: 'safari15',
    rollupOptions: {
      output: {
        chunkFileNames: (chunk) =>
          chunk.name.includes('eruda') ? 'assets/eruda-[hash].js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
