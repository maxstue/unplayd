import type { TimelineTransport } from "./useTimeline";
import type { LibraryEventView, LibraryEventsView } from "#shared/timeline";

/** Returns the requests behind {@link useTimeline}; a logged evening is recorded as an event. */
export function useTimelineApi(): TimelineTransport {
  const { track } = useAnalytics();
  return {
    list: (query, signal) =>
      $fetch<LibraryEventsView>("/api/library/events", { query, signal, retry: 0 }),
    log: async (gameId, note, occurredAt) => {
      const event = await $fetch<LibraryEventView>("/api/library/events", {
        method: "POST",
        body: { gameId, note, occurredAt },
      });
      track("evening_logged", { note: note !== null });
      return event;
    },
    remove: (id) => $fetch<null>(`/api/library/events/${id}`, { method: "DELETE" }),
  };
}
