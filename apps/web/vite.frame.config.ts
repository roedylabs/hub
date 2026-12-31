import { defineConfig, type Plugin } from 'vite';
import { licenses } from './vite/licenses.ts';

/**
 * Library mode puts every file the frame imports into its code as a `data:` address, whatever `assetsInlineLimit` says,
 * and the hub's CSP refuses those (crates/server/src/web/security_headers.rs): the build stops instead.
 */
const noDataAddresses: Plugin = {
  name: 'no-data-addresses',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type === 'chunk' && /["'`(]data:[\w.+-]+\/[\w.+-]+[;,]/.test(file.code)) {
        this.error(`${file.fileName} holds a file as a data: address: draw it or load it from the hub`);
      }
    }
  },
};

/**
 * Build of the hub's frame (`src/frame/`, the web components every app
 * shows) into one dependency-free ES module, `build/_hub/frame.js`, after the
 * SvelteKit build (`build` script): the hub serves it as `GET
 * /api/v1/frame.js` (crates/server/src/web/frame.rs). Not hashed, since apps
 * load it by a fixed address; the hub has the browser revalidate it via its
 * ETag.
 */
export default defineConfig({
  // The list is there already, from the web app's build.
  plugins: [noDataAddresses, licenses({ fileName: 'licenses.json', append: true })],
  publicDir: false,
  build: {
    outDir: 'build/_hub',
    emptyOutDir: false,
    target: 'es2022',
    sourcemap: false,
    minify: true,
    lib: {
      entry: 'src/frame/frame.ts',
      formats: ['es'],
      fileName: () => 'frame.js',
    },
    // Library mode keeps the whitespace of ES modules; the frame is a finished file, not a library.
    rolldownOptions: { output: { minify: true } },
  },
});
