import { diagnosticError } from "#shared/exceptions";
import { computed, onScopeDispose, ref, type Ref } from "vue";
import type { GameChartPage } from "#shared/catalog";
import { wait } from "../utils/wait";

/** The games of a chart loaded so far. */
export interface LoadedChart {
  items: GameChartPage["items"];
  /** Where to go on; `null` once the chart is complete. */
  nextCursor: string | null;
  loadedAt: number;
}

// The charts change once a day; coming back from a game must not start over.
const freshForMs = 60 * 60 * 1000;
/** A refresh of the charts may outlast the request; asking again this often covers its time limit. */
export const chartRetry = { attempts: 5, delayMs: 4000 };

/**
 * Loads a chart page by page.
 *
 * @param loaded - Where the loaded games are kept. State that outlives the page lets a visitor
 *   return to the same place in the list.
 * @param fetchPage - Loads the page after a cursor, `null` for the first one.
 * @returns The games plus `loading`, `failed`, `complete` and `loadMore`, which does nothing while a
 *   page is loading or none is left.
 */
export function useChart(
  loaded: Ref<LoadedChart | null>,
  fetchPage: (cursor: string | null, signal: AbortSignal) => Promise<GameChartPage>,
) {
  // An empty chart may have been an outage, so it is worth asking again.
  if (
    loaded.value &&
    (!loaded.value.items.length || Date.now() - loaded.value.loadedAt > freshForMs)
  ) {
    loaded.value = null;
  }
  const loading = ref(false);
  const failed = ref(false);
  const items = computed(() => loaded.value?.items ?? []);
  const complete = computed(() => !!loaded.value && !loaded.value.nextCursor);
  const controller = new AbortController();
  onScopeDispose(() => controller.abort());

  async function fetchFirstPage() {
    for (let attempt = 0; ; attempt++) {
      const page = await fetchPage(null, controller.signal);
      if (page.items.length || !page.refreshPending) {
        return page;
      }
      if (attempt === chartRetry.attempts) {
        throw diagnosticError`Chart refresh did not finish in time`;
      }
      await wait(chartRetry.delayMs, controller.signal);
    }
  }

  async function loadMore() {
    if (loading.value || complete.value) {
      return;
    }
    loading.value = true;
    failed.value = false;
    const before = loaded.value;
    try {
      const page = before?.nextCursor
        ? await fetchPage(before.nextCursor, controller.signal)
        : await fetchFirstPage();
      if (controller.signal.aborted) {
        return;
      }
      // A refresh between two pages can move a game, which then comes twice.
      const games = [...(before?.items ?? []), ...page.items];
      loaded.value = {
        items: [...new Map(games.map((item) => [item.game.id, item])).values()],
        nextCursor: page.nextCursor,
        loadedAt: before?.loadedAt ?? Date.now(),
      };
    } catch {
      failed.value = !controller.signal.aborted;
    } finally {
      loading.value = false;
    }
  }

  return { items, loading, failed, complete, loadMore };
}
