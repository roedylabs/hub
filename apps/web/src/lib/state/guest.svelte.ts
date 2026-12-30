/**
 * State module `guest`: what the guest pages (setup, sign-in, password reset,
 * invitation) share with the layout – the document title of the open screen
 * and the setup's hand-over to the home page. The rest of the shell's state
 * is `ui` of `@roedy/ui`.
 */
export class Guest {
  /**
   * Document title of the open guest page's screen ("Setup token · Setup"), set by its shell; `null` outside the
   * guest pages.
   */
  title = $state<string | null>(null);
  /** The setup has signed the administrator in and opens the home page: `/setup` stays until then. */
  setupLeaving = $state(false);

  /**
   * Sets the open screen's document title (for its shell's `$effect`); the cleanup takes it back, unless the next
   * screen has set its own by then.
   */
  entitle(title: string): () => void {
    this.title = title;
    return () => {
      if (this.title === title) this.title = null;
    };
  }

  /** Back to the start (sign-out). */
  reset(): void {
    this.title = null;
    this.setupLeaving = false;
  }
}

export const guest = new Guest();
