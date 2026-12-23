import { describe, expect, it } from 'vitest';
import { parsePush, safePath, START_PATH } from '#lib/push-message.ts';

describe('safePath', () => {
  it('lets paths on the origin through, the apps’ too', () => {
    expect(safePath('/hub/account/security')).toBe('/hub/account/security');
    expect(safePath('/calendar/events/1?x=1#y')).toBe('/calendar/events/1?x=1#y');
    expect(safePath('/mail/inbox/%09%2F%2Fevil.example')).toBe('/mail/inbox/%09%2F%2Fevil.example');
  });

  it('never leads off the origin', () => {
    for (const url of [
      'https://example.test/',
      '//example.test/x',
      'javascript:alert(1)',
      '/\\example.test',
      // The URL parser drops tab and newlines: these would resolve to "https://evil.example/".
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r\n/evil.example',
      '/start\u0000',
      '/start\u007f',
      '',
      7,
      null,
    ]) {
      expect(safePath(url)).toBe(START_PATH);
    }
  });
});

describe('parsePush', () => {
  it('reads the hub’s message', () => {
    const raw = JSON.stringify({
      title: 'Invitation: Team meeting',
      body: 'Alex Example invites you to Thursday, 10:00.',
      icon: '/_hub/app-icon-192.png',
      tag: '01JDX9',
      data: { url: '/calendar/events/1' },
    });
    expect(parsePush(raw, 'hub.example.test')).toEqual({
      title: 'Invitation: Team meeting',
      body: 'Alex Example invites you to Thursday, 10:00.',
      icon: '/_hub/app-icon-192.png',
      tag: '01JDX9',
      url: '/calendar/events/1',
    });
  });

  it('shows an unreadable message with the fallback title and then opens the home page', () => {
    expect(parsePush('not JSON', 'hub.example.test')).toEqual({
      title: 'hub.example.test',
      body: '',
      url: '/hub/start',
    });
    expect(parsePush(null, 'hub.example.test').title).toBe('hub.example.test');
    expect(parsePush('[]', 'hub.example.test').url).toBe(START_PATH);
  });

  it('takes icons on the origin only and leaves out an empty tag', () => {
    for (const icon of [
      'https://example.test/i.png',
      '//example.test/i.png',
      '/\t/example.test/i.png',
      '/\\example.test/i.png',
    ]) {
      const raw = JSON.stringify({ title: 'T', body: 'B', icon, tag: '', data: {} });
      expect(parsePush(raw, 'x')).toEqual({ title: 'T', body: 'B', url: START_PATH });
    }
  });
});
