// Taken over from Roedy Mail (`apps/web/src/lib/errors.test.ts`).
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from './api.ts';
import {
  ERRS,
  envRows,
  envText,
  errorCodeOf,
  errorDetails,
  failText,
  gatewayErrorIn,
  gatewayErrorOf,
  isOffline,
  layoutOf,
  loadFailText,
  type ErrorEnv,
  type ErrorPage,
} from './errors.ts';
import { network } from './state/network.svelte.ts';

describe('errorCodeOf', () => {
  it('maps HTTP statuses to the error pages', () => {
    expect(errorCodeOf(404)).toBe('404');
    expect(errorCodeOf(403)).toBe('403');
    expect(errorCodeOf(500)).toBe('500');
    expect(errorCodeOf(502)).toBe('502');
    expect(errorCodeOf(503)).toBe('503');
    expect(errorCodeOf(504)).toBe('504');
    expect(errorCodeOf(400)).toBe('500');
    expect(errorCodeOf(501)).toBe('500');
  });
});

describe('ERRS', () => {
  it('returns the texts of the error pages', () => {
    expect(ERRS['404'].title()).toBe('Page not found');
    expect(ERRS.offline.text('Roedy Hub')).toBe(
      'Check your internet connection. Roedy Hub opens as soon as you’re back online.',
    );
    expect(ERRS['500'].retry).toBe(true);
    expect(ERRS['503'].title()).toBe('App not ready yet');
    expect(ERRS['403'].retry).toBe(false);
  });

  it('shows what went wrong in rose and what is on purpose in the accent, a waiting page bobbing', () => {
    const pages: Record<string, ErrorPage> = ERRS;
    const tiles = Object.fromEntries(
      Object.entries(pages).map(([code, page]) => [code, page.float ? `${page.tone} float` : page.tone]),
    );
    expect(tiles).toEqual({
      '404': 'bad',
      '403': 'bad',
      app: 'bad',
      '500': 'bad',
      '502': 'bad',
      '503': 'acc float',
      off: 'acc',
      maintenance: 'acc float',
      '504': 'bad',
      offline: 'bad',
    });
  });
});

describe('errors of the gateway', () => {
  it('maps the codes of docs/app-contract.md › Errors to their pages', () => {
    expect(gatewayErrorOf('no_app_access')).toBe('app');
    expect(gatewayErrorOf('origin_mismatch')).toBe('403');
    expect(gatewayErrorOf('not_found')).toBe('404');
    expect(gatewayErrorOf('app_unreachable')).toBe('502');
    expect(gatewayErrorOf('app_not_ready')).toBe('503');
    expect(gatewayErrorOf('app_disabled')).toBe('off');
    expect(gatewayErrorOf('app_timeout')).toBe('504');
    for (const unknown of ['', 'internal', 'toString', '__proto__', null, undefined]) {
      expect(gatewayErrorOf(unknown), String(unknown)).toBeNull();
    }
  });

  it('reads the code the gateway put into the page', () => {
    const meta = document.createElement('meta');
    meta.name = 'roedy-error';
    meta.content = 'app_timeout';
    document.head.append(meta);
    try {
      expect(gatewayErrorIn()).toBe('504');
      meta.content = 'something_else';
      expect(gatewayErrorIn()).toBeNull();
    } finally {
      meta.remove();
    }
    expect(gatewayErrorIn()).toBeNull();
  });
});

describe('environment for bug reports', () => {
  const env: ErrorEnv = {
    version: '0.1.0',
    build: 'abc1234',
    mobile: false,
    width: 1440,
    height: 900,
    path: '/password/reset/…',
    browser: 'Test Browser',
    timeZone: 'Europe/Berlin',
    language: 'de',
    region: 'Germany',
  };

  it('names environment and view on the error page (`errorDetails`)', () => {
    expect(errorDetails('500', env).split('\n')).toEqual([
      'Error 500',
      'Version: 0.1.0 · Build abc1234',
      'Layout: Desktop',
      'Screen: 1440 × 900 px',
      'View: /password/reset/…',
      'Browser: Test Browser',
      'Time zone: Europe/Berlin',
      'Language: DE · Germany',
    ]);
  });

  it('lists the rows with rounded sizes and names the layout', () => {
    const rows = envRows({ ...env, mobile: true, width: 390.4, height: 843.6 });
    expect(rows.map(([k]) => k)).toEqual(['Version', 'Layout', 'Screen', 'View', 'Browser', 'Time zone', 'Language']);
    expect(rows[1]?.[1]).toBe('Narrow');
    expect(rows[2]?.[1]).toBe('390 × 844 px');
    expect(layoutOf({ mobile: false })).toBe('Desktop');
    expect(envText('Roedy Mail', env).split('\n').slice(0, 2)).toEqual([
      'Roedy Mail',
      'Version: 0.1.0 · Build abc1234',
    ]);
  });
});

describe('text of the error toast', () => {
  const answered = new ApiError(500, { error: 'internal' });
  const unanswered = new NetworkError(new TypeError('Failed to fetch'));

  afterEach(() => network.forget());

  it('counts as offline only without a server response, not for errors in the code', () => {
    expect(isOffline(unanswered)).toBe(true);
    expect(isOffline(new TypeError('Cannot read properties of undefined'))).toBe(false);
    expect(isOffline(undefined)).toBe(false);
    expect(isOffline(answered)).toBe(false);
    expect(isOffline(new ApiError(401, { error: 'unauthorized' }))).toBe(false);
  });

  it('names “No connection” only while the connection is lost, otherwise the text of the caller', () => {
    expect(failText(answered)).toBe('That didn’t work. Please try again.');
    expect(failText(answered, 'The list could not be refreshed.')).toBe('The list could not be refreshed.');
    // The hub is there, only this request got no answer.
    expect(failText(unanswered)).toBe('That didn’t work. Please try again.');
    expect(failText(unanswered, 'The list could not be refreshed.')).toBe('The list could not be refreshed.');

    network.record(location.origin, false);
    expect(failText(unanswered)).toBe('No connection. Please try again.');
    expect(failText(unanswered, 'The list could not be refreshed.')).toBe('No connection. Please try again.');
    // An answer from before the loss keeps its own text.
    expect(failText(answered)).toBe('That didn’t work. Please try again.');
  });

  it('names the wait time after 429 on a "Couldn’t load …" card, otherwise like the toast', () => {
    expect(loadFailText(new ApiError(429, { error: 'rate_limited', retry_after: 30 }))).toBe(
      'Too many requests. Try again in 30 seconds.',
    );
    expect(loadFailText(answered)).toBe('That didn’t work. Please try again.');
    expect(loadFailText(unanswered)).toBe('That didn’t work. Please try again.');
    network.record(location.origin, false);
    expect(loadFailText(unanswered)).toBe('No connection. Please try again.');
  });
});
