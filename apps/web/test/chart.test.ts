import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { effectScope, ref } from "vue";
import { chartRetry, useChart, type LoadedChart } from "../app/composables/useChart";
import type { GameChartPage } from "../shared/catalog";

const scopes: ReturnType<typeof effectScope>[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop());
  vi.useRealTimers();
});
function page(ids: string[], nextCursor: string | null, refreshPending = false): GameChartPage {
  const items = ids.map((id) => ({
    game: {
      id,
      title: id,
      kind: "game" as const,
      parent: null,
      coverUrl: null,
      platforms: [],
      isActive: true,
      release: null,
      updatedAt: "2026-01-01T00:00:00Z",
    },
    releasedAt: null,
    libraryEntry: null,
  }));
  return { items, nextCursor, refreshPending };
}
function setup(loaded = ref<LoadedChart | null>(null)) {
  const fetchPage = vi.fn<Parameters<typeof useChart>[1]>();
  const scope = effectScope();
  scopes.push(scope);
  const chart = scope.run(() => useChart(loaded, fetchPage))!;
  return { chart, fetchPage, loaded, scope, ids: () => chart.items.value.map((i) => i.game.id) };
}

it("appends pages without repeats until the chart is complete", async () => {
  const { chart, fetchPage, ids } = setup();
  fetchPage
    .mockResolvedValueOnce(page(["a", "b"], "2"))
    .mockResolvedValueOnce(page(["b", "c"], null));
  await Promise.all([chart.loadMore(), chart.loadMore()]);
  expect(fetchPage).toHaveBeenCalledTimes(1);
  await chart.loadMore();
  expect(fetchPage.mock.calls.map(([cursor]) => cursor)).toEqual([null, "2"]);
  expect(ids()).toEqual(["a", "b", "c"]);
  expect(chart.complete.value).toBe(true);
  await chart.loadMore();
  expect(fetchPage).toHaveBeenCalledTimes(2);
});

it("keeps the loaded games after a failure and goes on from there", async () => {
  const { chart, fetchPage, ids } = setup();
  fetchPage
    .mockResolvedValueOnce(page(["a"], "1"))
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValueOnce(page(["b"], null));
  await chart.loadMore();
  await chart.loadMore();
  expect(chart.failed.value).toBe(true);
  expect(ids()).toEqual(["a"]);
  await chart.loadMore();
  expect(chart.failed.value).toBe(false);
  expect(ids()).toEqual(["a", "b"]);
});

it("continues with games loaded before, but not with old ones", async () => {
  const first = setup();
  first.fetchPage.mockResolvedValueOnce(page(["a"], "1"));
  await first.chart.loadMore();
  expect(setup(first.loaded).ids()).toEqual(["a"]);
  vi.advanceTimersByTime(61 * 60 * 1000);
  expect(setup(first.loaded).ids()).toEqual([]);
});

it("asks again while the very first load is still running", async () => {
  const { chart, fetchPage, ids } = setup();
  fetchPage.mockResolvedValueOnce(page([], null, true)).mockResolvedValueOnce(page(["a"], null));
  const loading = chart.loadMore();
  await vi.advanceTimersByTimeAsync(4000);
  await loading;
  expect(ids()).toEqual(["a"]);
});

it("fails when the first load does not finish, so the visitor can try again", async () => {
  const { chart, fetchPage, loaded } = setup();
  fetchPage.mockResolvedValue(page([], null, true));
  const loading = chart.loadMore();
  await vi.advanceTimersByTimeAsync(chartRetry.attempts * chartRetry.delayMs);
  await loading;
  expect(chart.failed.value).toBe(true);
  expect(loaded.value).toBeNull();
});

it("does not keep an empty chart for the next visit", async () => {
  const first = setup();
  first.fetchPage.mockResolvedValueOnce(page([], null));
  await first.chart.loadMore();
  expect(first.chart.complete.value).toBe(true);
  expect(setup(first.loaded).chart.complete.value).toBe(false);
});

it("stops asking again after leaving the page", async () => {
  const { chart, fetchPage, scope } = setup();
  fetchPage.mockResolvedValue(page([], null, true));
  const loading = chart.loadMore();
  await vi.advanceTimersByTimeAsync(0);
  scope.stop();
  await loading;
  expect(vi.getTimerCount()).toBe(0);
  expect(chart.failed.value).toBe(false);
});

it("drops an answer that arrives after leaving the page", async () => {
  const { chart, fetchPage, loaded, scope } = setup();
  fetchPage.mockImplementationOnce(async () => {
    scope.stop();
    return page(["a"], null);
  });
  await chart.loadMore();
  expect(loaded.value).toBeNull();
  expect(chart.failed.value).toBe(false);
});
