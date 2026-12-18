// Tests of the push guard (node --test scripts/): real pushes through the hooks
// of lefthook.yml, from throwaway clones to bare repositories beside them.
// lefthook skips the `run` jobs of pre-push when it finds no changed files to
// push, so the guard has to refuse main in exactly these cases, too.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

const root = join(import.meta.dirname, '..', '..', '..');
const lefthook = join(root, 'node_modules', '.bin', 'lefthook');

describe('no-push-to-main', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'roedy-push-guard-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));

  // Placeholders for the tools of the other pre-push jobs.
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  for (const tool of ['pnpm', 'cargo']) writeFileSync(join(bin, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

  // Only PATH is inherited: the pre-push hook runs these tests as well, and in a
  // linked worktree Git sets GIT_DIR for it, which would point every command
  // below at the real repository. The only transport allowed is the local one.
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: tmp,
    LEFTHOOK_BIN: lefthook,
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();

  const seed = join(tmp, 'seed');
  git(tmp, 'init', '--quiet', '--initial-branch=main', seed);
  cpSync(join(root, 'lefthook.yml'), join(seed, 'lefthook.yml'));
  cpSync(join(root, 'scripts', 'hooks'), join(seed, 'scripts', 'hooks'), { recursive: true });
  writeFileSync(join(seed, 'old.txt'), 'old\n');
  git(seed, 'add', '--all');
  git(seed, 'commit', '--quiet', '--message=chore: seed');

  /** A clone with the hooks installed, on a branch with one commit that main does not have. */
  function checkout(name, change = (work) => writeFileSync(join(work, 'new.txt'), 'new\n')) {
    const remote = join(tmp, name, 'remote.git');
    const work = join(tmp, name, 'work');
    git(tmp, 'clone', '--quiet', '--bare', seed, remote);
    git(tmp, 'clone', '--quiet', remote, work);
    execFileSync(lefthook, ['install'], { cwd: work, env, stdio: 'pipe' });
    git(work, 'switch', '--quiet', '--create', 'feature');
    change(work);
    git(work, 'add', '--all');
    git(work, 'commit', '--quiet', '--no-verify', '--message=feat: change');
    return work;
  }

  /** The commit of a branch on the remote, empty without one. */
  const remoteHead = (work, branch) => git(work, 'ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0];

  /** Pushes to origin with the hooks; `moved` says whether that changed main there. */
  function push(work, refspec, extraEnv = {}) {
    const before = remoteHead(work, 'main');
    const run = spawnSync('git', ['push', 'origin', refspec], {
      cwd: work,
      env: { ...env, ...extraEnv },
      encoding: 'utf8',
    });
    return { status: run.status, output: run.stdout + run.stderr, moved: remoteHead(work, 'main') !== before };
  }

  function assertRefused(run) {
    assert.notEqual(run.status, 0, run.output);
    assert.match(run.output, /Direct push to main is not allowed/);
    assert.equal(run.moved, false);
  }

  test('refuses new commits', () => {
    assertRefused(push(checkout('new'), 'HEAD:main'));
  });

  test('refuses commits that the branch has already pushed', () => {
    const work = checkout('pushed');
    git(work, 'push', '--quiet', '--no-verify', '--set-upstream', 'origin', 'feature');
    assertRefused(push(work, 'HEAD:main'));
  });

  test('refuses commits that only delete files', () => {
    const work = checkout('deletes', (dir) => rmSync(join(dir, 'old.txt')));
    assertRefused(push(work, 'HEAD:main'));
  });

  test('refuses to delete main', () => {
    const work = checkout('deletion');
    git(work, 'push', '--quiet', '--no-verify', '--set-upstream', 'origin', 'feature');
    assertRefused(push(work, ':main'));
  });

  test('lets other branches through', () => {
    const work = checkout('branch');
    const run = push(work, 'HEAD:refs/heads/feature');
    assert.equal(run.status, 0, run.output);
    assert.equal(remoteHead(work, 'feature'), git(work, 'rev-parse', 'HEAD'));
    assert.equal(run.moved, false);
  });

  test('lets main through with ROEDY_PUSH_MAIN=1', () => {
    const run = push(checkout('exception'), 'HEAD:main', { ROEDY_PUSH_MAIN: '1' });
    assert.equal(run.status, 0, run.output);
    assert.equal(run.moved, true);
  });
});
