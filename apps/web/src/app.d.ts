// Types for SvelteKit.
declare global {
  namespace App {
    interface Error {
      /** The tab opened without a connection: a file of its page did not load, nor did the hub answer (`hooks.client.ts`). */
      offline?: boolean;
    }
  }
}

export {};
