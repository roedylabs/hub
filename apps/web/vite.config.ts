import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { licenses, SERVER_PARTS } from '@roedy/ui/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

// Backend for `pnpm dev` (cargo run -- serve); /api and the health checks go there.
const backend = process.env.ROEDY_DEV_BACKEND || 'http://127.0.0.1:8080';

const { rust, musl, libunwind, zig, caCertificates } = SERVER_PARTS;

export default defineConfig({
  plugins: [
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/lib/paraglide',
      // Same as in the `sync` script (package.json).
      strategy: ['baseLocale'],
    }),
    sveltekit({
      // SPA: one index.html for all routes, which the backend serves for unknown paths.
      adapter: adapter({ fallback: 'index.html' }),
      // The hub's assets live under /_hub/, a path no app can take as its slug (docs/app-contract.md › Routing).
      appDir: '_hub',
      // The worker for web push at /service-worker.js (src/service-worker): registered only when push is turned on
      // (#lib/push.svelte.ts), not on every page load.
      serviceWorker: { register: false },
    }),
    licenses({
      fileName: '_hub/licenses.json',
      own: /^(@roedy\/|roedy-)/,
      include: ['@inlang/paraglide-js'],
      // Written by `pnpm licenses:server`. Only `just web` sets the variable: cargo-about is not needed for `pnpm build`.
      server: { about: process.env.ROEDY_SERVER_LICENSES, parts: [rust, musl, libunwind, zig, caCertificates] },
    }),
  ],
  // Small files stay files: the CSP refuses `data:` addresses (crates/server/src/web/security_headers.rs).
  build: { assetsInlineLimit: 0 },
  server: {
    proxy: {
      '/api': backend,
      '/healthz': backend,
      '/readyz': backend,
    },
  },
  test: {
    projects: [
      {
        extends: true,
        plugins: [svelteTesting()],
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'vite/**/*.test.ts'],
          setupFiles: ['./vitest-setup.ts'],
          // The device's time zone is the hub's default: an automatic zone then reports no change (`prefs.load()`).
          env: { TZ: 'Europe/Berlin' },
        },
      },
    ],
  },
});
