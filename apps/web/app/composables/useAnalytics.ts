import { statusPatch, type GameStatus, type LibraryEntryView } from "#shared/library";
import type { Track } from "../utils/analytics";

/** Returns the function that records product events; it does nothing on the server. */
export function useAnalytics(): { track: Track } {
  const { $track } = useNuxtApp();
  return { track: $track ?? (() => {}) };
}

/** Returns a function that saves the status of a game, which adds an untracked one, and records the change. */
export function useSaveStatus() {
  const { track } = useAnalytics();
  return async (gameId: string, status: GameStatus) => {
    // An explicit type: inferring it from the path exceeds TypeScript's depth limit.
    const saved = await $fetch<LibraryEntryView>(`/api/library/${gameId}`, {
      method: "PATCH",
      body: statusPatch(status),
    });
    track("status_changed", { status });
    return saved;
  };
}
