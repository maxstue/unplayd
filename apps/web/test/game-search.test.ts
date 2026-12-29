import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { effectScope, ref } from "vue";
import { useGameSearch } from "../app/composables/useGameSearch";
import type { CatalogPage } from "../shared/catalog";

function page(id: string, nextCursor: string | null = null): CatalogPage {
  return {
    items: [
      {
        game: {
          id,
          title: id,
          kind: "game",
          parent: null,
          coverUrl: null,
          platforms: [],
          isActive: true,
          release: null,
          updatedAt: "2026-01-01T00:00:00Z",
        },
        childCounts: [],
        matchedChildren: [],
        libraryEntry: null,
      },
    ],
    nextCursor,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(
  fetchPage: Parameters<typeof useGameSearch>[2],
  retryPending = true,
  fetchPreview?: NonNullable<Parameters<typeof useGameSearch>[3]>["fetchPreview"],
) {
  const scope = effectScope();
  const query = ref("");
  const enabled = ref(true);
  const search = scope.run(() =>
    useGameSearch(query, enabled, fetchPage, { retryPending, fetchPreview }),
  )!;
  scopes.push(scope);
  return { query, enabled, search, scope };
}
const scopes: ReturnType<typeof effectScope>[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop());
  vi.useRealTimers();
});

describe("catalog search lifecycle", () => {
  it("debounces input and ignores old results even when a transport resolves after abort", async () => {
    const old = deferred<CatalogPage>();
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(page("new"));
    const { query, search } = setup(fetcher);
    query.value = "Hol";
    await vi.advanceTimersByTimeAsync(200);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(299);
    expect(fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const signal = fetcher.mock.calls[0]![2];
    query.value = "Hades";
    expect(signal.aborted).toBe(true);
    expect(search.items.value).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    old.resolve(page("stale"));
    await Promise.resolve();
    expect(search.items.value[0]?.game.id).toBe("new");
    expect(search.status.value).toBe("success");
  });

  it("never sends short, oversized or signed-out searches and cancels on logout", async () => {
    const pending = deferred<CatalogPage>();
    const fetcher = vi.fn<Parameters<typeof useGameSearch>[2]>().mockReturnValue(pending.promise);
    const { query, enabled, search } = setup(fetcher);
    for (const invalid of [" ", "x", "x".repeat(201)]) {
      query.value = invalid;
      await vi.advanceTimersByTimeAsync(300);
    }
    enabled.value = false;
    query.value = "Hollow Knight";
    await vi.advanceTimersByTimeAsync(300);
    expect(fetcher).not.toHaveBeenCalled();
    enabled.value = true;
    await vi.advanceTimersByTimeAsync(300);
    enabled.value = false;
    expect(fetcher.mock.calls[0]![2].aborted).toBe(true);
    pending.resolve(page("private"));
    await Promise.resolve();
    expect(search.items.value).toEqual([]);
    expect(search.status.value).toBe("idle");
  });

  it("preserves the loaded page on pagination failure and retries the same opaque cursor", async () => {
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockResolvedValueOnce(page("first", "opaque"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        items: [...page("first").items, ...page("second").items],
        nextCursor: null,
      });
    const { query, search } = setup(fetcher);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(300);
    await search.loadMore();
    expect(search.moreError.value).toBe(true);
    expect(search.items.value[0]?.game.id).toBe("first");
    expect(search.nextCursor.value).toBe("opaque");
    await search.loadMore();
    expect(fetcher.mock.calls[2]?.slice(0, 2)).toEqual(["Hollow", "opaque"]);
    expect(search.items.value.map((hit) => hit.game.id)).toEqual(["first", "second"]);
    expect(search.moreError.value).toBe(false);
    expect(search.nextCursor.value).toBeNull();
  });

  it("does not append an old page to a changed search", async () => {
    const more = deferred<CatalogPage>();
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockResolvedValueOnce(page("first", "old-cursor"))
      .mockReturnValueOnce(more.promise)
      .mockResolvedValueOnce(page("different"));
    const { query, search } = setup(fetcher);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(300);
    const loading = search.loadMore();
    query.value = "Zelda";
    await vi.advanceTimersByTimeAsync(300);
    more.resolve(page("old-page"));
    await loading;
    expect(search.items.value.map((hit) => hit.game.id)).toEqual(["different"]);
    expect(fetcher.mock.calls[2]?.[1]).toBeNull();
  });

  it("offers retry after failure and distinguishes a successful empty result", async () => {
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({ items: [], nextCursor: null });
    const { query, search } = setup(fetcher);
    query.value = "Unknown";
    await vi.advanceTimersByTimeAsync(300);
    expect(search.status.value).toBe("error");
    await search.retry();
    expect(search.status.value).toBe("success");
    expect(search.items.value).toEqual([]);
  });

  it("keeps loading while a cold search refreshes and then shows results", async () => {
    const pending = Object.assign(new Error("Search still running"), {
      response: new Response(null, { status: 503, headers: { "Retry-After": "2" } }),
    });
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockRejectedValueOnce(pending)
      .mockResolvedValueOnce(page("Hollow Knight"));
    const { query, search } = setup(fetcher);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(300);
    expect(search.status.value).toBe("loading");
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(search.items.value[0]?.game.id).toBe("Hollow Knight");
    expect(search.status.value).toBe("success");
  });

  it("shows stored hits during a cold search and replaces them with the complete page", async () => {
    const full = deferred<CatalogPage>();
    const { query, search } = setup(
      () => full.promise,
      true,
      async () => page("stored"),
    );
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(300);
    expect(search.status.value).toBe("loading");
    expect(search.previewItems.value[0]?.game.id).toBe("stored");
    expect(search.items.value).toEqual([]);
    expect(search.nextCursor.value).toBeNull();

    full.resolve(page("complete", "next-page"));
    await vi.advanceTimersByTimeAsync(0);
    expect(search.status.value).toBe("success");
    expect(search.previewItems.value).toEqual([]);
    expect(search.items.value[0]?.game.id).toBe("complete");
    expect(search.nextCursor.value).toBe("next-page");
  });

  it("ignores previews from a previous query or after the full response", async () => {
    const old = deferred<CatalogPage>();
    const late = deferred<CatalogPage>();
    const fetchPreview = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(late.promise);
    const { query, search } = setup(async () => page("complete"), true, fetchPreview);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(300);
    query.value = "Hades";
    old.resolve(page("stale"));
    await vi.advanceTimersByTimeAsync(300);
    late.resolve(page("late"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchPreview.mock.calls[0]?.[1].aborted).toBe(true);
    expect(search.previewItems.value).toEqual([]);
    expect(search.items.value[0]?.game.id).toBe("complete");
  });

  it("keeps polling provisional HTTP 200 pages while showing stored hits", async () => {
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockResolvedValueOnce({ ...page("stored", "provisional-cursor"), refreshPending: true })
      .mockResolvedValueOnce(page("updated", "final-cursor"));
    const { query, search } = setup(fetcher);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(300);
    expect(search.status.value).toBe("loading");
    expect(search.items.value[0]?.game.id).toBe("stored");
    expect(search.nextCursor.value).toBeNull();
    await search.loadMore();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(search.status.value).toBe("success");
    expect(search.items.value[0]?.game.id).toBe("updated");
    expect(search.nextCursor.value).toBe("final-cursor");
    expect(fetcher.mock.calls.map((call) => call[1])).toEqual([null, null]);
  });

  it("bounds provisional polling and preserves stored hits if the refresh never finishes", async () => {
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockResolvedValue({ ...page("stored"), refreshPending: true });
    const { query, search } = setup(fetcher);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(24_000);
    const calls = fetcher.mock.calls.length;
    expect(search.status.value).toBe("error");
    expect(search.items.value[0]?.game.id).toBe("stored");
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher).toHaveBeenCalledTimes(calls);
  });

  it.each(["503", "provisional 200"])(
    "cancels a pending retry after %s when input changes",
    async (response) => {
      const pending = Object.assign(new Error("Search still running"), {
        response: new Response(null, { status: 503, headers: { "Retry-After": "1" } }),
      });
      const fetcher = vi
        .fn<Parameters<typeof useGameSearch>[2]>()
        .mockImplementationOnce(() =>
          response === "503"
            ? Promise.reject(pending)
            : Promise.resolve({ ...page("stored"), refreshPending: true }),
        )
        .mockResolvedValueOnce(page("Hades"));
      const { query, search } = setup(fetcher);
      query.value = "Hollow";
      await vi.advanceTimersByTimeAsync(300);
      query.value = "Hades";
      await vi.advanceTimersByTimeAsync(1300);
      expect(fetcher.mock.calls.map(([term]) => term)).toEqual(["Hollow", "Hades"]);
      expect(search.items.value[0]?.game.id).toBe("Hades");
    },
  );

  it.each([
    { retryPending: true, retryAfter: "24" },
    { retryPending: false, retryAfter: "1" },
  ])("stops when the wait is too long or retries are disabled (%j)", async (options) => {
    const pending = Object.assign(new Error("Search still running"), {
      response: new Response(null, {
        status: 503,
        headers: { "Retry-After": options.retryAfter },
      }),
    });
    const fetcher = vi.fn<Parameters<typeof useGameSearch>[2]>().mockRejectedValue(pending);
    const { query, search } = setup(fetcher, options.retryPending);
    query.value = "Hollow";
    await vi.advanceTimersByTimeAsync(25_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(search.status.value).toBe("error");
  });

  it("cancels scheduled and in-flight work when leaving the page", async () => {
    const fetcher = vi
      .fn<Parameters<typeof useGameSearch>[2]>()
      .mockReturnValue(new Promise(() => {}));
    const first = setup(fetcher);
    first.query.value = "Hollow";
    first.scope.stop();
    await vi.advanceTimersByTimeAsync(300);
    expect(fetcher).not.toHaveBeenCalled();
    const second = setup(fetcher);
    second.query.value = "Hades";
    await vi.advanceTimersByTimeAsync(300);
    second.scope.stop();
    expect(fetcher.mock.calls[0]![2].aborted).toBe(true);
  });
});

it("loads a committed search immediately while a separate draft only drives delayed suggestions", async () => {
  const scope = effectScope();
  scopes.push(scope);
  const committed = ref("");
  const draft = ref("");
  const enabled = ref(true);
  const fetchResults = vi
    .fn<Parameters<typeof useGameSearch>[2]>()
    .mockResolvedValue(page("result"));
  const fetchSuggestions = vi
    .fn<Parameters<typeof useGameSearch>[2]>()
    .mockResolvedValue(page("suggestion"));
  scope.run(() => {
    useGameSearch(committed, enabled, fetchResults, { debounceMs: 0, retryPending: true });
    useGameSearch(draft, enabled, fetchSuggestions, { debounceMs: 250 });
  });
  draft.value = "Hollow";
  await vi.advanceTimersByTimeAsync(249);
  expect(fetchResults).not.toHaveBeenCalled();
  expect(fetchSuggestions).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchSuggestions).toHaveBeenCalledTimes(1);
  expect(fetchResults).not.toHaveBeenCalled();
  committed.value = draft.value;
  expect(fetchResults).toHaveBeenCalledWith("Hollow", null, expect.any(AbortSignal));
  draft.value = "Hollow Knight";
  await vi.advanceTimersByTimeAsync(250);
  expect(fetchResults).toHaveBeenCalledTimes(1);
  expect(fetchSuggestions).toHaveBeenCalledTimes(2);
});
