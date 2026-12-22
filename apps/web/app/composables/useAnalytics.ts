import type { LibraryEntryView, PlayStatus } from "#shared/library";
import type { Track } from "../utils/analytics";

/** Returns the function that records product events; it does nothing on the server. */
export function useAnalytics(): { track: Track } {
  const { $track } = useNuxtApp();
  return { track: $track ?? (() => {}) };
}

/** Returns a function that saves the play status of a library game and records the change. */
export function useSaveStatus() {
  const { track } = useAnalytics();
  return async (gameId: string, status: PlayStatus) => {
    // An explicit type: inferring it from the path exceeds TypeScript's depth limit.
    await $fetch<LibraryEntryView>(`/api/library/${gameId}`, { method: "PATCH", body: { status } });
    track("status_changed", { status });
  };
}
