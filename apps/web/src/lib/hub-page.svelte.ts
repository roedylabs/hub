/**
 * Administration › Apps › the hub itself (`/hub/admin/apps/hub`): everyone with an account and every open invitation
 * (`GET users`), and the version with what the update check knows (`GET admin/updates`). The hub is built in: there
 * is nothing to switch, pair or remove, and no `admin/apps/hub` to ask.
 *
 * The page shows once both have answered, so nothing jumps in later. One that fails or takes too long only leaves its
 * own part out: "Who has access" says so and tries again, the version is the one the session knows.
 */
import { api, Loading } from '@roedy/ui';
import { lostAccess } from '#lib/access.ts';
import type { UpdatesView } from '#lib/admin-updates.svelte.ts';
import { Aside, Retry } from '#lib/load.svelte.ts';
import type { ListedUser } from '#lib/users.svelte.ts';

/** An account or an open invitation, as far as the hub's page counts and names it. */
export type HubUser = Pick<ListedUser, 'id' | 'name' | 'email' | 'role'>;

export class HubPage {
  status = $state<'loading' | 'ready'>('loading');
  readonly loading = new Loading();
  readonly people = new Aside(() =>
    api<{ users: HubUser[] }>('GET', 'users').then(
      ({ users }) => users,
      (error: unknown) => {
        // Without a session or role the layout shows the sign-in or "Access denied" once the account is reloaded.
        lostAccess(error);
        throw error;
      },
    ),
  );
  readonly updates = new Aside(() => api<UpdatesView>('GET', 'admin/updates'));
  readonly #first = new Retry();
  #disposed = false;

  async start(): Promise<void> {
    const missing = () => [this.people, this.updates].some(({ status }) => status === 'failed');
    await this.loading.run(
      this.#first.run(
        () => this.#load(),
        () => !this.#disposed && missing(),
      ),
    );
    if (!this.#disposed) this.status = 'ready';
  }

  async #load(): Promise<void> {
    await Promise.all([this.people.load(), this.updates.load()]);
  }

  /** The connection is back (`network.onReturn`): both load again; a first load on its way is not dropped for that. */
  reload(): void {
    if (this.#first.running) this.#first.again();
    else void this.#load();
  }

  dispose(): void {
    this.#disposed = true;
    this.people.dispose();
    this.updates.dispose();
  }
}
