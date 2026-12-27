/**
 * Waits for a time, but not past an abort.
 *
 * @param delayMs - How long to wait.
 * @param signal - Signal whose abort ends the wait early.
 * @throws The signal's reason once it is aborted.
 */
export async function wait(delayMs: number, signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(finish, delayMs);
    function finish() {
      clearTimeout(timeout);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
  signal.throwIfAborted();
}
