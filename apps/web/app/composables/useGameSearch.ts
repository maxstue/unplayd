import { onScopeDispose, ref, shallowRef, watch, type Ref } from "vue";
import type { CatalogPage, SearchHit } from "#shared/catalog";
import { retryAfterSeconds } from "#shared/http";

type FetchPage = (
  query: string,
  cursor: string | null,
  signal: AbortSignal,
) => Promise<CatalogPage>;
type FetchPreview = (query: string, signal: AbortSignal) => Promise<CatalogPage>;

// Give the catalog's twenty-second refresh time to finish.
const searchRetryWindowMs = 23_000;

function pendingSearchDelayMs(error: unknown) {
  if (
    error instanceof Error &&
    "response" in error &&
    error.response instanceof Response &&
    error.response.status === 503
  ) {
    const seconds = retryAfterSeconds(error.response.headers);
    if (seconds !== undefined) {
      return seconds * 1000;
    }
  }
}

async function waitForSearchRetry(signal: AbortSignal, delayMs: number) {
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

async function fetchSearchPage(
  fetchPage: FetchPage,
  term: string,
  signal: AbortSignal,
  onPending: (page: CatalogPage) => void,
) {
  const retryUntil = Date.now() + searchRetryWindowMs;
  for (;;) {
    let delayMs = 1000;
    let pendingError: unknown = new Error("Search refresh did not finish in time");
    try {
      const page = await fetchPage(term, null, signal);
      if (!page.refreshPending) {
        return page;
      }
      onPending(page);
    } catch (error) {
      const retryDelay = pendingSearchDelayMs(error);
      if (retryDelay === undefined) {
        throw error;
      }
      delayMs = retryDelay;
      pendingError = error;
    }
    if (Date.now() + delayMs >= retryUntil) {
      throw pendingError;
    }
    await waitForSearchRetry(signal, delayMs);
    if (Date.now() >= retryUntil) {
      throw pendingError;
    }
  }
}

/**
 * Debounced, cancellable catalog search with cursor pagination. Stale responses never replace newer
 * ones, and results are de-duplicated by game ID.
 *
 * @param query - Search term; 2 to 200 characters after trimming trigger a search.
 * @param enabled - Pauses searching while `false`.
 * @param fetchPage - Loads one {@link CatalogPage}; must honor the given {@link AbortSignal}.
 * @param options - Debounce delay, pending refresh retries, and an optional stored-results preview.
 * @returns Reactive results, preview items, and status, plus `retry` and `loadMore`.
 */
export function useGameSearch(
  query: Ref<string>,
  enabled: Ref<boolean>,
  fetchPage: FetchPage,
  {
    debounceMs = 300,
    retryPending = false,
    fetchPreview,
  }: { debounceMs?: number; retryPending?: boolean; fetchPreview?: FetchPreview } = {},
) {
  const items = shallowRef<SearchHit[]>([]);
  const previewItems = shallowRef<SearchHit[]>([]);
  const nextCursor = ref<string | null>(null);
  const status = ref<"idle" | "loading" | "success" | "error">("idle");
  const loadingMore = ref(false);
  const moreError = ref(false);
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;

  function cancel() {
    generation++;
    clearTimeout(timer);
    controller?.abort();
  }

  async function loadPreview(
    fetch: FetchPreview,
    term: string,
    signal: AbortSignal,
    current: number,
  ) {
    try {
      const { items } = await fetch(term, signal);
      if (current === generation && status.value !== "success") {
        previewItems.value = items;
      }
    } catch {
      // The full search owns the error state.
    }
  }

  async function request(append = false) {
    cancel();
    const current = generation;
    const term = query.value.trim();
    if (!enabled.value || term.length < 2 || term.length > 200) {
      return;
    }
    controller = new AbortController();
    const signal = controller.signal;
    const cursor = append ? nextCursor.value : null;
    if (append) {
      loadingMore.value = true;
    } else {
      status.value = "loading";
      if (fetchPreview && !items.value.length && !previewItems.value.length) {
        void loadPreview(fetchPreview, term, signal, current);
      }
    }
    moreError.value = false;
    try {
      const page =
        retryPending && !append
          ? await fetchSearchPage(fetchPage, term, signal, (page) => {
              if (current === generation) {
                items.value = page.items;
                previewItems.value = [];
                nextCursor.value = null;
              }
            })
          : await fetchPage(term, cursor, signal);
      // Some transports resolve after abort; they must never replace newer results.
      if (current !== generation) {
        return;
      }
      const combined = append ? [...items.value, ...page.items] : page.items;
      items.value = [...new Map(combined.map((hit) => [hit.game.id, hit])).values()];
      previewItems.value = [];
      nextCursor.value = page.nextCursor;
      status.value = "success";
    } catch {
      if (current !== generation) {
        return;
      }
      if (append) {
        moreError.value = true;
      } else {
        status.value = "error";
      }
    } finally {
      if (current === generation) {
        loadingMore.value = false;
      }
    }
  }

  watch(
    [query, enabled],
    () => {
      cancel();
      items.value = [];
      previewItems.value = [];
      nextCursor.value = null;
      moreError.value = false;
      loadingMore.value = false;
      const length = query.value.trim().length;
      status.value = enabled.value && length >= 2 && length <= 200 ? "loading" : "idle";
      if (status.value === "loading") {
        if (debounceMs === 0) {
          void request();
        } else {
          timer = setTimeout(() => void request(), debounceMs);
        }
      }
    },
    { immediate: true, flush: "sync" },
  );
  onScopeDispose(cancel);

  return {
    items,
    previewItems,
    nextCursor,
    status,
    loadingMore,
    moreError,
    retry: () => request(),
    loadMore: () => {
      if (!nextCursor.value || loadingMore.value || status.value !== "success") {
        return;
      }
      return request(true);
    },
  };
}
