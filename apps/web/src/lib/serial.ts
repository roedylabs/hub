import { ApiError, pageAccount } from '@roedy/ui';

/**
 * Requests to one resource one after another (e.g. the saves of `admin/banner` across page instances): each task
 * starts once the previous one has settled, also if it failed; without a running one it starts at once. The server
 * then commits the writes of this browser in the order they started, and the responses arrive in that order, so
 * the last one applied is the last one stored. Writes from another browser are not covered.
 *
 * A task is for the account the page shows when it is asked for. If the page shows someone else by its turn, or nobody,
 * its request would go out in their name: it does not run, and fails like one that the hub has refused (409
 * `account_mismatch`).
 */
export function serial(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> | null = null;
  return <T>(task: () => Promise<T>): Promise<T> => {
    const account = pageAccount();
    const inTurn = () => {
      if (account !== undefined && account !== pageAccount()) throw new ApiError(409, { error: 'account_mismatch' });
      return task();
    };
    const run = tail ? tail.then(inTurn) : task();
    const done = run.then(
      () => {},
      () => {},
    );
    tail = done;
    void done.then(() => {
      if (tail === done) tail = null;
    });
    return run;
  };
}
