/**
 * Vite plugin: writes the list of everything in the hub that others wrote, with the license texts that have to go along
 * with it (`LicenseStore` in `@roedy/ui` reads it). In it are
 *
 * - every npm package with code or files in the build, from the module graph, not from package.json, and
 * - with `server` the crates of the binary, from `cargo about`, and what no tool finds (`license-parts.ts`).
 *
 * Taken over from Roedy Mail (`apps/web/vite/licenses.ts`).
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import type { LicensePackage } from '../licenses.svelte.ts';
import { CRATE_TEXTS, FIXED_PARTS, LICENSED_BY } from './license-parts.ts';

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

/** The hub's own packages and crates: published, but not by others. */
const OWN = /^(@roedy\/|roedy-)/;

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

/** Where Vite's LICENSE.md goes on with the packages built into Vite itself. Only its helper gets into the hub. */
const BUILT_INTO_VITE = '\n# Licenses of bundled dependencies';

/** Fixed sort order regardless of the build machine's locale. */
const collator = new Intl.Collator('en', { numeric: true });

/** A license text without the empty lines around it; the first line keeps its indent, which often centers it. */
const tidy = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[^\S\n]*\n)+/, '')
    .trimEnd();

/** Root of a package; with chains like `['vite', 'rolldown']` each link is resolved from the previous one. */
export function resolvePackageRoot(chain: string[], dir: string): string {
  let base = pathToFileURL(join(dir, 'package.json')).href;
  for (const name of chain) {
    const packageJson = findPackageJSON(name, base);
    if (!packageJson) throw new Error(`package ${name} not found (from ${base})`);
    base = pathToFileURL(realpathSync(packageJson)).href;
  }
  return dirname(fileURLToPath(base));
}

/** Root of the package a module comes from, or `undefined` for own code. */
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

/** Name, version, license and license texts of an npm package; `undefined` for the hub's own. */
export function readPackage(root: string): CollectedPackage | undefined {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
  const name = String(pkg.name);
  if (OWN.test(name)) return undefined;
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
    licenseTexts,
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

const copiedText = (file: string) => tidy(readFileSync(join(import.meta.dirname, 'license-texts', file), 'utf8'));

/** The crates from the output of `cargo about generate --format json`, without the hub's own. */
export function readCargoAbout(json: string): CollectedPackage[] {
  const about = JSON.parse(json) as CargoAbout;
  const found = new Map<string, string[]>();
  for (const { id, text, source_path: file, used_by } of about.licenses) {
    // It also takes a short source file with a notice at its top for a license text. And where it finds no file, it
    // gives the license's template, which only Apache-2.0 can do with: in the others the copyright line is missing.
    if (file ? SOURCE_FILE.test(file) : id !== 'Apache-2.0') continue;
    for (const { crate } of used_by) {
      found.set(versionOf(crate), [...(found.get(versionOf(crate)) ?? []), tidy(text)]);
    }
  }
  return about.crates.flatMap(({ package: crate }) => {
    const { name, version, license, repository, homepage } = crate;
    if (OWN.test(name)) return [];
    const url = repository ?? homepage;
    // Only what belongs to this version: with the texts of another one, nobody would notice that it has none.
    const holder = LICENSED_BY[name]
      ? about.crates.find((other) => other.package.name === LICENSED_BY[name])?.package
      : crate;
    return {
      name,
      version,
      license: license ?? 'UNKNOWN',
      ...(url ? { url: url.replace(/\.git$/, '') } : {}),
      origin: 'server',
      licenseTexts: [
        ...((holder && found.get(versionOf(holder))) ?? []),
        ...furtherTexts(dirname(crate.manifest_path)),
        ...(CRATE_TEXTS[name] ?? []).map(copiedText),
      ],
    };
  });
}

/** The parts no tool finds. Their version is that of the tools that build the hub, which the list does not know. */
export function fixedParts(): CollectedPackage[] {
  return FIXED_PARTS.map(({ texts, ...part }) => ({
    ...part,
    version: '',
    origin: 'server',
    licenseTexts: texts.map(copiedText),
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
  for (const pkg of packages) unique.set(`${pkg.origin}:${pkg.name}@${pkg.version}`, pkg);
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

export interface LicensesOptions {
  /** The list's place in the output. */
  fileName: string;
  /**
   * Packages whose code is in the build without being in the module graph, such as the runtime Paraglide writes to
   * src/lib/paraglide.
   */
  include?: string[];
  /**
   * Output of `cargo about` (`pnpm licenses:server`); without it the list has only the web app's packages, and says
   * that it is `incomplete`.
   */
  server?: string | undefined;
  /** Adds to the list an earlier build left there, instead of beginning a new one. */
  append?: boolean;
}

export function licenses({ fileName, include = [], server, append = false }: LicensesOptions): Plugin {
  let root = process.cwd();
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
      if (server && !existsSync(server)) throw new Error(`${server} is missing: pnpm licenses:server writes it`);
      const list = resolve(root, config.build.outDir, fileName);
      if (append && existsSync(list)) before = JSON.parse(readFileSync(list, 'utf8')) as LicenseFile;
    },
    generateBundle(_options, bundle) {
      if (!roots && !server && !append) {
        this.info('without the packages of the server: ROEDY_SERVER_LICENSES is not set (just web sets it)');
      }
      roots ??= new Set(include.map((name) => resolvePackageRoot([name], root)));
      for (const file of Object.values(bundle)) {
        for (const id of file.type === 'chunk' ? file.moduleIds : file.originalFileNames) {
          const packageRoot = packageRootOf(id, root);
          // Assets name their files relative to the root.
          if (packageRoot) roots.add(resolve(root, packageRoot));
        }
      }
      if (server) fromServer ??= [...readCargoAbout(readFileSync(server, 'utf8')), ...fixedParts()];
      const packages = [
        ...(before ? packagesOf(before) : []),
        ...[...roots].flatMap((dir) => readPackage(dir) ?? []),
        ...(fromServer ?? []),
      ];
      const bare = packages
        .filter(({ licenseTexts }) => !licenseTexts.length)
        .map(({ name, version }) => `${name} ${version}`.trimEnd());
      if (bare.length) this.error(`no license text found for ${bare.join(', ')} (see vite/license-parts.ts)`);
      const list = buildLicenseList(packages, !server && (!before || !!before.incomplete));
      this.emitFile({ type: 'asset', fileName, source: `${JSON.stringify(list)}\n` });
    },
  };
}
