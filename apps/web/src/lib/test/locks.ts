/**
 * A Web Locks API for tests (jsdom has none), enough for `#lib/codes-pending.ts`. Not a test file.
 */
/** The Web Locks API (jsdom has none): one lock at a time, the others wait in turn or, `ifAvailable`, get `null`. */
export function fakeLocks(): void {
  let held = false;
  const queue: (() => void)[] = [];
  async function request(
    name: string,
    options: LockOptions | LockGrantedCallback<unknown>,
    callback?: LockGrantedCallback<unknown>,
  ): Promise<unknown> {
    const opts = typeof options === 'function' ? {} : options;
    const granted = typeof options === 'function' ? options : callback;
    if (!granted) throw new TypeError('no callback');
    if (held) {
      if (opts.ifAvailable) return granted(null);
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    held = true;
    try {
      return await granted({ name, mode: 'exclusive' });
    } finally {
      const next = queue.shift();
      if (next) next();
      else held = false;
    }
  }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
}

/** Takes the stub away again (after each test). */
export function dropLocks(): void {
  Reflect.deleteProperty(navigator, 'locks');
}
