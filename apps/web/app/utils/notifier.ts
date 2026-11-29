import type { createToastManager } from "reka-ui";

/** Reports the outcome of a confirmed or failed user action. */
export interface Notifier {
  /**
   * @param key - Identifies the subject, e.g. one game. A newer message with the same key replaces
   *   the visible one and restarts its timer, so repeated actions never stack duplicates.
   */
  success: (message: string, key?: string) => void;
  error: (message: string, key?: string) => void;
}

/** Errors stay a little longer than confirmations, which disappear after five seconds. */
export const errorToastDuration = 8000;

/**
 * Builds a {@link Notifier} on a Reka UI toast manager.
 *
 * @param manager - The app's manager from `createToastManager()`.
 */
export function toastNotifier(
  manager: Pick<ReturnType<typeof createToastManager>, "add">,
): Notifier {
  return {
    success: (message, key = message) =>
      void manager.add({ id: key, title: message, status: "success", type: "background" }),
    error: (message, key = message) =>
      void manager.add({
        id: key,
        title: message,
        status: "error",
        type: "foreground",
        duration: errorToastDuration,
      }),
  };
}
