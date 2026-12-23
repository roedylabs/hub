// The two versions of this repository (node --test scripts/); each has releases
// of its own (scripts/release.sh). The hub's: the root package.json is the
// source, and `just release` writes it to Cargo.toml (the crates, also
// `roedy-hub-contract` and `roedy-jmap` on crates.io). The npm packages'
// (packages/*): one version for all of them, set by `just release-packages`;
// it says nothing about the hub's. A copy that drifts would publish under
// another version than the release.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const json = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const SEMVER_0X = /^0\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;

/** The workspace packages under packages/, which are all published. */
const packages = readdirSync(join(root, 'packages'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `packages/${entry.name}/package.json`)
  .filter((path) => existsSync(join(root, path)));

test("the hub's version is SemVer 0.x, the same in Cargo.toml", () => {
  const { version } = json('package.json');
  assert.match(version, SEMVER_0X);
  const cargo = readFileSync(join(root, 'Cargo.toml'), 'utf8');
  const section = cargo.slice(cargo.indexOf('[workspace.package]'));
  assert.equal(/^version = "([^"]+)"$/m.exec(section)?.[1], version);
});

test('the npm packages share one SemVer 0.x version', () => {
  assert.deepEqual(
    packages.map((path) => json(path).name),
    ['@roedy/tokens', '@roedy/ui'],
  );
  const versions = new Set(packages.map((path) => json(path).version));
  assert.equal(versions.size, 1, `different versions: ${[...versions].join(', ')}`);
  assert.match([...versions][0], SEMVER_0X);
});

test('the npm packages are publishable', () => {
  for (const path of packages) {
    const pkg = json(path);
    assert.equal(pkg.private, undefined, `${path} must not be private`);
    assert.equal(pkg.license, 'AGPL-3.0-only', path);
    assert.equal(pkg.repository?.url, 'git+https://github.com/roedylabs/hub.git', path);
    assert.equal(pkg.repository?.directory, path.replace('/package.json', ''), path);
    assert.equal(pkg.publishConfig?.access, 'public', path);
    // The workspace uses the sources, the published package the build.
    assert.ok(pkg.publishConfig?.exports, `${path}: publishConfig.exports`);
    for (const [entry, target] of Object.entries(pkg.publishConfig.exports)) {
      const files = typeof target === 'string' ? [target] : Object.values(target);
      for (const file of files) assert.doesNotMatch(file, /^\.\/src\//, `${path}: ${entry}`);
    }
  }
});

test('the npm packages depend on each other in their shared version', () => {
  for (const path of packages) {
    const pkg = json(path);
    for (const [name, spec] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
      // `workspace:*` becomes the exact version when packing.
      if (name.startsWith('@roedy/')) assert.equal(spec, 'workspace:*', `${path}: ${name}`);
    }
  }
});
