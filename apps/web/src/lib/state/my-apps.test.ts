import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeApp } from '#lib/apps.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { homeApp } from '#lib/test/apps.ts';

const app = (slug: string): HomeApp =>
  homeApp({ slug, name: slug, description: '', url: `/${slug}/`, icon: `/api/v1/apps/${slug}/icon.svg`, search: true });

/** An answer to `GET apps` that comes when `release` is called. */
function held(apps: HomeApp[]) {
  let release = () => {};
  const reply = () =>
    new Promise<{ body: { apps: HomeApp[] } }>((done) => {
      release = () => done({ body: { apps } });
    });
  return { reply, release: () => release() };
}

beforeEach(() => myApps.reset());
afterEach(() => vi.unstubAllGlobals());

describe('the user’s apps', () => {
  it('loads once while a request runs and keeps fresh apps', async () => {
    const { calls } = mockApi({ 'GET apps': [{ body: { apps: [app('mail')] } }] });
    await Promise.all([myApps.load(), myApps.load()]);
    await myApps.load();
    expect(calls).toHaveLength(1);
    expect(myApps.apps.map((a) => a.slug)).toEqual(['mail']);
  });

  it('drops an answer from before the account was reset', async () => {
    const old = held([app('mail')]);
    const { calls } = mockApi({ 'GET apps': [old.reply, { body: { apps: [app('notes')] } }] });
    const first = myApps.load();
    myApps.reset();
    // The next account asks again instead of waiting for the old request.
    await myApps.load();
    old.release();
    await first;
    expect(calls).toHaveLength(2);
    expect(myApps.apps.map((a) => a.slug)).toEqual(['notes']);
  });

  it('keeps the list the home page handed over against an older request', async () => {
    const old = held([app('mail')]);
    mockApi({ 'GET apps': [old.reply] });
    const first = myApps.load();
    myApps.set([app('notes')]);
    old.release();
    await first;
    expect(myApps.apps.map((a) => a.slug)).toEqual(['notes']);
  });
});
