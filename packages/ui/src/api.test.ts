// Taken over from Roedy Mail (`apps/web/src/lib/api.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, KEEPALIVE_MAX, NetworkError, api, apiBlob, isApiError } from './api.ts';
import { network } from './state/network.svelte.ts';

describe('api', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    network.forget();
  });

  it('reports missing responses as `NetworkError`, error responses as `ApiError`', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(api('GET', 'auth/me')).rejects.toBeInstanceOf(NetworkError);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }))),
    );
    await expect(api('GET', 'auth/me')).rejects.toBeInstanceOf(ApiError);
  });

  it('reports a body that breaks off after the headers as `NetworkError`', async () => {
    const broken = new ReadableStream({ start: (c) => c.error(new DOMException('timed out', 'TimeoutError')) });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(broken, { status: 200 }))),
    );
    await expect(api('POST', 'auth/me/email/resend')).rejects.toBeInstanceOf(NetworkError);
  });

  const breaking = (status = 200) =>
    new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }), { status });
  /** `fetch` whose answers break off after the headers; what `network` asks the hub then gets this. */
  function breakOff(status: number, question: () => Promise<Response>): void {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => (url.endsWith('/public/config') ? question() : Promise.resolve(breaking(status)))),
    );
  }
  const silent = () => Promise.reject(new TypeError('Failed to fetch'));

  it.each<[string, number, () => Promise<unknown>]>([
    ['api', 200, () => api('GET', 'admin/updates')],
    ['apiBlob', 200, () => apiBlob('POST', 'admin/audit/export')],
    ['apiBlob', 500, () => apiBlob('POST', 'admin/audit/export')],
  ])(
    'counts a body that breaks off as no answer (`%s`, %i): lost only if the hub is silent too',
    async (_, status, run) => {
      breakOff(status, () => Promise.resolve(new Response('{}')));
      await expect(run()).rejects.toBeInstanceOf(NetworkError);
      expect(network.offline).toBe(false);

      breakOff(status, silent);
      await expect(run()).rejects.toBeInstanceOf(NetworkError);
      expect(network.offline).toBe(true);

      // A complete error response is an answer.
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))),
      );
      await expect(run()).rejects.toBeInstanceOf(ApiError);
      expect(network.offline).toBe(false);
    },
  );

  it('says nothing about the connection when the caller cancelled it while the body came', async () => {
    const controller = new AbortController();
    const fetch = vi.fn(() => {
      controller.abort();
      return Promise.resolve(breaking());
    });
    vi.stubGlobal('fetch', fetch);
    await expect(api('GET', 'admin/updates', undefined, { signal: controller.signal })).rejects.toBeInstanceOf(
      NetworkError,
    );
    expect(network.offline).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('returns the body as a file with `apiBlob`', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response('a;b', { headers: { 'Content-Type': 'text/csv' } })),
    );
    vi.stubGlobal('fetch', fetch);
    const blob = await apiBlob('POST', 'admin/audit/export');
    expect(await blob.text()).toBe('a;b');
    expect(blob.type).toBe('text/csv');
    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/admin/audit/export');
    expect(fetch.mock.calls[0]![1]).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'fetch' },
    });
  });

  it('reports errors of `apiBlob` like `api`', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{"error":{"code":"forbidden"}}', { status: 403 }))),
    );
    await expect(apiBlob('POST', 'x')).rejects.toSatisfy((error) => isApiError(error, 403));
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('no JSON', { status: 502 }))),
    );
    await expect(apiBlob('POST', 'x')).rejects.toSatisfy((error) => isApiError(error, 502));
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(apiBlob('POST', 'x')).rejects.toBeInstanceOf(NetworkError);
  });

  it('sends keepalive only up to KEEPALIVE_MAX', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response('{}')),
    );
    vi.stubGlobal('fetch', fetch);
    await api('PUT', 'auth/me/avatar/color', { color: 'sage' }, { keepalive: true });
    await api('PUT', 'auth/me/avatar', { image: 'x'.repeat(KEEPALIVE_MAX) }, { keepalive: true });
    await api('DELETE', 'auth/sessions', undefined, { keepalive: true });
    expect(fetch.mock.calls.map(([, init]) => init?.keepalive ?? false)).toEqual([true, false, true]);
  });
});
