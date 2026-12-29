import { computed, onScopeDispose, ref, watch, type Ref } from "vue";
import {
  statusLabels,
  statusOf,
  withStatus,
  type GameStatus,
  type LibraryEntryView,
  type LibraryFilters,
  type LibraryPageView,
} from "#shared/library";
import type { Notifier } from "../utils/notifier";

export interface LibraryTransport {
  list: (filters: LibraryFilters, signal: AbortSignal) => Promise<LibraryPageView>;
  status: (id: string, status: GameStatus) => Promise<unknown>;
  favorite: (id: string, favorite: boolean) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}
/** A change to one entry; omitting it removes the entry. */
export type LibraryChange = { status: GameStatus } | { favorite: boolean };

function confirmation(entry: LibraryEntryView, change?: LibraryChange) {
  const title = `„${entry.game.title}“`;
  if (!change) {
    return `${title} wurde entfernt.`;
  }
  if ("status" in change) {
    return `${title}: ${statusLabels[change.status]} gespeichert.`;
  }
  return change.favorite ? `${title} als Favorit gespeichert.` : `${title} aus Favoriten entfernt.`;
}
function changed(entry: LibraryEntryView, change: LibraryChange) {
  return "status" in change ? withStatus(entry, change.status) : { ...entry, ...change };
}
/** Whether only the searched title differs, so the listed entries stay a useful preview. */
function searchedOn(next: LibraryFilters, previous: LibraryFilters) {
  const others = ({ status, platformId, favorite, release, sort }: LibraryFilters) =>
    JSON.stringify([status, platformId, favorite, release, sort]);
  return next.query !== previous.query && others(next) === others(previous);
}
/**
 * Loads a library page for the current filters and applies optimistic status, favorite and removal
 * changes. Failed mutations restore the previous page.
 *
 * Outcomes go to `notify` once the write settles, even after a filter change or leaving the page:
 * a confirmed write is reported as success although a following refresh may fail, and optimistic
 * changes alone report nothing.
 *
 * @param filters - Current {@link LibraryFilters}; changes reload the page. The
 *   previous entries stay until the new ones arrive; `listed` holds the filters they answer.
 *   If loading fails, they stay only when just the searched title changed.
 * @param transport - {@link LibraryTransport} for listing and mutating entries.
 * @param enabled - Pauses loading while `false`.
 * @param notify - {@link Notifier} for confirmed and failed writes, keyed per game.
 * @returns Reactive {@link LibraryPageView} state plus `refresh` and `mutate`.
 */
export function useLibrary(
  filters: Ref<LibraryFilters>,
  transport: LibraryTransport,
  enabled: Ref<boolean> = ref(true),
  notify?: Notifier,
) {
  const page = ref<LibraryPageView | null>(null);
  /** The filters that `page` answers. */
  const listed = ref(filters.value);
  /** Whether `page` still answers earlier filters, so its cursor does not fit the current ones. */
  const outdated = ref(false);
  const fetching = ref(true);
  const loading = computed(() => fetching.value && !page.value);
  const refreshing = computed(() => fetching.value && !!page.value);
  const failed = ref(false);
  const pending = ref<string | null>(null);
  let controller: AbortController | undefined;
  let generation = 0;
  let disposed = false;
  async function refresh() {
    controller?.abort();
    const current = ++generation;
    controller = new AbortController();
    fetching.value = true;
    failed.value = false;
    try {
      const result = await transport.list(filters.value, controller.signal);
      if (current === generation && !disposed) {
        page.value = result;
        listed.value = filters.value;
        outdated.value = false;
      }
    } catch {
      if (current === generation && !disposed) {
        failed.value = true;
        if (outdated.value && !searchedOn(filters.value, listed.value)) {
          page.value = null;
          outdated.value = false;
        }
      }
    } finally {
      if (current === generation && !disposed) {
        fetching.value = false;
      }
    }
  }
  watch(
    [filters, enabled],
    () => {
      outdated.value = !!page.value;
      if (enabled.value) {
        void refresh();
      } else {
        generation++;
        controller?.abort();
        fetching.value = true;
      }
    },
    { immediate: true, deep: true, flush: "sync" },
  );
  onScopeDispose(() => {
    disposed = true;
    generation++;
    controller?.abort();
  });
  async function mutate(id: string, change?: LibraryChange) {
    if (pending.value || fetching.value || !page.value) {
      return;
    }
    const before = page.value;
    const entry = before.items.find((item) => item.gameId === id);
    const unchanged =
      change &&
      ("status" in change
        ? entry && statusOf(entry) === change.status
        : entry?.favorite === change.favorite);
    if (!entry || unchanged) {
      return;
    }
    const current = generation;
    const key = `library:${id}`;
    pending.value = id;
    page.value = {
      ...before,
      items: change
        ? before.items.map((item) => (item.gameId === id ? changed(item, change) : item))
        : before.items.filter((item) => item.gameId !== id),
    };
    try {
      if (!change) {
        await transport.remove(id);
      } else if ("status" in change) {
        await transport.status(id, change.status);
      } else {
        await transport.favorite(id, change.favorite);
      }
      notify?.success(confirmation(entry, change), key);
      if (!disposed) {
        await refresh();
      }
      return true;
    } catch {
      if (current === generation && !disposed) {
        page.value = before;
      }
      notify?.error(
        `„${entry.game.title}“: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.`,
        key,
      );
      return false;
    } finally {
      pending.value = null;
    }
  }
  return { page, listed, outdated, loading, refreshing, failed, pending, refresh, mutate };
}
