/**
 * Vite plugin: writes the list of everything in an app that others wrote, with the license texts that have to go along
 * with it (docs/app-contract.md § 7.3; `LicenseStore` reads it). In it are
 *
 * - every npm package with code or files in the build, from the module graph, not from package.json, and
 * - with `server` the crates of the binary, from `cargo about`, and what no tool finds (`license-parts.ts`).
 *
 * A package without a license text stops the build.
 *
 * Taken over from Roedy Mail (`apps/web/vite/licenses.ts`).
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import type { LicensePackage } from '../licenses.svelte.ts';
import { CRATE_TEXTS, LICENSED_BY, type FixedPart, type LicenseTexts } from './license-parts.ts';

/** A package with its texts, before `buildLicenseList()` puts indices in their place. */
export interface CollectedPackage extends Omit<LicensePackage, 'texts'> {
  licenseTexts: string[];
}

/** The list as the file has it (docs/app-contract.md § 7.3). */
export interface LicenseFile {
  version: 1;
  /** Built without the packages of the server. */
  incomplete?: true;
  packages: LicensePackage[];
  texts: string[];
}

const NODE_MODULES = '/node_modules/';
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([-.][\w.-]*)?$/i;
const SOURCE_FILE = /\.(rs|c|h|S)$/;
/** Folders of a crate that do not get into the binary. */
const NOT_BUILT = /^(tests?|benches|examples|fuzz)\//;

/** The bundler's own helpers, which have no file: start of their id and the way to their package. */
const VIRTUAL_MODULES: [prefix: string, chain: string[]][] = [
  ['\0vite/', ['vite']],
  ['\0rolldown/', ['vite', 'rolldown']],
];

/** Where Vite's LICENSE.md goes on with the packages built into Vite itself. Only its helper gets into an app. */
const BUILT_INTO_VITE = '\n# Licenses of bundled dependencies';

/** Licenses whose text is the same for everyone. Most others begin with who has the copyright. */
const SAME_FOR_ALL = /^(Apache-2\.0|AGPL-3\.0-(only|or-later))$/;

/** Fixed sort order regardless of the build machine's locale. */
const collator = new Intl.Collator('en', { numeric: true });

/** A license text without the empty lines around it; the first line keeps its indent, which often centers it. */
const tidy = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[^\S\n]*\n)+/, '')
    .trimEnd();

/** What is given by hand for a package. One can be called `constructor`, which every object has. */
const given = <T>(byName: Record<string, T>, name: string) => (Object.hasOwn(byName, name) ? byName[name] : undefined);

const textsFrom = (files: URL[] = []) => files.map((file) => tidy(readFileSync(file, 'utf8'))).filter(Boolean);

/** With `search`, since `test` skips a name after every match if the expression has the flag `g`. */
const isOwn = (name: string, own: RegExp | undefined) => !!own && name.search(own) >= 0;

/**
 * Root of a package, looked up from the folder of the app; with chains like `['vite', 'rolldown']` each link is resolved
 * from the previous one.
 */
export function resolvePackageRoot(chain: string[], dir: string): string {
  let base = pathToFileURL(join(dir, 'package.json')).href;
  for (const name of chain) {
    const packageJson = findPackageJSON(name, base);
    if (!packageJson) throw new Error(`package ${name} not found (from ${base})`);
    base = pathToFileURL(realpathSync(packageJson)).href;
  }
  return dirname(fileURLToPath(base));
}

/** Root of the package a module of the app in `dir` comes from, or `undefined` for own code. */
export function packageRootOf(id: string, dir: string): string | undefined {
  const virtual = VIRTUAL_MODULES.find(([prefix]) => id.startsWith(prefix));
  if (virtual) return resolvePackageRoot(virtual[1], dir);
  const path = id.replace(/^\0/, '').split('?')[0]!.replaceAll('\\', '/');
  const at = path.lastIndexOf(NODE_MODULES);
  if (at < 0) return undefined;
  const segments = path.slice(at + NODE_MODULES.length).split('/');
  const nameLength = segments[0]?.startsWith('@') ? 2 : 1;
  const name = segments.slice(0, nameLength);
  if (name.length < nameLength || name.some((part) => !part)) return undefined;
  return path.slice(0, at + NODE_MODULES.length) + name.join('/');
}

const SHORTCUT_HOSTS: Record<string, string> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
};

/** URL from `repository` (shorthands `owner/repo`, `gitlab:owner/repo`, `git@host:owner/repo`, `git+https://…`). */
export function repositoryUrl(repository: unknown): string | undefined {
  const raw = typeof repository === 'string' ? repository : (repository as { url?: unknown } | undefined)?.url;
  if (typeof raw !== 'string') return undefined;
  const shortcut = /^(?:(github|gitlab|bitbucket):)?([\w.-]+\/[\w.-]+)$/.exec(raw);
  if (shortcut) return `https://${SHORTCUT_HOSTS[shortcut[1] ?? 'github']}/${shortcut[2]!.replace(/\.git$/, '')}`;
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/.exec(raw);
  if (scp) return `https://${scp[1]}/${scp[2]!.replace(/\.git$/, '')}`;
  return raw
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/[\w.-]+@/, 'https://')
    .replace(/\.git$/, '');
}

function licenseOf(pkg: Record<string, unknown>): string {
  const { license, licenses } = pkg as { license?: unknown; licenses?: unknown };
  if (typeof license === 'string') return license;
  if (license && typeof license === 'object' && 'type' in license) return String(license.type);
  if (Array.isArray(licenses)) {
    return licenses
      .map((entry: unknown) => (typeof entry === 'string' ? entry : (entry as { type?: unknown } | null)?.type))
      .filter((type): type is string => typeof type === 'string')
      .join(' OR ');
  }
  return 'UNKNOWN';
}

/** Name, version, license and license texts of an npm package; `undefined` for the app's own. */
export function readPackage(
  root: string,
  { own, texts = {} }: Pick<LicensesOptions, 'own' | 'texts'> = {},
): CollectedPackage | undefined {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
  const name = String(pkg.name);
  if (isOwn(name, own)) return undefined;
  const licenseTexts = readdirSync(root)
    .filter((file) => LICENSE_FILE.test(file))
    .sort()
    .map((file) => readFileSync(join(root, file), 'utf8'))
    .map((text) => tidy(name === 'vite' ? text.split(BUILT_INTO_VITE)[0]! : text))
    .filter(Boolean);
  const url = typeof pkg.homepage === 'string' ? pkg.homepage : repositoryUrl(pkg.repository);
  return {
    name,
    version: String(pkg.version),
    license: licenseOf(pkg),
    ...(url ? { url } : {}),
    origin: 'web',
    licenseTexts: [...licenseTexts, ...textsFrom(given(texts, name))],
  };
}

interface Crate {
  name: string;
  version: string;
  license?: string | null;
  repository?: string | null;
  homepage?: string | null;
  manifest_path: string;
}

/** The parts of `cargo about generate --format json` in use here. */
interface CargoAbout {
  crates: { package: Crate }[];
  licenses: { id: string; text: string; source_path: string | null; used_by: { crate: Crate }[] }[];
}

/**
 * License files `cargo about` leaves out since the crate's `license` does not speak of them: those in subfolders, for
 * code taken over from others, and a NOTICE, which Apache-2.0 wants passed on.
 */
function furtherTexts(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name) && !SOURCE_FILE.test(entry.name))
    .filter((entry) => entry.parentPath !== root || /^notice/i.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !NOT_BUILT.test(relative(root, file).replaceAll('\\', '/')))
    .sort()
    .map((file) => tidy(readFileSync(file, 'utf8')));
}

/** A crate can be in the binary in more than one version. */
const versionOf = ({ name, version }: Pick<Crate, 'name' | 'version'>) => `${name}@${version}`;

/** The crates from the output of `cargo about generate --format json`, without the app's own. */
export function readCargoAbout(
  json: string,
  { own, texts = {}, licensedBy = {} }: Pick<LicensesOptions, 'own'> & Omit<ServerLicenses, 'about' | 'parts'> = {},
): CollectedPackage[] {
  const about = JSON.parse(json) as CargoAbout;
  const found = new Map<string, string[]>();
  for (const { id, text, source_path: file, used_by } of about.licenses) {
    // It also takes a short source file with a notice at its top for a license text. And where it finds no file, it
    // gives the license's template: enough if everyone has the same text, but in the others the copyright line is missing.
    if (file ? SOURCE_FILE.test(file) : !SAME_FOR_ALL.test(id)) continue;
    for (const { crate } of used_by) {
      found.set(versionOf(crate), [...(found.get(versionOf(crate)) ?? []), tidy(text)]);
    }
  }
  return about.crates.flatMap(({ package: crate }) => {
    const { name, version, license, repository, homepage } = crate;
    if (isOwn(name, own)) return [];
    const url = repository ?? homepage;
    const project = given(licensedBy, name) ?? given(LICENSED_BY, name);
    // Only what belongs to this version: with the texts of another one, nobody would notice that it has none.
    const holder = project ? about.crates.find((other) => other.package.name === project)?.package : crate;
    return {
      name,
      version,
      license: license ?? 'UNKNOWN',
      ...(url ? { url: url.replace(/\.git$/, '') } : {}),
      origin: 'server',
      licenseTexts: [
        ...((holder && found.get(versionOf(holder))) ?? []),
        ...furtherTexts(dirname(crate.manifest_path)),
        ...textsFrom(given(CRATE_TEXTS, name)),
        ...textsFrom(given(texts, name)),
      ],
    };
  });
}

/** The parts no tool finds, as packages of the server. */
export function fixedParts(parts: FixedPart[]): CollectedPackage[] {
  return parts.map(({ texts, ...part }) => ({
    ...part,
    version: part.version ?? '',
    origin: 'server',
    licenseTexts: textsFrom(texts),
  }));
}

/**
 * The list as the file has it: every text once and the packages by name, as the dialog shows them, all in a fixed
 * order, so that the same state gives the same file.
 */
export function buildLicenseList(packages: CollectedPackage[], incomplete = false): LicenseFile {
  const texts: string[] = [];
  const textIndex = new Map<string, number>();
  const unique = new Map<string, CollectedPackage>();
  for (const pkg of packages) unique.set(JSON.stringify([pkg.origin, pkg.name, pkg.version]), pkg);
  const sorted = [...unique.values()].sort(
    (a, b) =>
      collator.compare(a.name, b.name) ||
      collator.compare(a.version, b.version) ||
      collator.compare(a.origin, b.origin),
  );
  return {
    version: 1,
    ...(incomplete ? { incomplete } : {}),
    packages: sorted.map(({ licenseTexts, ...pkg }) => ({
      ...pkg,
      texts: [...new Set(licenseTexts)].map((text) => {
        let index = textIndex.get(text);
        if (index === undefined) {
          index = texts.push(text) - 1;
          textIndex.set(text, index);
        }
        return index;
      }),
    })),
    texts,
  };
}

/** The packages of a list written before, with their texts again. */
function packagesOf(list: LicenseFile): CollectedPackage[] {
  return list.packages.map(({ texts, ...pkg }) => ({ ...pkg, licenseTexts: texts.map((i) => list.texts[i]!) }));
}

/** What others wrote in the app's server, or in its image beside it. */
export interface ServerLicenses {
  /**
   * Path from Vite's root to what `cargo about generate --format json` has written. `undefined` where it did not run, as
   * on a developer's machine: then nothing of the server is in the list, which says so (`incomplete`).
   */
  about: string | undefined;
  /** What no lockfile names, such as the C library: those of `SERVER_PARTS` that are in it, and the app's own. */
  parts: FixedPart[];
  /** Texts for crates without a license file, or beside it. */
  texts?: LicenseTexts;
  /** Crates without a license file, and the crate from the same project that has it. */
  licensedBy?: Record<string, string>;
}

export interface LicensesOptions {
  /** The list's place in the output. */
  fileName: string;
  /**
   * Names of the app's own packages and crates, which are not in the list: `/^(@acme\/|acme-)/`. Without it all are by
   * others, `@roedy/ui` as well.
   */
  own?: RegExp | undefined;
  /**
   * Packages with something in the build that is neither in the module graph nor a file there: the runtime Paraglide
   * writes to src/lib/paraglide, styles from an `@import` in CSS, small files that Vite embeds, code of a Web Worker.
   */
  include?: string[];
  /** Texts for npm packages without a license file, or beside it. */
  texts?: LicenseTexts;
  /**
   * The server's side; `false` if nothing in it is by others. Without a word about it the list says that it is
   * `incomplete`, with `append` what it said before.
   */
  server?: ServerLicenses | false;
  /** Adds to the list an earlier build left there, instead of beginning a new one. */
  append?: boolean;
}

export function licenses(options: LicensesOptions): Plugin {
  const { fileName, own, include = [], server, append = false } = options;
  let root = process.cwd();
  /** The output of `cargo about`, if there is one. */
  let about: string | undefined;
  let before: LicenseFile | undefined;
  let fromServer: CollectedPackage[] | undefined;
  // Over all environments of a build: SvelteKit builds the service worker as one of its own into the same folder. Each
  // writes the list again, so the last one has to have the packages of all.
  let roots: Set<string> | undefined;
  return {
    name: 'roedy:licenses',
    apply: 'build',
    applyToEnvironment: (environment) => environment.config.consumer === 'client',
    configResolved(config) {
      root = config.root;
      if (server && server.about) {
        about = resolve(root, server.about);
        if (!existsSync(about)) throw new Error(`server.about: ${about} is missing, cargo about has not written it`);
      }
      const list = resolve(root, config.build.outDir, fileName);
      if (append && existsSync(list)) before = JSON.parse(readFileSync(list, 'utf8')) as LicenseFile;
    },
    generateBundle(_options, bundle) {
      if (!roots && !append && server !== false && !about) {
        this.info(
          'the list says that it is incomplete, it has nothing of the server: set server.about to the output of ' +
            'cargo about, or server to false if nothing there is by others',
        );
      }
      roots ??= new Set(include.map((name) => resolvePackageRoot([name], root)));
      for (const file of Object.values(bundle)) {
        // Assets name their files from Vite's root: without a slash in front, if `node_modules` is right there.
        const ids = file.type === 'chunk' ? file.moduleIds : file.originalFileNames.map((name) => resolve(root, name));
        for (const id of ids) {
          const packageRoot = packageRootOf(id, root);
          if (packageRoot) roots.add(resolve(root, packageRoot));
        }
      }
      if (server && about) {
        fromServer ??= [
          ...readCargoAbout(readFileSync(about, 'utf8'), { ...server, own }),
          ...fixedParts(server.parts),
        ];
      }
      const packages = [
        ...(before ? packagesOf(before) : []),
        ...[...roots].flatMap((dir) => readPackage(dir, options) ?? []),
        ...(fromServer ?? []),
      ];
      const bare = packages
        .filter(({ licenseTexts }) => !licenseTexts.length)
        .map(({ name, version }) => `${name} ${version}`.trimEnd());
      if (bare.length) {
        this.error(
          `no license text found for ${bare.join(', ')}: name a file with it in texts, for a crate in server.texts`,
        );
      }
      const known = server === false || !!about || (!!before && !before.incomplete);
      this.emitFile({ type: 'asset', fileName, source: `${JSON.stringify(buildLicenseList(packages, !known))}\n` });
    },
  };
}
