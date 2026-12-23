// The two kinds of release, played through (node --test scripts/): runs
// scripts/release.sh with the real git-cliff configurations in a throwaway
// repository whose origin is a directory, in the order packages, hub, packages,
// hub. A release must change only its own files, each changelog must hold all
// of its commits whatever was released in between, and the step "Version" of
// the release workflows must let exactly these tags pass. Then the npm tag that
// scripts/packages.sh publishes under. Stand-ins replace gh, pnpm, cargo and
// npm: nothing reaches the network or this repository.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

const HUB = {
  what: 'hub',
  tag: 'v',
  title: 'v',
  changelog: 'CHANGELOG.md',
  cliff: 'cliff.toml',
  workflow: 'release.yml',
};
const PACKAGES = {
  what: 'packages',
  tag: 'packages-v',
  title: 'packages v',
  changelog: 'packages/CHANGELOG.md',
  cliff: 'cliff.packages.toml',
  workflow: 'release-packages.yml',
};

describe('release.sh', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'roedy-release-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const repo = join(tmp, 'repo');
  const bin = join(tmp, 'bin');
  const env = {
    // Without the variables of a hook (GIT_DIR …): in the pre-push hook they name this repository.
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    PATH: `${bin}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    TOOLS: join(root, 'node_modules', '.bin'),
    PULL_REQUEST: join(tmp, 'pull-request'),
  };

  const run = (command, args, vars = {}) =>
    spawnSync(command, args, { cwd: repo, encoding: 'utf8', env: { ...env, ...vars } });
  function git(...args) {
    const { status, stdout, stderr } = run('git', args);
    assert.equal(status, 0, `git ${args.join(' ')}: ${stderr}`);
    return stdout.trim();
  }
  function write(path, text, mode) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { mode });
  }

  // `gh auth status` succeeds, `gh pr create` records its arguments.
  write(join(bin, 'gh'), '#!/bin/sh\n[ "$1" = auth ] || printf \'%s\\0\' "$@" >"$PULL_REQUEST"\n', 0o755);
  // `pnpm exec <tool> …` without the check of the dependencies.
  write(join(bin, 'pnpm'), '#!/bin/sh\nshift\ntool=$1\nshift\nexec "$TOOLS/$tool" "$@"\n', 0o755);
  // `cargo update --workspace`: the version of the crates in the lockfile.
  write(join(bin, 'cargo'), "#!/bin/sh\ngrep '^version = ' Cargo.toml >Cargo.lock\n", 0o755);
  // `npm view <package>@<version> version` finds nothing, `npm view <package> dist-tags.latest` answers with
  // $LATEST or fails without it, `npm publish` records its arguments.
  write(
    join(bin, 'npm'),
    `#!/bin/sh
case "$1 $3" in
"view version") exit 1 ;;
"view dist-tags.latest") [ -n "$LATEST" ] && echo "$LATEST" ;;
*) echo "$@" >>"$PUBLISHED" ;;
esac
`,
    0o755,
  );

  // The real files, at the version they once started with.
  mkdirSync(repo);
  git('init', '--quiet', '--bare', '--initial-branch=main', join(tmp, 'origin.git'));
  git('init', '--quiet', '--initial-branch=main');
  git('remote', 'add', 'origin', join(tmp, 'origin.git'));
  for (const { cliff } of [HUB, PACKAGES]) write(join(repo, cliff), read(cliff));
  for (const path of ['package.json', 'packages/tokens/package.json', 'packages/ui/package.json']) {
    write(join(repo, path), read(path).replace(/^ {2}"version": ".*"/m, '  "version": "0.1.0"'));
  }
  write(join(repo, 'Cargo.toml'), read('Cargo.toml').replace(/^version = ".*"$/m, 'version = "0.1.0"'));
  write(join(repo, 'Cargo.lock'), 'version = "0.1.0"\n');
  git('add', '.');

  let pullRequests = 0;
  /** Commits what is staged on main as the squash merge of a pull request (GitHub appends its number); returns the commit. */
  function squash(title) {
    git('commit', '--quiet', '-m', `${title} (#${++pullRequests})`);
    git('push', '--quiet', 'origin', 'main');
    return git('rev-parse', 'HEAD');
  }
  /** Lands a change of these files on main. */
  function land(title, ...paths) {
    git('switch', '--quiet', 'main');
    for (const path of paths) write(join(repo, path), `${title}\n`);
    git('add', '--', ...paths);
    return squash(title);
  }

  const script = (...args) => run(join(root, 'scripts', 'release.sh'), args);
  function succeeds(...args) {
    const { status, stderr } = script(...args);
    assert.equal(status, 0, `release.sh ${args.join(' ')}: ${stderr}`);
  }
  function refuses(args, message) {
    const { status, stderr } = script(...args);
    assert.notEqual(status, 0, `release.sh ${args.join(' ')} succeeded`);
    assert.match(stderr, message);
  }

  /** A whole release: pull request, merge, tag. Returns the files it changed on main. */
  function release({ what, tag, title }, version) {
    refuses(['tag', what, version], /merge the release PR first/);
    succeeds('prepare', what, version);
    const args = readFileSync(env.PULL_REQUEST, 'utf8').split('\0');
    const option = (name) => args[args.indexOf(name) + 1];
    assert.equal(option('--base'), 'main');
    assert.equal(option('--title'), `chore(release): ${title}${version}`);
    git('switch', '--quiet', 'main');
    git('merge', '--quiet', '--squash', option('--head'));
    const commit = squash(option('--title'));
    refuses(['prepare', what, version], /origin\/main already has version/);
    // A push that fails must not get in the way of the next try.
    const hook = join(tmp, 'origin.git', 'hooks', 'pre-receive');
    write(hook, '#!/bin/sh\nexit 1\n', 0o755);
    refuses(['tag', what, version], /could not push tag/);
    rmSync(hook);
    succeeds('tag', what, version);
    assert.equal(git('rev-parse', 'origin/main'), commit);
    assert.equal(git('rev-parse', `${tag}${version}^{commit}`), commit);
    assert.equal(git('ls-remote', '--tags', 'origin', `${tag}${version}^{}`).split('\t')[0], commit);
    return git('diff', '--name-only', `${commit}^`, commit).split('\n');
  }

  /** The sections of a changelog, newest first, with the numbers of their pull requests. */
  function sections(text) {
    return text
      .split(/^## /m)
      .slice(1)
      .map((section) => [
        /^\[(.+)\] – \d{4}-\d{2}-\d{2}$/m.exec(section)?.[1],
        [...section.matchAll(/^- .*\(\[#(\d+)\]\(/gm)].map((entry) => Number(entry[1])).sort((a, b) => a - b),
      ]);
  }
  /** The sections of the changelog on main. */
  const released = ({ changelog }) => sections(git('show', `origin/main:${changelog}`));

  test('the first release may take the version the files start with', () => {
    squash('feat(server): add the gateway');
    land('feat(tokens): add the tokens', 'packages/tokens/src/tokens.ts');
    land('feat(ui): add the dialog', 'packages/ui/src/dialog.ts', 'apps/web/src/page.ts');
    land('docs(repo): describe the packages', 'packages/README.md');
    for (const version of ['0.0.0', '0.0.9', '0.0.9-rc.1']) {
      refuses(['prepare', 'packages', version], / is lower than 0\.1\.0, which the files start with/);
    }
    // A pre-release of that version may come first; its pull request stays open here.
    succeeds('prepare', 'packages', '0.1.0-rc.1');
    assert.deepEqual(release(PACKAGES, '0.1.0'), ['packages/CHANGELOG.md']);
    // The first commit carries the packages' package.json.
    assert.deepEqual(released(PACKAGES), [['0.1.0', [1, 2, 3]]]);
  });

  test("a release of the hub has every commit, also those of the packages' releases before it", () => {
    land('fix(server): close idle connections', 'crates/server/src/main.rs');
    assert.deepEqual(release(HUB, '0.1.0'), ['CHANGELOG.md']);
    assert.deepEqual(released(HUB), [['0.1.0', [1, 2, 3, 4, 6]]]);
  });

  test('a release of the packages leaves the hub alone and has only what changed them', () => {
    land('feat(ui): add the table', 'packages/ui/src/table.ts', 'apps/web/src/page.ts');
    land('fix(server): keep the session', 'crates/server/src/main.rs');
    assert.deepEqual(release(PACKAGES, '0.1.1'), [
      'packages/CHANGELOG.md',
      'packages/tokens/package.json',
      'packages/ui/package.json',
    ]);
    assert.deepEqual(released(PACKAGES), [
      ['0.1.1', [8]],
      ['0.1.0', [1, 2, 3]],
    ]);
  });

  test('a release of the hub leaves the packages alone', () => {
    assert.deepEqual(release(HUB, '0.2.0'), ['CHANGELOG.md', 'Cargo.lock', 'Cargo.toml', 'package.json']);
    assert.deepEqual(released(HUB), [
      ['0.2.0', [8, 9]],
      ['0.1.0', [1, 2, 3, 4, 6]],
    ]);
    // One line each in the files that hold the version.
    const oneLineEach = '2 files changed, 2 insertions(+), 2 deletions(-)';
    assert.equal(git('diff', '--shortstat', 'v0.1.0', 'v0.2.0', '--', 'package.json', 'Cargo.toml'), oneLineEach);
    assert.equal(git('diff', '--shortstat', 'packages-v0.1.0', 'packages-v0.1.1', '--', '*/package.json'), oneLineEach);
  });

  test('git-cliff finds the same releases from the tags alone', () => {
    const cliff = (...args) => sections(run('pnpm', ['exec', 'git-cliff', ...args]).stdout);
    git('switch', '--quiet', 'main');
    for (const kind of [HUB, PACKAGES]) assert.deepEqual(cliff('--config', kind.cliff), released(kind), kind.what);
    // The notes of the GitHub release (release.yml).
    assert.deepEqual(cliff('--latest', '--strip', 'all'), released(HUB).slice(0, 1));
  });

  test('refuses what cannot be the next release', () => {
    refuses(['tag', 'packages', '0.1.1'], /tag packages-v0\.1\.1 already exists/);
    refuses(['prepare', 'packages', '0.1.1-rc.1'], /version 0\.1\.1-rc\.1 is not greater than 0\.1\.1 on origin\/main/);
    refuses(['prepare', 'hub', '0.1.1'], /version 0\.1\.1 is not greater than 0\.2\.0 on origin\/main/);
    refuses(['prepare', 'hub', '1.0.0'], /version '1\.0\.0' invalid/);
    refuses(['prepare', 'crates', '0.3.0'], /usage: /);
  });

  /** Publishes the packages at a version while npm has another one as "latest"; returns the npm tag each one got. */
  function publish(version, latest) {
    const tarballs = join(tmp, 'tarballs', version);
    mkdirSync(tarballs, { recursive: true });
    git('switch', '--quiet', 'main');
    for (const name of ['tokens', 'ui']) {
      const manifest = JSON.stringify({ name: `@roedy/${name}`, version });
      write(join(repo, 'packages', name, 'package.json'), manifest);
      write(join(tmp, 'package', 'package.json'), manifest);
      run('tar', ['-czf', join(tarballs, `roedy-${name}-${version}.tgz`), '-C', tmp, 'package']);
    }
    const published = join(tmp, 'published');
    writeFileSync(published, '');
    const { status, stderr } = run(join(root, 'scripts', 'packages.sh'), ['publish-npm', tarballs], {
      LATEST: latest,
      PUBLISHED: published,
    });
    git('restore', '.');
    assert.equal(status === 0, latest !== '', stderr);
    return [...readFileSync(published, 'utf8').matchAll(/^publish .* --tag (\S+) --provenance$/gm)].map(
      ([, tag]) => tag,
    );
  }

  test('npm\'s "latest" moves only to a newer stable version', () => {
    // 0.0.0 is the empty version that a maintainer publishes first.
    assert.deepEqual(publish('0.1.0', '0.0.0'), ['latest', 'latest']);
    assert.deepEqual(publish('0.1.10', '0.1.9'), ['latest', 'latest']);
    assert.deepEqual(publish('0.1.9', '0.1.10'), ['older', 'older']);
    assert.deepEqual(publish('0.2.0-rc.1', '0.1.10'), ['next', 'next']);
    // npm makes the very first version "latest", whatever its tag.
    assert.deepEqual(publish('0.1.0', '0.1.0-rc.1'), ['latest', 'latest']);
    // Without an answer from npm nothing is published.
    assert.deepEqual(publish('0.1.0', ''), []);
  });

  /** Runs the step "Version" of a release workflow for a tag that was pushed on a commit. */
  function gate({ workflow }, tag, commit = tag) {
    const step = /^ {6}- name: Version\n(?: {8}.*\n)*? {8}run: \|\n((?: {10}.*\n)+)/m.exec(
      read(`.github/workflows/${workflow}`),
    );
    assert.ok(step, `${workflow}: step "Version" not found`);
    git('switch', '--quiet', '--detach', commit);
    const file = join(tmp, 'runner');
    const { status, stdout } = run('bash', ['-e', '-c', step[1].replace(/^ {10}/gm, '')], {
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: tag,
      GITHUB_SHA: git('rev-parse', 'HEAD'),
      GITHUB_OUTPUT: file,
      GITHUB_ENV: file,
      GITHUB_STEP_SUMMARY: file,
    });
    return status === 0 ? 'passes' : stdout;
  }

  test('the workflows publish only from these tags on these commits', () => {
    for (const tag of ['v0.1.0', 'v0.2.0']) assert.equal(gate(HUB, tag), 'passes');
    for (const tag of ['packages-v0.1.0', 'packages-v0.1.1']) assert.equal(gate(PACKAGES, tag), 'passes');

    assert.match(gate(HUB, 'v0.3.0', 'v0.2.0'), /does not match version 0\.2\.0/);
    assert.match(gate(PACKAGES, 'packages-v0.2.0', 'packages-v0.1.1'), /does not match version 0\.1\.1/);
    // The other's release commit has the version as well.
    assert.match(gate(HUB, 'v0.1.0', 'packages-v0.1.1'), /is not on the release commit/);
    assert.match(gate(PACKAGES, 'packages-v0.1.1', 'v0.2.0'), /is not on the release commit/);
    // The branch of the release PR has the title as well, but is not what was merged.
    assert.match(gate(HUB, 'v0.2.0', 'chore/release-0.2.0'), /is not on main/);
    assert.match(gate(PACKAGES, 'packages-v0.1.1', 'chore/release-packages-0.1.1'), /is not on main/);
  });
});

test('both changelogs have the same format', () => {
  const common = (path) =>
    read(path)
      .replace(/^ *# .*\n/gm, '')
      .replace(/^header = """\n[^]*?"""\n/m, '')
      .replace(/^(tag_pattern|include_paths) = .*\n/gm, '')
      .replace(/trim_start_matches\(pat="(packages-)?v"\)/, 'trim_start_matches(pat="v")');
  assert.match(common('cliff.toml'), /^body = """/m);
  assert.equal(common('cliff.packages.toml'), common('cliff.toml'));
});
