import { onScopeDispose, ref, watch, type Ref } from "vue";
import type { EventFilters, LibraryEventView, LibraryEventsView } from "#shared/timeline";
import type { Notifier } from "../utils/notifier";

export interface TimelineTransport {
  list: (filters: EventFilters, signal: AbortSignal) => Promise<LibraryEventsView>;
  /** Without a time the game was played now. */
  log: (gameId: string, note: string | null, occurredAt?: string) => Promise<LibraryEventView>;
  remove: (eventId: string) => Promise<unknown>;
}

/**
 * Loads the events matching the current filters, newest first, and logs or removes played days.
 *
 * @param filters - Current {@link EventFilters}, or `null` to load nothing yet; changes reload.
 * @param transport - {@link TimelineTransport} for listing, logging and removing events.
 * @param notify - {@link Notifier} for confirmed and failed writes.
 * @returns `events` (`null` until loaded) and `failed`, plus `refresh`, `log` and `remove`.
 */
export function useTimeline(
  filters: Ref<EventFilters | null>,
  transport: TimelineTransport,
  notify?: Notifier,
) {
  const events = ref<LibraryEventView[] | null>(null);
  const failed = ref(false);
  const saving = ref(false);
  let controller: AbortController | undefined;

  async function refresh() {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    failed.value = false;
    if (!filters.value) {
      return;
    }
    try {
      const { items } = await transport.list(filters.value, current.signal);
      if (!current.signal.aborted) {
        events.value = items;
      }
    } catch {
      if (!current.signal.aborted) {
        failed.value = true;
      }
    }
  }
  watch(
    filters,
    () => {
      events.value = null;
      void refresh();
    },
    { immediate: true, deep: true },
  );
  onScopeDispose(() => controller?.abort());

  function insert(event: LibraryEventView) {
    events.value = [event, ...(events.value ?? [])].toSorted(
      (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
    );
  }

  /** Logs that a game was played, now or at the given time; returns whether it was saved. */
  async function log(gameId: string, note: string | null, occurredAt?: string) {
    if (saving.value) {
      return false;
    }
    saving.value = true;
    try {
      const event = await transport.log(gameId, note, occurredAt);
      insert(event);
      notify?.success(`„${event.game.title}“: Steht im Tagebuch.`, `library:${gameId}`);
      return true;
    } catch {
      notify?.error(
        "Der Eintrag konnte nicht gespeichert werden. Bitte versuche es erneut.",
        `library:${gameId}`,
      );
      return false;
    } finally {
      saving.value = false;
    }
  }

  /** Removes an event right away and restores it if the write fails. */
  async function remove(event: LibraryEventView) {
    const source = filters.value;
    events.value = events.value?.filter(({ id }) => id !== event.id) ?? null;
    try {
      await transport.remove(event.id);
      notify?.success("Eintrag gelöscht.", `event:${event.id}`);
    } catch {
      // Put back only this event: other events or the whole period may have changed meanwhile.
      if (filters.value === source && !events.value?.some(({ id }) => id === event.id)) {
        insert(event);
      }
      notify?.error(
        "Der Eintrag konnte nicht gelöscht werden. Bitte versuche es erneut.",
        `event:${event.id}`,
      );
    }
  }

  return { events, failed, saving, refresh, log, remove };
}
