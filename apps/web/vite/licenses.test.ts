// @vitest-environment node
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, type Plugin } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildLicenseList,
  fixedParts,
  licenses,
  packageRootOf,
  readCargoAbout,
  readPackage,
  repositoryUrl,
  resolvePackageRoot,
  type LicenseFile,
  type LicensesOptions,
} from './licenses.ts';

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

describe('packageRootOf', () => {
  it('finds the package in the pnpm store', () => {
    expect(
      packageRootOf('/repo/node_modules/.pnpm/svelte@5.57.2/node_modules/svelte/src/internal/client/index.js'),
    ).toBe('/repo/node_modules/.pnpm/svelte@5.57.2/node_modules/svelte');
  });

  it('detects scoped packages and strips query and \\0', () => {
    expect(packageRootOf('\0/a/node_modules/@sveltejs/kit/src/runtime/client/entry.js?v=1')).toBe(
      '/a/node_modules/@sveltejs/kit',
    );
  });

  it('knows the package of the bundler’s helpers', () => {
    expect(packageRootOf('\0vite/preload-helper.js')).toBe(resolvePackageRoot(['vite']));
    expect(packageRootOf('\0rolldown/runtime.js')).toBe(resolvePackageRoot(['vite', 'rolldown']));
    expect(readPackage(resolvePackageRoot(['vite', 'rolldown']))?.name).toBe('rolldown');
  });

  it('ignores own code', () => {
    expect(packageRootOf('/repo/apps/web/src/routes/+page.svelte')).toBeUndefined();
    expect(packageRootOf('\0virtual:own')).toBeUndefined();
  });
});

describe('repositoryUrl', () => {
  it('turns shorthands and Git URLs into https URLs', () => {
    expect(repositoryUrl('o/r')).toBe('https://github.com/o/r');
    expect(repositoryUrl('gitlab:o/r')).toBe('https://gitlab.com/o/r');
    expect(repositoryUrl('bitbucket:o/r')).toBe('https://bitbucket.org/o/r');
    expect(repositoryUrl('git@github.com:o/r.git')).toBe('https://github.com/o/r');
    expect(repositoryUrl({ url: 'git+ssh://git@github.com/o/r.git' })).toBe('https://github.com/o/r');
    expect(repositoryUrl({ url: 'ssh://git@gitlab.com/o/r.git' })).toBe('https://gitlab.com/o/r');
    expect(repositoryUrl({ url: 'git://github.com/o/r.git' })).toBe('https://github.com/o/r');
    expect(repositoryUrl(undefined)).toBeUndefined();
  });
});

describe('readPackage', () => {
  const npm = (pkg: object, files: Record<string, string> = {}) =>
    readPackage(folder({ 'package.json': JSON.stringify(pkg), ...files }));

  it('reads license, URL and license texts', () => {
    const demo = { name: 'demo', version: '1.2.3', license: 'MIT', repository: 'git+https://github.com/o/demo.git' };
    expect(npm(demo, { LICENSE: 'MIT License\n\nCopyright (c) Demo\n', 'README.md': 'no license text' })).toEqual({
      name: 'demo',
      version: '1.2.3',
      license: 'MIT',
      url: 'https://github.com/o/demo',
      origin: 'web',
      licenseTexts: ['MIT License\n\nCopyright (c) Demo'],
    });
  });

  it('keeps the indent of the first line, which centers it, but not the empty lines around the text', () => {
    const LICENSE = '\r\n  \r\n      Apache License\r\n    Version 2.0\r\n\r\n';
    expect(npm({ name: 'demo', version: '1.0.0' }, { LICENSE })?.licenseTexts).toEqual([
      '      Apache License\n    Version 2.0',
    ]);
  });

  it('leaves out the hub’s own packages', () => {
    expect(npm({ name: '@roedy/ui', version: '0.1.0', license: 'AGPL-3.0-only' }, { LICENSE: 'AGPL' })).toBeUndefined();
  });

  it('understands legacy license fields', () => {
    expect(npm({ name: 'legacy', version: '1.0.0', licenses: [{ type: 'MIT' }, 'Apache-2.0'] })).toMatchObject({
      license: 'MIT OR Apache-2.0',
      licenseTexts: [],
    });
  });

  it('takes Vite’s own license, not those of the packages built into Vite', () => {
    const [text, ...others] = readPackage(resolvePackageRoot(['vite']))!.licenseTexts;
    expect(others).toEqual([]);
    expect(text).toContain('MIT License');
    expect(text).not.toContain('undled dependencies');
  });
});

describe('readCargoAbout', () => {
  /**
   * Output of `cargo about` for crates in a folder of their own: name → files, and the texts found by it. A name is for
   * version 1.0.0, `a@2.0.0` for another one.
   */
  function about(
    crates: Record<string, Record<string, string>>,
    texts: { id?: string; text: string; file?: string; of: string[] }[],
  ) {
    const root = folder(
      Object.fromEntries(
        Object.entries(crates).flatMap(([name, files]) =>
          Object.entries({ 'Cargo.toml': '', ...files }).map(([file, text]) => [`${name}/${file}`, text]),
        ),
      ),
    );
    const crate = (id: string) => {
      const [name, version = '1.0.0'] = id.split('@');
      return {
        name,
        version,
        license: 'MIT',
        repository: `https://example.com/${name}.git`,
        manifest_path: join(root, id, 'Cargo.toml'),
      };
    };
    return readCargoAbout(
      JSON.stringify({
        crates: Object.keys(crates).map((name) => ({ package: crate(name) })),
        licenses: texts.map(({ id = 'MIT', text, file, of }) => ({
          id,
          text,
          source_path: file ? join(root, file) : null,
          used_by: of.map((name) => ({ crate: crate(name) })),
        })),
      }),
    );
  }
  const textsOf = (list: ReturnType<typeof about>) =>
    Object.fromEntries(list.map(({ name, licenseTexts }) => [name, licenseTexts]));

  it('gives every crate its texts, and leaves out the hub’s own', () => {
    const list = about({ a: {}, b: {}, 'roedy-jmap': {} }, [
      { text: 'MIT, by A\n', file: 'a/LICENSE', of: ['a', 'b'] },
      { text: 'ISC', file: 'b/LICENSE-ISC', of: ['b'] },
      { id: 'AGPL-3.0-only', text: 'AGPL', of: ['roedy-jmap'] },
    ]);
    expect(list).toEqual([
      expect.objectContaining({ name: 'a', url: 'https://example.com/a', licenseTexts: ['MIT, by A'] }),
      {
        name: 'b',
        version: '1.0.0',
        license: 'MIT',
        url: 'https://example.com/b',
        origin: 'server',
        licenseTexts: ['MIT, by A', 'ISC'],
      },
    ]);
  });

  it('gives each version of a crate its own texts, so that one without any stands out', () => {
    const list = about({ a: {}, 'a@2.0.0': {}, 'a@3.0.0': {} }, [
      { text: 'MIT, 2025 by A', file: 'a/LICENSE', of: ['a'] },
      { text: 'MIT, 2026 by A', file: 'a@2.0.0/LICENSE', of: ['a@2.0.0'] },
    ]);
    expect(list.map(({ name, version, licenseTexts }) => [name, version, licenseTexts])).toEqual([
      ['a', '1.0.0', ['MIT, 2025 by A']],
      ['a', '2.0.0', ['MIT, 2026 by A']],
      ['a', '3.0.0', []],
    ]);
  });

  it('adds the licenses of code taken over from others, and a NOTICE', () => {
    const files = {
      LICENSE: 'MIT, by A',
      'LICENSE-APACHE': 'not chosen',
      NOTICE: 'Notice of A',
      'src/tables/LICENSE-UNICODE': 'Unicode',
      'src/license.rs': 'fn license() {}',
      'tests/data/LICENSE': 'of the tests only',
    };
    expect(textsOf(about({ a: files }, [{ text: 'MIT, by A', file: 'a/LICENSE', of: ['a'] }]))).toEqual({
      a: ['MIT, by A', 'Notice of A', 'Unicode'],
    });
  });

  it('takes neither source code nor a template without its copyright line for a license text', () => {
    const list = about({ a: {}, b: {} }, [
      { text: '// Copyright A\nfn main() {}', file: 'a/src/main.rs', of: ['a'] },
      { text: 'Copyright (c) <year> <copyright holders>', of: ['a'] },
      { id: 'Apache-2.0', text: 'Apache License', of: ['b'] },
    ]);
    expect(textsOf(list)).toEqual({ a: [], b: ['Apache License'] });
  });

  it('gives mimalloc the license that comes with its C sources, and ring the notices in its sources', () => {
    // Found by its name: the two need not have the same version.
    const list = about({ mimalloc: {}, 'libmimalloc-sys@3.0.0': {}, ring: {} }, [
      { text: 'Copyright (c) <year> <copyright holders>', of: ['mimalloc'] },
      { text: 'MIT, by M', file: 'libmimalloc-sys@3.0.0/mimalloc/LICENSE', of: ['libmimalloc-sys@3.0.0'] },
      { text: 'ISC', file: 'ring/LICENSE-other-bits', of: ['ring'] },
    ]);
    expect(textsOf(list)).toEqual({
      mimalloc: ['MIT, by M'],
      'libmimalloc-sys': ['MIT, by M'],
      ring: ['ISC', expect.stringContaining('Google Inc.')],
    });
  });
});

describe('fixedParts', () => {
  it.each([
    ['Rust standard library', 'The compiler-builtins crate is available for use'],
    ['Rust standard library', 'UNICODE LICENSE V3'],
    ['musl', 'musl as a whole is licensed under the following standard MIT license'],
    ['LLVM libunwind', 'LLVM Exceptions to the Apache 2.0 License'],
    ['Zig runtime', 'Copyright (c) Zig contributors'],
    ['Mozilla CA certificates', 'Mozilla Public License Version 2.0'],
  ])('has %s with its text (%s)', (name, words) => {
    expect(
      fixedParts()
        .find((part) => part.name === name)!
        .licenseTexts.join('\n'),
    ).toContain(words);
  });

  it('uses every text there is', () => {
    const texts = readdirSync(join(import.meta.dirname, 'license-texts'));
    const used = fixedParts().flatMap(({ licenseTexts }) => licenseTexts).length;
    // The one more is ring's.
    expect(texts).toHaveLength(used + 1);
  });
});

describe('buildLicenseList', () => {
  it('sorts by name whatever the origin, removes duplicates and merges identical texts', () => {
    const list = buildLicenseList([
      { name: 'b', version: '1.0.0', license: 'MIT', origin: 'web', licenseTexts: ['MIT'] },
      { name: 'axum', version: '0.8.9', license: 'MIT', origin: 'server', licenseTexts: ['MIT'] },
      { name: 'a', version: '10.0.0', license: 'ISC', origin: 'web', licenseTexts: ['ISC', 'ISC'] },
      { name: 'a', version: '9.0.0', license: 'ISC', origin: 'web', licenseTexts: [] },
      { name: 'b', version: '1.0.0', license: 'MIT', origin: 'web', licenseTexts: ['MIT'] },
      { name: 'b', version: '1.0.0', license: 'BSD-3-Clause', origin: 'server', licenseTexts: ['BSD'] },
      { name: 'C', version: '', license: 'MIT', origin: 'server', licenseTexts: ['MIT'] },
    ]);
    expect(list).toEqual({
      version: 1,
      packages: [
        { name: 'a', version: '9.0.0', license: 'ISC', origin: 'web', texts: [] },
        { name: 'a', version: '10.0.0', license: 'ISC', origin: 'web', texts: [0] },
        { name: 'axum', version: '0.8.9', license: 'MIT', origin: 'server', texts: [1] },
        { name: 'b', version: '1.0.0', license: 'BSD-3-Clause', origin: 'server', texts: [2] },
        { name: 'b', version: '1.0.0', license: 'MIT', origin: 'web', texts: [1] },
        { name: 'C', version: '', license: 'MIT', origin: 'server', texts: [1] },
      ],
      texts: ['ISC', 'MIT', 'BSD'],
    });
  });

  it('says that it is incomplete, and nothing about it otherwise', () => {
    expect(buildLicenseList([], true)).toEqual({ version: 1, incomplete: true, packages: [], texts: [] });
    expect(Object.keys(buildLicenseList([]))).toEqual(['version', 'packages', 'texts']);
  });
});

describe('licenses (plugin)', () => {
  const FILE = 'licenses.json';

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
    const server = join(root, 'server.json');
    const about = {
      crates: [{ package: crate }],
      licenses: [{ id: 'MIT', text: 'MIT, by A', source_path: join(root, 'a/LICENSE'), used_by: [{ crate }] }],
    };
    writeFileSync(server, JSON.stringify(about));
    const parts = fixedParts().map(({ name }) => name);
    const dir = await bundle('console.log(1);', { server });
    expect(names(dir).sort()).toEqual(['a', ...parts].sort());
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
    writeFileSync(server, JSON.stringify({ ...about, crates: [...about.crates, second] }));
    await expect(bundle('console.log(1);', { server })).rejects.toThrow('no license text found for a 2.0.0 (');
  });

  it('stops when the server’s list is not there', async () => {
    const server = join(folder(), 'server.json');
    await expect(bundle('console.log(1);', { server })).rejects.toThrow(`${server} is missing`);
  });
});

// Only with the real list, as in the CI job "Dependencies": it needs cargo about.
describe.runIf(process.env.ROEDY_SERVER_LICENSES)('the list of the server', () => {
  const list = () => readCargoAbout(readFileSync(process.env.ROEDY_SERVER_LICENSES!, 'utf8'));

  it('has every crate of the binary, no other, and a text for each', () => {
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
    const crates = new Set(
      [...tree.matchAll(/^(\S+) v(\S+)/gm)]
        .map(([, name, version]) => `${name}@${version}`)
        .filter((crate) => !crate.startsWith('roedy-')),
    );
    expect(crates.size).toBeGreaterThan(100);
    expect(
      list()
        .map(({ name, version }) => `${name}@${version}`)
        .sort(),
    ).toEqual([...crates].sort());
    expect(list().filter(({ licenseTexts }) => !licenseTexts.length)).toEqual([]);
  });

  it('has all licenses of ring and of the C sources of mimalloc', () => {
    const textOf = (name: string) =>
      list()
        .find((crate) => crate.name === name)!
        .licenseTexts.join('\n');
    expect(textOf('ring')).toContain('BoringSSL');
    expect(textOf('ring')).toContain('Permission to use, copy, modify, and/or distribute this software');
    expect(textOf('ring')).toContain('the fiat-crypto authors');
    expect(textOf('ring')).toContain('Google Inc.');
    expect(textOf('mimalloc')).toContain('Microsoft Corporation');
  });
});
