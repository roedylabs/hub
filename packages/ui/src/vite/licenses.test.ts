// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { CRATE_TEXTS, SERVER_PARTS } from './license-parts.ts';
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

/** A license text by hand, as an app has it beside its vite.config.ts. */
const byHand = (text: string) => pathToFileURL(join(folder({ 'text.txt': text }), 'text.txt'));

describe('packageRootOf', () => {
  const here = import.meta.dirname;

  it('finds the package in the pnpm store', () => {
    expect(
      packageRootOf('/repo/node_modules/.pnpm/svelte@5.57.2/node_modules/svelte/src/internal/client/index.js', here),
    ).toBe('/repo/node_modules/.pnpm/svelte@5.57.2/node_modules/svelte');
  });

  it('detects scoped packages and strips query and \\0', () => {
    expect(packageRootOf('\0/a/node_modules/@sveltejs/kit/src/runtime/client/entry.js?v=1', here)).toBe(
      '/a/node_modules/@sveltejs/kit',
    );
  });

  it('knows the package of the bundler’s helpers', () => {
    expect(packageRootOf('\0vite/preload-helper.js', here)).toBe(resolvePackageRoot(['vite'], here));
    expect(packageRootOf('\0rolldown/runtime.js', here)).toBe(resolvePackageRoot(['vite', 'rolldown'], here));
    expect(readPackage(resolvePackageRoot(['vite', 'rolldown'], here))?.name).toBe('rolldown');
  });

  it('ignores own code', () => {
    expect(packageRootOf('/repo/apps/web/src/routes/+page.svelte', here)).toBeUndefined();
    expect(packageRootOf('\0virtual:own', here)).toBeUndefined();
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
  const npm = (pkg: object, files: Record<string, string> = {}, options?: Parameters<typeof readPackage>[1]) =>
    readPackage(folder({ 'package.json': JSON.stringify(pkg), ...files }), options);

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

  it('leaves out the app’s own packages, and takes all for those of others without a word about them', () => {
    const ui = { name: '@roedy/ui', version: '0.1.0', license: 'AGPL-3.0-only' };
    expect(npm(ui, { LICENSE: 'AGPL' })).toMatchObject({ name: '@roedy/ui', licenseTexts: ['AGPL'] });
    // With the flag `g`, an expression goes on where it stopped in the name before.
    for (const own of [/^@roedy\//, /^@roedy\//g]) {
      for (let i = 0; i < 2; i++) expect(npm(ui, { LICENSE: 'AGPL' }, { own })).toBeUndefined();
      expect(npm({ ...ui, name: 'roedy' }, {}, { own })).toBeDefined();
    }
  });

  it('adds the texts by hand to those of the package', () => {
    const texts = { demo: [byHand('\nMIT, by Demo\n'), byHand('Notice\r\nof Demo')], other: [byHand('Other')] };
    const demo = { name: 'demo', version: '1.0.0', license: 'MIT' };
    expect(npm(demo, {}, { texts })?.licenseTexts).toEqual(['MIT, by Demo', 'Notice\nof Demo']);
    expect(npm(demo, { LICENSE: 'MIT' }, { texts })?.licenseTexts).toEqual(['MIT', 'MIT, by Demo', 'Notice\nof Demo']);
    // An empty one is none.
    expect(npm(demo, {}, { texts: { demo: [byHand(' \n')] } })?.licenseTexts).toEqual([]);
  });

  it('takes no text by hand for a package without one, even if every object has its name', () => {
    const pkg = { name: 'constructor', version: '1.0.0', license: 'MIT' };
    expect(npm(pkg, { LICENSE: 'MIT, by C' })?.licenseTexts).toEqual(['MIT, by C']);
    expect(npm(pkg, {}, { texts: { constructor: [byHand('By hand')] } })?.licenseTexts).toEqual(['By hand']);
  });

  it('understands legacy license fields', () => {
    expect(npm({ name: 'legacy', version: '1.0.0', licenses: [{ type: 'MIT' }, 'Apache-2.0'] })).toMatchObject({
      license: 'MIT OR Apache-2.0',
      licenseTexts: [],
    });
  });

  it('takes Vite’s own license, not those of the packages built into Vite', () => {
    const [text, ...others] = readPackage(resolvePackageRoot(['vite'], import.meta.dirname))!.licenseTexts;
    expect(others).toEqual([]);
    expect(text).toContain('MIT License');
    expect(text).not.toContain('undled dependencies');
  });
});

/**
 * Output of `cargo about` for crates in a folder of their own: name → files, and the texts found by it. A name is for
 * version 1.0.0, `a@2.0.0` for another one.
 */
function cargoAbout(
  crates: Record<string, Record<string, string>>,
  texts: { id?: string; text: string; file?: string; of: string[] }[],
): string {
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
  return JSON.stringify({
    crates: Object.keys(crates).map((name) => ({ package: crate(name) })),
    licenses: texts.map(({ id = 'MIT', text, file, of }) => ({
      id,
      text,
      source_path: file ? join(root, file) : null,
      used_by: of.map((name) => ({ crate: crate(name) })),
    })),
  });
}

describe('readCargoAbout', () => {
  const textsOf = (...args: Parameters<typeof readCargoAbout>) =>
    Object.fromEntries(readCargoAbout(...args).map(({ name, licenseTexts }) => [name, licenseTexts]));

  it('gives every crate its texts, and leaves out the app’s own', () => {
    const about = cargoAbout({ a: {}, b: {}, 'acme-server': {} }, [
      { text: 'MIT, by A\n', file: 'a/LICENSE', of: ['a', 'b'] },
      { text: 'ISC', file: 'b/LICENSE-ISC', of: ['b'] },
      { text: 'MIT, by Acme', file: 'acme-server/LICENSE', of: ['acme-server'] },
    ]);
    expect(readCargoAbout(about, { own: /^acme-/ })).toEqual([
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
    expect(textsOf(about)['acme-server']).toEqual(['MIT, by Acme']);
  });

  it('gives each version of a crate its own texts, so that one without any stands out', () => {
    const list = readCargoAbout(
      cargoAbout({ a: {}, 'a@2.0.0': {}, 'a@3.0.0': {} }, [
        { text: 'MIT, 2025 by A', file: 'a/LICENSE', of: ['a'] },
        { text: 'MIT, 2026 by A', file: 'a@2.0.0/LICENSE', of: ['a@2.0.0'] },
      ]),
    );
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
    expect(textsOf(cargoAbout({ a: files }, [{ text: 'MIT, by A', file: 'a/LICENSE', of: ['a'] }]))).toEqual({
      a: ['MIT, by A', 'Notice of A', 'Unicode'],
    });
  });

  it('takes neither source code nor a template without its copyright line for a license text', () => {
    const about = cargoAbout({ a: {}, b: {}, 'roedy-hub-contract': {} }, [
      { text: '// Copyright A\nfn main() {}', file: 'a/src/main.rs', of: ['a'] },
      { text: 'Copyright (c) <year> <copyright holders>', of: ['a'] },
      { id: 'Apache-2.0', text: 'Apache License', of: ['b'] },
      { id: 'AGPL-3.0-only', text: 'GNU Affero', of: ['roedy-hub-contract'] },
    ]);
    expect(textsOf(about)).toEqual({ a: [], b: ['Apache License'], 'roedy-hub-contract': ['GNU Affero'] });
  });

  it('gives mimalloc the license that comes with its C sources, and ring the notices in its sources', () => {
    // Found by its name: the two need not have the same version.
    const about = cargoAbout({ mimalloc: {}, 'libmimalloc-sys@3.0.0': {}, ring: {} }, [
      { text: 'Copyright (c) <year> <copyright holders>', of: ['mimalloc'] },
      { text: 'MIT, by M', file: 'libmimalloc-sys@3.0.0/mimalloc/LICENSE', of: ['libmimalloc-sys@3.0.0'] },
      { text: 'ISC', file: 'ring/LICENSE-other-bits', of: ['ring'] },
    ]);
    expect(textsOf(about)).toEqual({
      mimalloc: ['MIT, by M'],
      'libmimalloc-sys': ['MIT, by M'],
      ring: ['ISC', expect.stringContaining('Google Inc.')],
    });
  });

  it('takes what the app knows about its crates, beside what it knows itself', () => {
    const about = cargoAbout({ a: {}, 'a-sys': {}, b: {}, ring: {} }, [
      { text: 'MIT, by A', file: 'a-sys/LICENSE', of: ['a-sys'] },
      { text: 'ISC', file: 'ring/LICENSE', of: ['ring'] },
    ]);
    const texts = { b: [byHand('MIT, by B')], ring: [byHand('Notice')] };
    expect(textsOf(about, { texts, licensedBy: { a: 'a-sys' } })).toEqual({
      a: ['MIT, by A'],
      'a-sys': ['MIT, by A'],
      b: ['MIT, by B'],
      ring: ['ISC', expect.stringContaining('Google Inc.'), 'Notice'],
    });
  });

  it('takes nothing by hand for a crate without it, even if every object has its name', () => {
    const about = cargoAbout({ constructor: {} }, [
      { text: 'MIT, by C', file: 'constructor/LICENSE', of: ['constructor'] },
    ]);
    expect(readCargoAbout(about).map(({ licenseTexts }) => licenseTexts)).toEqual([['MIT, by C']]);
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
      fixedParts(Object.values(SERVER_PARTS))
        .find((part) => part.name === name)!
        .licenseTexts.join('\n'),
    ).toContain(words);
  });

  it('takes the app’s own, with a version if there is one', () => {
    const part = { name: 'Database', license: 'MIT', texts: [byHand('MIT, by D\n')] };
    expect(fixedParts([part, { ...part, version: '2.1.0', url: 'https://example.com/d' }])).toEqual([
      { name: 'Database', version: '', license: 'MIT', origin: 'server', licenseTexts: ['MIT, by D'] },
      {
        name: 'Database',
        version: '2.1.0',
        license: 'MIT',
        url: 'https://example.com/d',
        origin: 'server',
        licenseTexts: ['MIT, by D'],
      },
    ]);
  });

  it('uses every text there is', () => {
    const used = [...Object.values(SERVER_PARTS).flatMap(({ texts }) => texts), ...Object.values(CRATE_TEXTS).flat()];
    expect(used.map(({ pathname }) => basename(pathname)).sort()).toEqual(
      readdirSync(join(import.meta.dirname, 'license-texts')).sort(),
    );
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

  it('keeps parts apart whose names and versions an app has chosen', () => {
    const part = { license: 'MIT', origin: 'server' as const, licenseTexts: ['MIT'] };
    expect(
      buildLicenseList([
        { ...part, name: 'model', version: 'en@2' },
        { ...part, name: 'model@en', version: '2' },
      ]).packages.map(({ name, version }) => [name, version]),
    ).toEqual([
      ['model', 'en@2'],
      ['model@en', '2'],
    ]);
  });

  it('says that it is incomplete, and nothing about it otherwise', () => {
    expect(buildLicenseList([], true)).toEqual({ version: 1, incomplete: true, packages: [], texts: [] });
    expect(Object.keys(buildLicenseList([]))).toEqual(['version', 'packages', 'texts']);
  });
});

// Real builds of an app that is not the hub. How the hub lists its own packages is in apps/web/vite/licenses.test.ts.
describe('licenses', () => {
  /** An npm package under this name; without a text it has no license file. */
  const npm = (name: string, text?: string) => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: '1.0.0', license: 'MIT', main: 'index.js' }),
    [`node_modules/${name}/index.js`]: `console.log('${name}');`,
    ...(text ? { [`node_modules/${name}/LICENSE`]: text } : {}),
  });

  /** Builds an app that imports these packages, or what its own main.js does; its list, and what the plugin said. */
  async function app(files: Record<string, string>, options: Partial<LicensesOptions> = {}) {
    const imports = Object.keys(files)
      .flatMap((file) => /^node_modules\/(.+)\/package\.json$/.exec(file)?.[1] ?? [])
      .map((name) => `import '${name}';`);
    const root = folder({ 'main.js': imports.join('\n') || 'console.log(1);', ...files });
    const said: string[] = [];
    await build({
      configFile: false,
      root,
      publicDir: false,
      logLevel: 'silent',
      plugins: [licenses({ fileName: 'licenses.json', ...options })],
      build: {
        rolldownOptions: {
          input: join(root, 'main.js'),
          onLog: (_level, { plugin, message }) => {
            if (plugin === 'roedy:licenses') said.push(message);
          },
        },
      },
    });
    const list = JSON.parse(readFileSync(join(root, 'dist/licenses.json'), 'utf8')) as LicenseFile;
    const texts = Object.fromEntries(list.packages.map(({ name, texts }) => [name, texts.map((i) => list.texts[i])]));
    return { list, texts, said };
  }

  it('has every package in it, those of Roedy as well, but for the app’s own', async () => {
    const files = { ...npm('@acme/icons', 'MIT, by Acme'), ...npm('@roedy/ui', 'AGPL'), ...npm('demo', 'MIT, by D') };
    const all = { '@acme/icons': ['MIT, by Acme'], '@roedy/ui': ['AGPL'], demo: ['MIT, by D'] };
    expect((await app(files)).texts).toEqual(all);
    expect((await app(files, { own: /^@acme\// })).texts).toEqual({ '@roedy/ui': ['AGPL'], demo: ['MIT, by D'] });
  });

  // `node_modules` as npm has it, directly in Vite's root: in pnpm's there is a second one further back in the path.
  it('has the packages of which only a font gets into the build', async () => {
    const font = (name: string) => ({
      ...npm(name, `OFL, ${name}`),
      [`node_modules/${name}/index.css`]: `@font-face { font-family: ${name}; src: url('./font.woff2'); }`,
      // Too large for Vite to write it into the style sheet.
      [`node_modules/${name}/font.woff2`]: name.repeat(5000),
    });
    const { texts } = await app({
      ...font('by-import'),
      ...font('@by/url'),
      ...font('by-script'),
      'main.js': `
        import './own.css';
        console.log(new URL('./node_modules/by-script/font.woff2', import.meta.url).href);`,
      'own.css': `
        @import 'by-import/index.css';
        @font-face { font-family: own; src: url('@by/url/font.woff2'); }`,
    });
    expect(texts).toEqual({
      '@by/url': ['OFL, @by/url'],
      'by-import': ['OFL, by-import'],
      'by-script': ['OFL, by-script'],
    });
  });

  it('has a package that Vite does not tell of once the app includes it', async () => {
    const files = {
      'node_modules/reset/package.json': JSON.stringify({ name: 'reset', version: '1.0.0', license: 'MIT' }),
      'node_modules/reset/LICENSE': 'MIT, by R',
      'node_modules/reset/index.css': 'html { line-height: 1.15; }',
      'main.js': `import './own.css';`,
      'own.css': `@import 'reset/index.css';`,
    };
    expect((await app(files, { include: ['reset'] })).texts).toEqual({ reset: ['MIT, by R'] });
  });

  it('stops at a package without a license text, until the app names a file with it', async () => {
    const files = { ...npm('bare'), ...npm('demo', 'MIT, by D') };
    await expect(app(files)).rejects.toThrow('no license text found for bare 1.0.0: name a file with it in texts');
    // An empty file is none, and that of a crate with the same name is not the package's.
    await expect(app(files, { texts: { bare: [byHand('\n')] } })).rejects.toThrow('no license text found for bare');
    const about = join(folder({ 'about.json': cargoAbout({}, []) }), 'about.json');
    const server = { about, parts: [], texts: { bare: [byHand('MIT, by the crate')] } };
    await expect(app(files, { server })).rejects.toThrow('no license text found for bare');
    const { texts } = await app(files, { texts: { bare: [byHand('MIT, by B')] } });
    expect(texts).toEqual({ bare: ['MIT, by B'], demo: ['MIT, by D'] });
  });

  it('adds the crates and the parts that the app names, from a file below its root', async () => {
    const files = { ...npm('demo', 'MIT, by D'), 'target/about.json': cargoAbout({ bare: {}, 'acme-server': {} }, []) };
    const database = { name: 'Database', version: '2.1.0', license: 'MIT', texts: [byHand('MIT, by the database')] };
    const server = { about: 'target/about.json', parts: [SERVER_PARTS.zig, database] };
    await expect(app(files, { own: /^acme-/, server })).rejects.toThrow(
      'no license text found for bare 1.0.0: name a file with it in texts, for a crate in server.texts',
    );
    const crate = { bare: [byHand('MIT, by B')] };
    const { list, texts, said } = await app(files, { own: /^acme-/, server: { ...server, texts: crate } });
    expect(texts).toEqual({
      bare: ['MIT, by B'],
      Database: ['MIT, by the database'],
      demo: ['MIT, by D'],
      'Zig runtime': [expect.stringContaining('Zig contributors')],
    });
    expect(list).not.toHaveProperty('incomplete');
    expect(said).toEqual([]);
  });

  it('says that something is missing, unless nothing in the server is by others', async () => {
    const files = npm('demo', 'MIT, by D');
    // Without a word about the server; and as on a developer's machine, where cargo about did not run.
    const parts = [SERVER_PARTS.rust];
    for (const server of [undefined, { about: undefined, parts }, { about: '', parts }]) {
      const { list, texts, said } = await app(files, server && { server });
      expect(list.incomplete).toBe(true);
      expect(texts).toEqual({ demo: ['MIT, by D'] });
      expect(said).toEqual([
        expect.stringMatching(/^the list says that it is incomplete.*server\.about.*server to false/),
      ]);
    }
    const { list, said } = await app(files, { server: false });
    expect(list).not.toHaveProperty('incomplete');
    expect(said).toEqual([]);
  });

  it('stops when the output of cargo about is not there', async () => {
    const server = { about: 'target/about.json', parts: [] };
    await expect(app({}, { server })).rejects.toThrow(/server\.about: \/.*\/target\/about\.json is missing/);
  });
});
