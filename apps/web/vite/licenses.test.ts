// @vitest-environment node
import { licenses, SERVER_PARTS, type LicenseFile, type LicensesOptions } from '@roedy/ui/vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, type Plugin } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

const FILE = 'licenses.json';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder of its own with these files, by path. */
function folder(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'roedy-licenses-'));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

/** A real build of this code, as if it were a file next to this one. */
async function bundle(code: string, options: Partial<LicensesOptions>, outDir = folder()): Promise<string> {
  const entry = join(import.meta.dirname, 'entry.ts');
  const source: Plugin = {
    name: 'entry',
    resolveId: (id) => (id === entry ? id : undefined),
    load: (id) => (id === entry ? code : undefined),
  };
  await build({
    configFile: false,
    root: join(import.meta.dirname, '..'),
    publicDir: false,
    logLevel: 'silent',
    plugins: [source, svelte({ configFile: false }), licenses({ fileName: FILE, ...options })],
    build: { outDir, emptyOutDir: false, minify: false, rolldownOptions: { input: entry } },
  });
  return outDir;
}
const read = (dir: string) => JSON.parse(readFileSync(join(dir, FILE), 'utf8')) as LicenseFile;
const names = (dir: string) => read(dir).packages.map(({ name }) => name);

// With the packages of the hub; what an app can say about its own is in packages/ui/src/vite/licenses.test.ts.
describe('licenses (plugin)', () => {
  it('finds fonts, icons, libraries and the bundler’s helpers in a build, and what Paraglide copies', async () => {
    const code = `
      import '@fontsource-variable/nunito-sans/opsz.css';
      import '@fontsource/young-serif/400.css';
      import Mail from '@tabler/icons-svelte-runes/icons/mail';
      import { mount } from 'svelte';
      mount(Mail, { target: document.body });
      import('qrcode').then(({ default: qr }) => qr.toString('x'));`;
    const list = read(await bundle(code, { include: ['@inlang/paraglide-js'] }));
    expect(list.packages.map(({ name }) => name)).toEqual([
      '@fontsource-variable/nunito-sans',
      '@fontsource/young-serif',
      '@inlang/paraglide-js',
      '@tabler/icons-svelte-runes',
      'clsx',
      'dijkstrajs',
      'qrcode',
      'rolldown',
      'svelte',
      'vite',
    ]);
    const text = (name: string) => list.texts[list.packages.find((pkg) => pkg.name === name)!.texts[0]!];
    expect(text('@fontsource/young-serif')).toContain('SIL OPEN FONT LICENSE');
  });

  it('adds a later build’s packages to the list, and loses none of those before', async () => {
    const dir = await bundle(`import '@fontsource/young-serif/400.css';`, {});
    expect(names(dir)).toEqual(['@fontsource/young-serif']);
    const before = readFileSync(join(dir, FILE), 'utf8');
    await bundle('console.log(1);', { append: true }, dir);
    expect(readFileSync(join(dir, FILE), 'utf8')).toBe(before);
    await bundle(`import '@fontsource-variable/nunito-sans/opsz.css';`, { append: true }, dir);
    expect(names(dir)).toEqual(['@fontsource-variable/nunito-sans', '@fontsource/young-serif']);
    // Without the server's packages from the first build to the last.
    expect(read(dir).incomplete).toBe(true);
  });

  it('has the packages of the web app and of the service worker in the list written last', () => {
    const root = folder();
    const npm = (name: string) => {
      const dir = join(root, 'node_modules', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', license: 'MIT' }));
      writeFileSync(join(dir, 'LICENSE'), 'MIT');
      return join(dir, 'index.js');
    };
    const written: string[][] = [];
    const context = {
      emitFile: ({ source }: { source: string }) =>
        written.push((JSON.parse(source) as LicenseFile).packages.map(({ name }) => name)),
      info: () => {},
    };
    const generateBundle = licenses({ fileName: FILE }).generateBundle as unknown as (
      this: typeof context,
      output: object,
      bundle: Record<string, { type: 'chunk'; moduleIds: string[] }>,
    ) => void;
    // Two environments of one build, the web app's first.
    generateBundle.call(context, {}, { 'app.js': { type: 'chunk', moduleIds: [npm('client-lib')] } });
    generateBundle.call(context, {}, { 'service-worker.js': { type: 'chunk', moduleIds: [npm('worker-lib')] } });
    expect(written).toEqual([['client-lib'], ['client-lib', 'worker-lib']]);
  });

  it('takes the crates and the fixed parts from the server’s list', async () => {
    const root = folder({ 'a/Cargo.toml': '' });
    const crate = { name: 'a', version: '1.0.0', license: 'MIT', manifest_path: join(root, 'a/Cargo.toml') };
    const json = {
      crates: [{ package: crate }],
      licenses: [{ id: 'MIT', text: 'MIT, by A', source_path: join(root, 'a/LICENSE'), used_by: [{ crate }] }],
    };
    const server = { about: join(root, 'server.json'), parts: Object.values(SERVER_PARTS) };
    writeFileSync(server.about, JSON.stringify(json));
    const dir = await bundle('console.log(1);', { server });
    expect(names(dir).sort()).toEqual(['a', ...server.parts.map(({ name }) => name)].sort());
    expect(read(dir)).not.toHaveProperty('incomplete');
    await bundle('console.log(1);', { append: true }, dir);
    expect(read(dir)).not.toHaveProperty('incomplete');
    // Whichever build brings them.
    const later = await bundle('console.log(1);', {});
    expect(read(later).incomplete).toBe(true);
    await bundle('console.log(1);', { append: true, server }, later);
    expect(read(later)).toEqual(read(dir));

    // One version without a text is enough, and it is named.
    const second = { package: { ...crate, version: '2.0.0' } };
    writeFileSync(server.about, JSON.stringify({ ...json, crates: [...json.crates, second] }));
    await expect(bundle('console.log(1);', { server })).rejects.toThrow('no license text found for a 2.0.0:');
  });
});

// Only with the real list, as in the CI job "Dependencies": it needs cargo about.
describe.runIf(process.env.ROEDY_SERVER_LICENSES)('the list of the server', () => {
  /** The crates in the list, with their texts. No package comes from this code, and the build would name one without. */
  const crates = async () => {
    const server = { about: process.env.ROEDY_SERVER_LICENSES, parts: [] };
    const { packages, texts } = read(await bundle('console.log(1);', { own: /^roedy-/, server }));
    return packages.map((crate) => ({ ...crate, texts: crate.texts.map((i) => texts[i]!) }));
  };

  it('has every crate of the binary, no other, and a text for each', async () => {
    const targets = ['x86_64-unknown-linux-musl', 'aarch64-unknown-linux-musl'].flatMap((name) => ['--target', name]);
    const tree = execFileSync(
      'cargo',
      ['tree', '--locked', '-p', 'roedy-hub-server', '--features', 'embed-web', '-e', 'normal', ...targets].concat([
        '--prefix',
        'none',
        '--format',
        '{p}',
      ]),
      { cwd: join(import.meta.dirname, '../../..'), encoding: 'utf8' },
    );
    const expected = new Set(
      [...tree.matchAll(/^(\S+) v(\S+)/gm)]
        .map(([, name, version]) => `${name}@${version}`)
        .filter((crate) => !crate.startsWith('roedy-')),
    );
    expect(expected.size).toBeGreaterThan(100);
    const list = await crates();
    expect(list.map(({ name, version }) => `${name}@${version}`).sort()).toEqual([...expected].sort());
    expect(list.filter(({ texts }) => !texts.length)).toEqual([]);
  });

  it('has all licenses of ring and of the C sources of mimalloc', async () => {
    const list = await crates();
    const textOf = (name: string) => list.find((crate) => crate.name === name)!.texts.join('\n');
    expect(textOf('ring')).toContain('BoringSSL');
    expect(textOf('ring')).toContain('Permission to use, copy, modify, and/or distribute this software');
    expect(textOf('ring')).toContain('the fiat-crypto authors');
    expect(textOf('ring')).toContain('Google Inc.');
    expect(textOf('mimalloc')).toContain('Microsoft Corporation');
  });
});
