/**
 * "Sign out other devices" of the settings (Log's help, Security's signed-in
 * devices): how many other sessions are signed in (`GET auth/sessions`) and
 * signing them all out after the confirmation (`POST
 * auth/sessions/revoke-others`), with its toast.
 */
import { api, failText, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';

export class OtherDevices {
  /** Other signed-in devices; `null` until known. */
  count = $state<number | null>(null);
  /** The count could not be loaded: signing out the others stays possible. */
  failed = $state(false);
  /** The confirmation is open. */
  asking = $state(false);
  busy = $state(false);

  async load(): Promise<void> {
    try {
      const res = await api<{ sessions: { current: boolean }[] }>('GET', 'auth/sessions');
      this.count = res.sessions.filter((s) => !s.current).length;
      this.failed = false;
    } catch {
      this.count = null;
      this.failed = true;
    }
  }

  async signOut(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await api('POST', 'auth/sessions/revoke-others');
      this.count = 0;
      this.failed = false;
      this.asking = false;
      ui.toasts.show(m.devices_out_done(), 'ti-logout');
    } catch (error) {
      ui.toasts.error(failText(error, m.devices_out_failed()));
    } finally {
      this.busy = false;
    }
  }
}
