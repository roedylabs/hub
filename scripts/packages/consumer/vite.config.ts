import { licenses } from '@roedy/ui/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

// Like a Roedy app: a SvelteKit SPA with the static adapter, which lists the licenses of what is in it. The test is
// `*.spec.ts`, so that the root's `node --test scripts/` leaves it alone.
export default defineConfig({
  plugins: [
    sveltekit({ adapter: adapter({ fallback: 'index.html' }) }),
    licenses({ fileName: 'licenses.json', server: false }),
    svelteTesting(),
  ],
  test: { environment: 'jsdom', include: ['src/**/*.spec.ts'], setupFiles: ['./vitest-setup.ts'] },
});
