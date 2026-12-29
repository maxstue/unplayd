import { afterEach, expect, it, vi } from "vite-plus/test";
import { effectScope, nextTick, ref } from "vue";
import { randomUUID } from "node:crypto";
import { useNextGame, type NextGameTransport } from "../app/composables/useNextGame";
import type { LibraryEntryView, NextGameView } from "../shared/library";

const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()));
function entry(title = "Hades"): LibraryEntryView {
  const gameId = randomUUID();
  return {
    id: randomUUID(),
    gameId,
    game: { id: gameId, title: title, kind: "game", coverUrl: null, isActive: true, release: null },
    platform: null,
    status: "backlog",
    favorite: false,
    rating: null,
    note: null,
    ownership: "owned",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    statusChangedAt: null,
  };
}
function drawn(value: LibraryEntryView | null): NextGameView {
  return { entry: value };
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
function setup(platform?: string) {
  const transport = {
    draw: vi.fn<NextGameTransport["draw"]>(),
    start: vi.fn<NextGameTransport["start"]>().mockResolvedValue({}),
    complete: vi.fn<NextGameTransport["complete"]>().mockResolvedValue({}),
  };
  const platformId = ref<string | undefined>(platform);
  const scope = effectScope();
  scopes.push(scope);
  const flow = scope.run(() => useNextGame(platformId, transport))!;
  return { transport, platformId, flow };
}

it("draws without changing state and excludes the previous game on a redraw", async () => {
  const { flow, transport } = setup("20000000-0000-4000-8000-000000000001");
  const first = entry("Hades");
  const second = entry("Celeste");
  transport.draw.mockResolvedValueOnce(drawn(first)).mockResolvedValueOnce(drawn(second));
  expect(transport.draw).not.toHaveBeenCalled();
  await flow.draw();
  expect(transport.draw.mock.calls[0]![0]).toEqual({
    platformId: "20000000-0000-4000-8000-000000000001",
  });
  expect(flow.entry.value).toEqual(first);
  await flow.draw();
  expect(transport.draw.mock.calls[1]![0]).toEqual({
    platformId: "20000000-0000-4000-8000-000000000001",
    excludeGameId: first.gameId,
  });
  expect(flow.entry.value).toEqual(second);
  expect(flow.onlyCandidate.value).toBe(false);
  expect(transport.start).not.toHaveBeenCalled();
});

it("reports a single candidate when the redraw returns the excluded game", async () => {
  const { flow, transport } = setup();
  const only = entry();
  transport.draw.mockResolvedValue(drawn(only));
  await flow.draw();
  expect(flow.onlyCandidate.value).toBe(false);
  await flow.draw();
  expect(transport.draw.mock.calls[1]![0]).toEqual({ excludeGameId: only.gameId });
  expect(flow.onlyCandidate.value).toBe(true);
  expect(flow.entry.value?.gameId).toBe(only.gameId);
});

it("distinguishes an empty backlog from a pending first draw", async () => {
  const { flow, transport } = setup();
  transport.draw.mockResolvedValue(drawn(null));
  expect(flow.entry.value).toBeUndefined();
  await flow.draw();
  expect(flow.entry.value).toBeNull();
});

it("starts only explicitly and does not exclude a started game on the next draw", async () => {
  const { flow, transport } = setup();
  const first = entry();
  transport.draw.mockResolvedValueOnce(drawn(first)).mockResolvedValueOnce(drawn(null));
  await flow.draw();
  await flow.start();
  expect(transport.start).toHaveBeenCalledExactlyOnceWith(first.gameId);
  expect(flow.started.value).toBe(true);
  expect(flow.entry.value?.status).toBe("playing");
  await flow.start();
  expect(transport.start).toHaveBeenCalledOnce();
  await flow.draw();
  expect(transport.draw.mock.calls[1]![0]).toEqual({});
  expect(flow.started.value).toBe(false);
});

it("keeps the drawn game after a failed start and allows a retry", async () => {
  const { flow, transport } = setup();
  transport.draw.mockResolvedValue(drawn(entry()));
  transport.start.mockRejectedValueOnce(new Error("offline"));
  await flow.draw();
  await flow.start();
  expect(flow.startError.value).not.toBe("");
  expect(flow.started.value).toBe(false);
  expect(flow.entry.value?.status).toBe("backlog");
  await flow.start();
  expect(flow.started.value).toBe(true);
  expect(flow.startError.value).toBe("");
});

it("ignores stale draws, keeps the last game on failure and resets on a platform change", async () => {
  const { flow, transport, platformId } = setup();
  const kept = entry("Kept");
  transport.draw.mockResolvedValueOnce(drawn(kept));
  await flow.draw();
  const slow = deferred<NextGameView>();
  transport.draw.mockReturnValueOnce(slow.promise).mockRejectedValueOnce(new Error("503"));
  const stale = flow.draw();
  const signal = transport.draw.mock.calls[1]![1];
  await flow.draw();
  expect(signal.aborted).toBe(true);
  slow.resolve(drawn(entry("Stale")));
  await stale;
  expect(flow.failed.value).toBe(true);
  expect(flow.drawing.value).toBe(false);
  expect(flow.entry.value).toEqual(kept);
  platformId.value = "20000000-0000-4000-8000-000000000001";
  await nextTick();
  expect(flow.entry.value).toBeUndefined();
  expect(flow.failed.value).toBe(false);
});

it("does not redraw while the drawn game is being started", async () => {
  const { flow, transport } = setup();
  transport.draw.mockResolvedValue(drawn(entry()));
  const pending = deferred<unknown>();
  transport.start.mockReturnValueOnce(pending.promise);
  await flow.draw();
  const starting = flow.start();
  await flow.draw();
  expect(transport.draw).toHaveBeenCalledOnce();
  pending.resolve({});
  await starting;
  expect(flow.started.value).toBe(true);
});

it("completes a started game optimistically and only after it was started", async () => {
  const { flow, transport } = setup();
  const first = entry();
  transport.draw.mockResolvedValueOnce(drawn(first)).mockResolvedValueOnce(drawn(null));
  await flow.draw();
  await flow.complete();
  expect(transport.complete).not.toHaveBeenCalled();
  await flow.start();
  const pending = deferred<unknown>();
  transport.complete.mockReturnValueOnce(pending.promise);
  const completing = flow.complete();
  expect(flow.entry.value?.status).toBe("completed");
  expect(flow.completed.value).toBe(true);
  expect(flow.started.value).toBe(false);
  await flow.draw();
  await flow.start();
  expect(transport.draw).toHaveBeenCalledOnce();
  expect(transport.start).toHaveBeenCalledOnce();
  pending.resolve({});
  await completing;
  expect(transport.complete).toHaveBeenCalledExactlyOnceWith(first.gameId);
  expect(flow.completing.value).toBe(false);
  await flow.draw();
  // A completed game left the backlog and needs no exclusion.
  expect(transport.draw.mock.calls[1]![0]).toEqual({});
});

it("restores the started game after a failed completion and allows a retry", async () => {
  const { flow, transport } = setup();
  transport.draw.mockResolvedValue(drawn(entry()));
  transport.complete.mockRejectedValueOnce(new Error("offline"));
  await flow.draw();
  await flow.start();
  await flow.complete();
  expect(flow.entry.value?.status).toBe("playing");
  expect(flow.started.value).toBe(true);
  expect(flow.startError.value).not.toBe("");
  await flow.complete();
  expect(flow.completed.value).toBe(true);
  expect(flow.startError.value).toBe("");
});
