/**
 * A push message from its arrival to the click, as the hub's service worker handles it: the click opens the message's
 * page, or brings a window to the front that shows it already. jsdom has no service worker: what the worker calls are
 * stand-ins, its events plain ones.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

interface Window {
  url: string;
  focus: () => Promise<void>;
}

const clients = {
  matchAll: vi.fn<() => Promise<Window[]>>(),
  openWindow: vi.fn<(url: string) => Promise<null>>(),
};
const registration = { showNotification: vi.fn<(title: string, options: NotificationOptions) => Promise<void>>() };

beforeAll(async () => {
  vi.stubGlobal('clients', clients);
  vi.stubGlobal('registration', registration);
  await import('./index.ts');
});

beforeEach(() => {
  vi.clearAllMocks();
  clients.matchAll.mockResolvedValue([]);
  clients.openWindow.mockResolvedValue(null);
  registration.showNotification.mockResolvedValue();
});

/** Sends the worker an event and waits until it is done with it. */
async function send(type: string, fields: object): Promise<void> {
  const work: Promise<unknown>[] = [];
  const waitUntil = (promise: Promise<unknown>) => void work.push(promise);
  self.dispatchEvent(Object.assign(new Event(type), fields, { waitUntil }));
  await Promise.all(work);
}

/** The hub's message `data` arrives, is shown and clicked. */
async function clicked(data: object | undefined): Promise<void> {
  const raw = JSON.stringify({ title: 'Roedy Hub', body: 'Hello', tag: 'test', data });
  await send('push', { data: { text: () => raw } });
  const [title, options] = registration.showNotification.mock.lastCall!;
  expect(title).toBe('Roedy Hub');
  const close = vi.fn();
  await send('notificationclick', { notification: { data: options.data as unknown, close } });
  expect(close).toHaveBeenCalledOnce();
}

const at = (path: string) => new URL(path, self.location.origin).href;

describe('a click on a push message', () => {
  it.each([
    ['its link', { url: '/mail/inbox?x=1' }, '/mail/inbox?x=1'],
    ['the home page the hub names for a message without a link', { url: '/hub/start' }, '/hub/start'],
    ['the home page when the message names nothing', undefined, '/hub/start'],
    ['the home page instead of another origin', { url: 'https://evil.example/' }, '/hub/start'],
  ])('opens %s', async (_, data, path) => {
    await clicked(data);
    expect(clients.openWindow).toHaveBeenCalledExactlyOnceWith(at(path));
  });

  it('brings the window to the front that shows the home page already', async () => {
    const other = { url: at('/hub/start/notifications'), focus: vi.fn(() => Promise.resolve()) };
    const home = { url: at('/hub/start'), focus: vi.fn(() => Promise.resolve()) };
    clients.matchAll.mockResolvedValue([other, home]);
    await clicked({ url: '/hub/start' });
    expect(home.focus).toHaveBeenCalledOnce();
    expect(other.focus).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });
});
