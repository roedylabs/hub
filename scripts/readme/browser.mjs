// A browser that shows the built web app (`apps/web/build`) without a server: every request is answered here, files from
// the build as the hub serves them, `/api/v1/…` from the made-up instance (`data.mjs`), the sample app's page from
// `pages`. The clock stands still, nothing moves by itself, and no request leaves the computer.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOW, ORIGIN, TIME_ZONE } from './data.mjs';

// Like `scripts/e2e.sh`, this takes the browser of `scripts/dev/browser.sh install` if there is one.
const installed = join(tmpdir(), 'roedy-hub-dev/ms-playwright');
if (existsSync(installed)) process.env.PLAYWRIGHT_BROWSERS_PATH ??= installed;
const { chromium } = createRequire(new URL('../../apps/e2e/package.json', import.meta.url))('@playwright/test');
const BUILD = fileURLToPath(new URL('../../apps/web/build/', import.meta.url));
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const index = () => {
  const html = readFileSync(join(BUILD, 'index.html'), 'utf8');
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
  );
  // The hub's own policy (`crates/server/src/web/security_headers.rs`).
  const policy = `default-src 'self'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'`;
  return { body: html, contentType: TYPES['.html'], headers: { 'content-security-policy': policy } };
};

/** The answer to a request for a file: the build's file, a page of `pages` or, like the hub, the web app itself. */
function file(path, pages) {
  if (path === '/api/v1/frame.js') return { path: join(BUILD, '_hub/frame.js'), contentType: TYPES['.js'] };
  const page = Object.entries(pages).find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  if (page) return { body: page[1], contentType: TYPES['.html'] };
  const onDisk = join(BUILD, path);
  if (extname(path)) return existsSync(onDisk) ? { path: onDisk, contentType: TYPES[extname(path)] } : { status: 404 };
  return index();
}

/** The answer of the made-up instance: a value, or a function of the request, each perhaps only later. */
async function api(route, answers) {
  const request = route.request();
  const name = `${request.method()} ${new URL(request.url()).pathname.replace('/api/v1/', '')}`;
  const answer = await (typeof answers[name] === 'function' ? answers[name](request) : answers[name]);
  if (!answer) return { status: 404, json: { error: 'not_found' } };
  if (answer.raw !== undefined) return { body: answer.raw, contentType: answer.type };
  return answer.body === undefined
    ? { status: answer.status ?? 204 }
    : { status: answer.status ?? 200, json: answer.body };
}

export async function openBrowser() {
  const browser = await chromium.launch();
  return {
    /**
     * A window of `width` × `height` CSS pixels on `path`, `scale` pixels of the picture each; `answers` is the API
     * (`instance()`), `pages` the HTML of pages outside the hub by their path, `before` runs in the page before all
     * of its own scripts, `top` is what a phone's status bar takes of the page.
     */
    async open(path, options) {
      const {
        width,
        height,
        scale = 2,
        scheme = 'light',
        locale = 'en-US',
        answers = {},
        pages = {},
        before,
        top,
      } = options;
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: scale,
        colorScheme: scheme,
        reducedMotion: 'reduce',
        locale,
        timezoneId: TIME_ZONE,
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => console.error(`${path}: ${error.message}`));
      await page.clock.setFixedTime(NOW);
      if (before) await page.addInitScript(before);
      if (top) {
        const devtools = await context.newCDPSession(page);
        await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, topMax: top } });
      }
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== ORIGIN) return route.abort();
        const isApi = url.pathname.startsWith('/api/v1/') && url.pathname !== '/api/v1/frame.js';
        await route.fulfill(isApi ? await api(route, answers) : file(url.pathname, pages)).catch(() => {});
      });
      await page.goto(ORIGIN + path);
      return page;
    },
    close: () => browser.close(),
  };
}

/**
 * Runs in the page: covers it for a moment, so that the browser draws all of it anew, in one piece. Where it has drawn
 * only the part that changed, the edges of the shapes there are slightly different, and which part that was depends on
 * the time.
 */
async function drawAnew() {
  const frames = async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
  };
  const cover = document.createElement('div');
  cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;pointer-events:none';
  document.documentElement.append(cover);
  await frames();
  cover.remove();
  await frames();
}

/** A page or a part of one (a locator) as a PNG once it no longer changes: two pictures in a row are the same. */
export async function still(page, options = {}) {
  await page.evaluate(async () => {
    // Not by Playwright, which hides the caret again for every picture, and the page draws a part of itself for it.
    document.documentElement.style.caretColor = 'transparent';
    await document.fonts.ready;
  });
  let last;
  for (let round = 0; round < 40; round++) {
    await page.evaluate(drawAnew);
    const next = await page.screenshot({ animations: 'disabled', caret: 'initial', ...options });
    if (last?.equals(next)) return next;
    last = next;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`${page.url?.() ?? page} never came to rest`);
}
