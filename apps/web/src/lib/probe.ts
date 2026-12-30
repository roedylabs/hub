/**
 * The attempt of "No connection" (`Reconnect` of `@roedy/ui`) on every page of the hub: whether the hub answers.
 */
import { api, NetworkError } from '@roedy/ui';
import type { PublicConfig } from '#lib/state/session.svelte.ts';

/**
 * Asks for `public/config`, which needs no session: any answer counts, a server error too. `then` goes on with the
 * answer and says itself whether the hub is there (the setup, which may be complete by then).
 */
export async function probe(
  signal: AbortSignal,
  then: (config: PublicConfig) => boolean | Promise<boolean> = () => true,
): Promise<boolean> {
  try {
    return await then(await api<PublicConfig>('GET', 'public/config', undefined, { signal }));
  } catch (error) {
    return !(error instanceof NetworkError);
  }
}
