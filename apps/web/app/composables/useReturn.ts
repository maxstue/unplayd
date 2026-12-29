import { onActivated, onDeactivated } from "vue";

/**
 * Calls back when the user comes back to a page that was kept, so it can catch up with what changed
 * meanwhile. The first visit does not count.
 *
 * @param callback - Runs on every return.
 */
export function useReturn(callback: () => unknown) {
  let left = false;
  onDeactivated(() => {
    left = true;
  });
  onActivated(() => {
    if (left) {
      callback();
    }
  });
}
