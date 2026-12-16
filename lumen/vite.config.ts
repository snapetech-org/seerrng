import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
// @ts-expect-error plain JS dev helper, no types
import { extrasMock } from './mocks/extras.mjs';
// @ts-expect-error plain JS build helper, no types
import { trimEnglishCatalogPlugin } from './scripts/trim-english-catalog.mjs';

// In development Vite stands in for the Lumen container: the app is served here and
// /api + /imageproxy go to SeerrNG, so sign-in cookies stay same-origin.
const SEERR_URL = process.env.SEERR_URL || 'http://localhost:5070';

// LUMEN_MOCKS=1 answers comics, magazines, games, sports and adult with sample data
// (mocks/extras.mjs), for test servers that have no service connected for them.
// lumen-boot.js runs before the app (both are deferred, in document order) and starts the
// first API questions while the bundle downloads; it is told where the configuration lives.
let base = '/';
const boot: Plugin = {
  name: 'lumen-boot',
  configResolved(config) {
    base = config.base;
  },
  transformIndexHtml(_html, ctx) {
    const config =
      process.env.VITE_LUMEN_EMBEDDED === 'true'
        ? '/api/v1/lumen/configuration'
        : '/lumen-config.json';
    // the Latin Figtree file every page uses starts downloading with the page itself
    const font =
      ctx.bundle &&
      Object.keys(ctx.bundle).find((name) =>
        /figtree-latin-wght-normal-[\w-]+\.woff2$/.test(name)
      );
    return [
      ...(font
        ? [
            {
              tag: 'link',
              attrs: {
                rel: 'preload',
                as: 'font',
                type: 'font/woff2',
                href: `${base}${font}`,
                crossorigin: true,
              },
              injectTo: 'head' as const,
            },
          ]
        : []),
      {
        tag: 'script',
        attrs: {
          src: `${base}lumen-boot.js`,
          'data-config': config,
          defer: true,
        },
        injectTo: 'head-prepend',
      },
    ];
  },
};

const mocks: Plugin = {
  name: 'lumen-extras-mocks',
  configureServer(server) {
    server.middlewares.use('/api/v1', extrasMock(SEERR_URL));
  },
};

export default defineConfig({
  // Lumen owns plain CSS; do not inherit SeerrNG's separate PostCSS pipeline.
  css: { postcss: { plugins: [] } },
  plugins: [
    react(),
    boot,
    trimEnglishCatalogPlugin(fileURLToPath(new URL('./src', import.meta.url))),
    ...(process.env.LUMEN_MOCKS ? [mocks] : []),
  ],
  build: {
    rollupOptions: {
      output: {
        // React and the router change rarely: their own long-cached chunk, so an update to
        // Lumen itself doesn't make every visitor download them again
        manualChunks(id) {
          if (
            /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(
              id
            )
          )
            return 'vendor';
        },
      },
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@app': fileURLToPath(new URL('../src', import.meta.url)),
      '@server': fileURLToPath(new URL('../server', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: SEERR_URL, changeOrigin: false },
      '/imageproxy': { target: SEERR_URL, changeOrigin: false },
      '/avatarproxy': { target: SEERR_URL, changeOrigin: false },
    },
  },
});
