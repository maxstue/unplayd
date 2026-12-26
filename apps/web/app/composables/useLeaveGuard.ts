import type { RouteLocationNormalized } from "vue-router";

/**
 * Holds back leaving the page while it has unsaved input. Navigation inside the app waits for
 * `settle`; closing or reloading the tab shows the browser's own prompt.
 *
 * @param dirty - Tells whether there is unsaved input.
 * @returns `asking` while a navigation waits, and `settle` to continue or cancel it.
 */
export function useLeaveGuard(dirty: () => boolean) {
  const asking = ref(false);
  let answer: ((leave: boolean) => void) | undefined;
  function settle(leave: boolean) {
    asking.value = false;
    answer?.(leave);
    answer = undefined;
  }
  function guard(to: RouteLocationNormalized, from: RouteLocationNormalized) {
    if (to.path === from.path || !dirty()) {
      return true;
    }
    // A newer navigation replaces one that still waits for an answer.
    answer?.(false);
    asking.value = true;
    return new Promise<boolean>((resolve) => {
      answer = resolve;
    });
  }
  onBeforeRouteLeave(guard);
  // Another game uses the same route.
  onBeforeRouteUpdate(guard);

  function warnOnUnload(event: BeforeUnloadEvent) {
    if (dirty()) {
      event.preventDefault();
    }
  }
  onMounted(() => window.addEventListener("beforeunload", warnOnUnload));
  onBeforeUnmount(() => window.removeEventListener("beforeunload", warnOnUnload));
  return { asking: readonly(asking), settle };
}
