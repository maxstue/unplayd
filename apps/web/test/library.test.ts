import { afterEach, expect, it, vi } from "vite-plus/test";
import { effectScope, ref } from "vue";
import { randomUUID } from "node:crypto";
import { useLibrary, type LibraryTransport } from "../app/composables/useLibrary";
import type { Notifier } from "../app/utils/notifier";
import {
  libraryFilters,
  libraryReturnPath,
  statusOf,
  timeSort,
  withStatus,
  type LibraryFilters,
  type LibraryPageView,
} from "../shared/library";

const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()));
function fixture(): LibraryPageView {
  const gameId = randomUUID();
  return {
    items: [
      {
        id: randomUUID(),
        gameId,
        game: {
          id: gameId,
          title: "Hades",
          kind: "game",
          coverUrl: null,
          isActive: true,
          release: null,
        },
        platform: null,
        status: "backlog",
        favorite: false,
        rating: null,
        note: null,
        ownership: "owned",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        statusChangedAt: null,
      },
    ],
    nextCursor: "next",
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function setup() {
  const initial = fixture();
  const transport = {
    list: vi.fn<LibraryTransport["list"]>().mockResolvedValue(initial),
    status: vi.fn<LibraryTransport["status"]>().mockResolvedValue({}),
    favorite: vi.fn<LibraryTransport["favorite"]>().mockResolvedValue({}),
    remove: vi.fn<LibraryTransport["remove"]>().mockResolvedValue(undefined),
  };
  const filters = ref<LibraryFilters>({});
  const notify = { success: vi.fn<Notifier["success"]>(), error: vi.fn<Notifier["error"]>() };
  const scope = effectScope();
  scopes.push(scope);
  const flow = scope.run(() => useLibrary(filters, transport, ref(true), notify))!;
  await Promise.resolve();
  return { initial, transport, filters, flow, scope, notify, id: initial.items[0]!.gameId };
}

it("rolls back optimistic status and removal failures and allows retry", async () => {
  const { flow, transport, notify, id } = await setup();
  const status = deferred<unknown>();
  transport.status.mockReturnValueOnce(status.promise);
  const save = flow.mutate(id, { status: "playing" });
  expect(flow.page.value?.items[0]?.status).toBe("playing");
  await flow.mutate(id, { status: "completed" });
  expect(transport.status).toHaveBeenCalledTimes(1);
  status.reject(new Error("offline"));
  await save;
  expect(flow.page.value?.items[0]?.status).toBe("backlog");
  expect(notify.error).toHaveBeenCalledOnce();
  expect(notify.error.mock.calls[0]![1]).toBe(`library:${id}`);
  expect(notify.success).not.toHaveBeenCalled();
  const removal = deferred<unknown>();
  transport.remove.mockReturnValueOnce(removal.promise);
  const remove = flow.mutate(id);
  expect(flow.page.value?.items).toEqual([]);
  removal.reject(new Error("offline"));
  await remove;
  expect(flow.page.value?.items[0]?.gameId).toBe(id);
  expect(await flow.mutate(id)).toBe(true);
  expect(notify.success).toHaveBeenLastCalledWith("„Hades“ wurde entfernt.", `library:${id}`);
});

it("toggles favorites optimistically, rolls back failures and ignores unchanged favorites", async () => {
  const { flow, transport, notify, id } = await setup();
  const write = deferred<unknown>();
  transport.favorite.mockReturnValueOnce(write.promise);
  const save = flow.mutate(id, { favorite: true });
  expect(flow.page.value?.items[0]).toMatchObject({ favorite: true, status: "backlog" });
  write.reject(new Error("offline"));
  expect(await save).toBe(false);
  expect(flow.page.value?.items[0]?.favorite).toBe(false);
  expect(notify.error).toHaveBeenCalledOnce();
  expect(await flow.mutate(id, { favorite: false })).toBeUndefined();
  expect(transport.favorite).toHaveBeenCalledOnce();
  expect(await flow.mutate(id, { favorite: true })).toBe(true);
  expect(transport.favorite).toHaveBeenLastCalledWith(id, true);
  expect(notify.success).toHaveBeenCalledExactlyOnceWith(
    "„Hades“ als Favorit gespeichert.",
    `library:${id}`,
  );
});

it("keeps a confirmed mutation when the subsequent page refresh fails", async () => {
  const { flow, transport, notify, id } = await setup();
  transport.list.mockRejectedValueOnce(new Error("offline"));
  expect(await flow.mutate(id, { status: "playing" })).toBe(true);
  expect(flow.page.value?.items[0]?.status).toBe("playing");
  expect(notify.success).toHaveBeenCalledExactlyOnceWith(
    "„Hades“: Läuft gespeichert.",
    `library:${id}`,
  );
  expect(notify.error).not.toHaveBeenCalled();
  expect(flow.failed.value).toBe(true);
});

it("keeps the remaining cards available throughout a delayed refresh after deletion", async () => {
  const { flow, transport, id, initial } = await setup();
  const survivor = fixture().items[0]!;
  flow.page.value = { ...initial, items: [...initial.items, survivor] };
  const updatedPage = deferred<LibraryPageView>();
  transport.list.mockReturnValueOnce(updatedPage.promise);
  const remove = flow.mutate(id);
  await Promise.resolve();
  expect(flow.page.value?.items).toEqual([survivor]);
  expect(flow.loading.value).toBe(false);
  expect(flow.refreshing.value).toBe(true);
  expect(flow.pending.value).toBe(id);
  updatedPage.resolve({ ...initial, items: [survivor] });
  await remove;
  expect(flow.refreshing.value).toBe(false);
  expect(flow.pending.value).toBeNull();
  expect(flow.page.value?.items).toEqual([survivor]);
});

it("keeps the list mounted while reconciling an optimistic status update", async () => {
  const { flow, transport, id, initial } = await setup();
  const response = deferred<LibraryPageView>();
  transport.list.mockReturnValueOnce(response.promise);
  const save = flow.mutate(id, { status: "playing" });
  await Promise.resolve();
  expect(flow.loading.value).toBe(false);
  expect(flow.refreshing.value).toBe(true);
  expect(flow.pending.value).toBe(id);
  expect(flow.page.value?.items[0]?.status).toBe("playing");
  response.resolve({ ...initial, items: [{ ...initial.items[0]!, status: "playing" }] });
  await save;
  expect(flow.pending.value).toBeNull();
  expect(flow.refreshing.value).toBe(false);
});

it("reports each confirmed write only after it settles, keyed per game", async () => {
  const { flow, transport, notify, id } = await setup();
  await flow.mutate(id, { status: "playing" });
  const update = deferred<unknown>();
  transport.status.mockReturnValueOnce(update.promise);
  const save = flow.mutate(id, { status: "completed" });
  expect(notify.success).toHaveBeenCalledOnce();
  update.resolve(undefined);
  await save;
  expect(notify.success).toHaveBeenCalledTimes(2);
  expect(notify.success.mock.lastCall).toEqual([
    "„Hades“: Abgeschlossen gespeichert.",
    `library:${id}`,
  ]);
});

it("passes status, platform and opaque cursor and discards late results after a filter change", async () => {
  const { flow, transport, filters, initial } = await setup();
  const old = deferred<LibraryPageView>();
  transport.list.mockReturnValueOnce(old.promise);
  filters.value = { status: "playing", platformId: randomUUID(), cursor: "opaque+/=" };
  const signal = transport.list.mock.calls[1]![1];
  expect(transport.list.mock.calls[1]![0]).toEqual(filters.value);
  const latest = fixture();
  transport.list.mockResolvedValueOnce(latest);
  filters.value = { status: "completed" };
  expect(signal.aborted).toBe(true);
  await Promise.resolve();
  old.resolve(initial);
  await Promise.resolve();
  expect(flow.page.value).toEqual(latest);
});

it("keeps the listed entries while the searched title changes, also when that fails", async () => {
  const { flow, transport, filters, initial } = await setup();
  const found = deferred<LibraryPageView>();
  transport.list.mockReturnValueOnce(found.promise);
  filters.value = { query: "had" };
  expect(transport.list.mock.lastCall![0]).toEqual({ query: "had" });
  expect(flow.page.value).toEqual(initial);
  expect(flow.refreshing.value).toBe(true);
  // The kept page's cursor belongs to the previous search, also when the new one fails.
  expect(flow.outdated.value).toBe(true);
  const latest = fixture();
  found.resolve(latest);
  await vi.waitFor(() => expect(flow.refreshing.value).toBe(false));
  expect(flow.page.value).toEqual(latest);
  expect(flow.outdated.value).toBe(false);
  transport.list.mockRejectedValueOnce(new Error("offline"));
  filters.value = { query: "hade" };
  await vi.waitFor(() => expect(flow.failed.value).toBe(true));
  expect(flow.outdated.value).toBe(true);
  expect(flow.page.value).toEqual(latest);
});

it("keeps the listed entries with their filters until another tab has loaded", async () => {
  const { flow, transport, filters, initial } = await setup();
  const played = deferred<LibraryPageView>();
  transport.list.mockReturnValueOnce(played.promise);
  filters.value = { status: "played" };
  expect(flow.page.value).toEqual(initial);
  expect(flow.listed.value).toEqual({});
  expect(flow.outdated.value).toBe(true);
  const latest = fixture();
  played.resolve(latest);
  await vi.waitFor(() => expect(flow.outdated.value).toBe(false));
  expect(flow.page.value).toEqual(latest);
  expect(flow.listed.value).toEqual({ status: "played" });
  // The games of one tab must not stand below another that failed to load.
  transport.list.mockRejectedValueOnce(new Error("offline"));
  filters.value = { status: "playing" };
  await vi.waitFor(() => expect(flow.failed.value).toBe(true));
  expect(flow.page.value).toBeNull();
  expect(flow.outdated.value).toBe(false);
});

it("does not restore an obsolete page when a pending mutation fails after navigation", async () => {
  const { flow, transport, filters, notify, id } = await setup();
  const pending = deferred<unknown>();
  transport.status.mockReturnValueOnce(pending.promise);
  const save = flow.mutate(id, { status: "playing" });
  const latest = fixture();
  transport.list.mockResolvedValueOnce(latest);
  filters.value = { status: "completed" };
  await Promise.resolve();
  pending.reject(new Error("offline"));
  await save;
  expect(flow.page.value).toEqual(latest);
  // The write still failed, so it is reported even though its page is gone.
  expect(notify.error).toHaveBeenCalledOnce();
});

it.each(["status", "removal"] as const)(
  "reconciles a successful %s with the current filters after an earlier filter fetch completes",
  async (operation) => {
    const { flow, transport, filters, notify, initial, id } = await setup();
    const write = deferred<unknown>();
    if (operation === "status") {
      transport.status.mockReturnValueOnce(write.promise);
    } else {
      transport.remove.mockReturnValueOnce(write.promise);
    }
    const save = flow.mutate(id, operation === "status" ? { status: "playing" } : undefined);
    const beforeCommit: LibraryPageView = {
      ...initial,
      items: operation === "status" ? [] : initial.items,
    };
    transport.list.mockResolvedValueOnce(beforeCommit);
    filters.value = operation === "status" ? { status: "playing" } : { platformId: randomUUID() };
    await Promise.resolve();
    expect(flow.page.value).toEqual(beforeCommit);
    const afterCommit: LibraryPageView = {
      ...initial,
      items: operation === "status" ? [{ ...initial.items[0]!, status: "playing" }] : [],
    };
    transport.list.mockResolvedValueOnce(afterCommit);
    write.resolve(undefined);
    expect(await save).toBe(true);
    expect(transport.list).toHaveBeenCalledTimes(3);
    expect(transport.list.mock.calls.at(-1)![0]).toEqual(filters.value);
    expect(flow.page.value).toEqual(afterCommit);
    // A confirmed write is reported after a filter change too.
    expect(notify.success).toHaveBeenCalledOnce();
    expect(notify.error).not.toHaveBeenCalled();
    expect(flow.pending.value).toBeNull();
  },
);

it("does not refresh but still confirms a pending write that succeeds after unmount", async () => {
  const { flow, transport, scope, notify, id } = await setup();
  const write = deferred<unknown>();
  transport.status.mockReturnValueOnce(write.promise);
  const save = flow.mutate(id, { status: "playing" });
  scope.stop();
  write.resolve(undefined);
  expect(await save).toBe(true);
  expect(transport.list).toHaveBeenCalledTimes(1);
  expect(notify.success).toHaveBeenCalledOnce();
});

it("distinguishes load errors and empty results, and aborts on unmount", async () => {
  const { flow, transport, scope } = await setup();
  transport.list.mockRejectedValueOnce(new Error("offline"));
  await flow.refresh();
  expect(flow.failed.value).toBe(true);
  transport.list.mockResolvedValueOnce({ items: [], nextCursor: null });
  await flow.refresh();
  expect(flow.failed.value).toBe(false);
  expect(flow.page.value?.items).toEqual([]);
  transport.list.mockReturnValueOnce(new Promise(() => {}));
  void flow.refresh();
  scope.stop();
  expect(transport.list.mock.calls.at(-1)![1].aborted).toBe(true);
});

it("moves a game between the wishlist and the statuses", async () => {
  const { flow, transport, id } = await setup();
  transport.status.mockReturnValue(new Promise(() => {}));
  void flow.mutate(id, { status: "wishlist" });
  const wished = flow.page.value!.items[0]!;
  expect(wished).toMatchObject({ ownership: "wishlist", status: "backlog" });
  expect(statusOf(wished)).toBe("wishlist");
  expect(withStatus(wished, "backlog")).toMatchObject({ ownership: "owned", status: "backlog" });
  expect(withStatus({ ...wished, ownership: "subscription" }, "playing").ownership).toBe(
    "subscription",
  );
});

it("validates URL filters and permits only local library return destinations", () => {
  const platformId = randomUUID();
  expect(
    libraryFilters({ status: "playing", platformId, favorite: "true", cursor: "opaque+/=" }),
  ).toEqual({
    status: "playing",
    platformId,
    favorite: "true",
    cursor: "opaque+/=",
  });
  expect(
    libraryFilters({
      status: "toString",
      platformId: "invalid",
      favorite: "1",
      cursor: ["a", "b"],
    }),
  ).toEqual({});
  const path = `/library?status=playing&platformId=${platformId}&cursor=opaque%2B%2F%3D`;
  expect(libraryReturnPath(path)).toBe(path);
  expect(libraryFilters({ sort: "title" })).toEqual({ sort: "title" });
  expect(libraryFilters({ sort: "newest", release: "upcoming" })).toEqual({});
  const wishlist = { status: "wishlist", sort: "newest", release: "upcoming" };
  expect(libraryFilters(wishlist)).toEqual(wishlist);
  expect(libraryFilters({ ...wishlist, sort: "rating", release: "soon" })).toEqual({
    status: "wishlist",
  });
  expect(libraryFilters({ query: " wild hunt " })).toEqual({ query: "wild hunt" });
  expect(libraryFilters({ query: "🎮".repeat(200) })).toEqual({ query: "🎮".repeat(200) });
  for (const query of ["", "  ", "a".repeat(201), ["a"]]) {
    expect(libraryFilters({ query })).toEqual({});
  }
  expect(libraryReturnPath("/diary?year=2025")).toBe("/diary?year=2025");
  expect(libraryReturnPath("/diary/stats?year=2025")).toBe("/diary/stats?year=2025");
  expect(libraryReturnPath("/diary#month-11")).toBe("/diary#month-11");
  expect(libraryReturnPath("/diary/../sign-in")).toBeNull();
  expect(libraryReturnPath("/charts/recent#game-1")).toBe("/charts/recent#game-1");
  expect(libraryReturnPath("/charts/best")).toBeNull();
  expect(libraryReturnPath("/dashboard")).toBe("/dashboard");
  for (const list of ["/lists", `/lists/${platformId}`, `/shared/${platformId}`]) {
    expect(libraryReturnPath(list)).toBe(list);
  }
  expect(libraryReturnPath("/shared/../sign-in")).toBeNull();
  expect(libraryReturnPath("/next-game?platformId=x")).toBe("/next-game?platformId=x");
  for (const value of [
    "//foreign.example",
    "https://foreign.example",
    "/library/../sign-in",
    [path],
    undefined,
  ]) {
    expect(libraryReturnPath(value)).toBeNull();
  }
});

it("waits for hydration before requesting the interactive list", async () => {
  const scope = effectScope();
  scopes.push(scope);
  const enabled = ref(false);
  const list = vi.fn<LibraryTransport["list"]>().mockResolvedValue(fixture());
  const flow = scope.run(() =>
    useLibrary(ref({}), { list, status: vi.fn(), favorite: vi.fn(), remove: vi.fn() }, enabled),
  )!;
  expect(list).not.toHaveBeenCalled();
  expect(flow.loading.value).toBe(true);
  enabled.value = true;
  await Promise.resolve();
  expect(list).toHaveBeenCalledTimes(1);
  expect(flow.page.value?.items).toHaveLength(1);
});

it("orders each status by the time that matters for it", () => {
  expect(timeSort("backlog")).toBe("oldest");
  expect(timeSort("completed")).toBe("status_changed");
  expect(timeSort("playing")).toBe("newest");
  expect(timeSort(undefined)).toBe("newest");
});
