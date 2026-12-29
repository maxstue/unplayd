import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { effectScope, nextTick, ref } from "vue";
import { useTimeline, type TimelineTransport } from "../app/composables/useTimeline";
import { addDays, ago, capitalize, dayKey, daysBetween, duration } from "../shared/dates";
import {
  countPlayedDays,
  playedDays,
  playedDaysBy,
  groupRuns,
  latestByGame,
  mostPlayed,
  waiting,
  type EventFilters,
  type LibraryEventView,
} from "../shared/timeline";

const day = (value: string) => new Date(`${value}T20:00:00`);
function event(
  id: string,
  at: string,
  kind: LibraryEventView["kind"] = "played",
  gameId = "hades",
): LibraryEventView {
  return {
    id,
    game: {
      id: gameId,
      title: "Hades",
      kind: "game",
      coverUrl: null,
      isActive: true,
      release: null,
    },
    kind,
    note: null,
    rating: null,
    occurredAt: day(at).toISOString(),
  };
}

describe("played days in numbers", () => {
  const events = [
    event("5", "2026-03-02", "paused", "inside"),
    event("4", "2026-03-01", "played", "inside"),
    event("3", "2026-01-02", "completed"),
    event("2", "2026-01-02"),
    event("1", "2026-01-01", "playing"),
  ];
  it("counts each day once per slot and skips tidying up", () => {
    expect(playedDaysBy(events, 3, (date) => date.getMonth())).toEqual([2, 0, 1]);
  });
  it("orders games by their played days", () => {
    const counts = mostPlayed(events, 5).map(({ game, count }) => [game.id, count]);
    expect(counts).toEqual([
      ["hades", 2],
      ["inside", 1],
    ]);
    expect(mostPlayed(events, 1)).toHaveLength(1);
  });
});

describe("time in words", () => {
  it("counts calendar days across midnight and clock changes", () => {
    expect(daysBetween(new Date("2026-01-01T23:59:00"), new Date("2026-01-02T00:01:00"))).toBe(1);
    expect(daysBetween(day("2026-03-28"), day("2026-03-30"))).toBe(2);
    expect(dayKey(addDays(day("2026-03-01"), -1))).toBe("2026-02-28");
  });

  it.each([
    ["2026-05-10", "2026-05-10", "ein Tag", "heute"],
    ["2026-05-09", "2026-05-10", "ein Tag", "einem Tag"],
    ["2026-05-07", "2026-05-10", "drei Tage", "drei Tagen"],
    ["2026-04-19", "2026-05-10", "drei Wochen", "drei Wochen"],
    ["2026-02-10", "2026-05-10", "drei Monate", "drei Monaten"],
    ["2025-05-10", "2026-05-10", "ein Jahr", "einem Jahr"],
    ["2023-04-11", "2026-05-10", "drei Jahre", "drei Jahren"],
    ["2025-04-10", "2026-05-10", "ein Jahr und ein Monat", "einem Jahr und einem Monat"],
    ["2011-05-10", "2026-05-10", "15 Jahre", "15 Jahren"],
  ])("describes %s to %s", (from, to, text, dative) => {
    expect(duration(day(from), day(to))).toBe(text);
    expect(duration(day(from), day(to), true)).toBe(dative);
  });

  it("names recent days and describes older ones", () => {
    const now = day("2026-05-10");
    expect(ago(now, now)).toBe("heute");
    expect(ago(day("2026-05-09"), now)).toBe("gestern");
    expect(ago(day("2026-05-08"), now)).toBe("vorgestern");
    expect(ago(day("2026-05-06"), now)).toBe("vor vier Tagen");
    expect(waiting(now, now)).toBe("Heute hinzugefügt.");
    expect(waiting(day("2025-05-10"), now)).toBe("Wartet seit einem Jahr.");
  });
});

describe("events", () => {
  it("counts days with play once and ignores tidying up", () => {
    const events = [
      event("6", "2026-05-12", "dropped"),
      event("5", "2026-05-11", "paused"),
      event("4", "2026-05-10", "backlog"),
      event("3", "2026-05-09", "completed"),
      event("2", "2026-05-09"),
      event("1", "2026-05-08"),
    ];
    expect(countPlayedDays(events)).toBe(2);
    expect(playedDays(0)).toBe("keinen Tag gespielt");
    expect(capitalize(playedDays(1))).toBe("Einen Tag gespielt");
    expect(playedDays(3)).toBe("drei Tage gespielt");
  });

  it("keeps the latest event per game and groups neighbors in order", () => {
    const events = [
      event("3", "2026-05-09", "played", "celeste"),
      event("2", "2026-04-09"),
      event("1", "2026-04-08"),
    ];
    expect(latestByGame(events)).toMatchObject({ celeste: { id: "3" }, hades: { id: "2" } });
    const months = groupRuns(events, ({ occurredAt }) => new Date(occurredAt).getMonth());
    expect(months.map(({ key, items }) => [key, items.length])).toEqual([
      [4, 1],
      [3, 2],
    ]);
  });
});

const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()));
function setup(filters = ref<EventFilters | null>({ gameId: "hades" })) {
  const first = event("1", "2026-05-08");
  const transport = {
    list: vi.fn<TimelineTransport["list"]>().mockResolvedValue({ items: [first] }),
    log: vi.fn<TimelineTransport["log"]>().mockResolvedValue(event("2", "2026-05-09")),
    remove: vi.fn<TimelineTransport["remove"]>().mockResolvedValue(null),
  };
  const notify = { success: vi.fn(), error: vi.fn() };
  const scope = effectScope();
  scopes.push(scope);
  const flow = scope.run(() => useTimeline(filters, transport, notify))!;
  const ids = () => flow.events.value?.map(({ id }) => id);
  return { first, filters, transport, notify, scope, flow, ids };
}

describe("useTimeline", () => {
  it("waits for filters, reloads on changes and drops outdated answers", async () => {
    const { filters, transport, ids, scope } = setup(ref(null));
    expect(transport.list).not.toHaveBeenCalled();
    let answerOld!: (value: { items: LibraryEventView[] }) => void;
    transport.list.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)));
    filters.value = { from: "2025-01-01T00:00:00Z" };
    await nextTick();
    filters.value = { from: "2026-01-01T00:00:00Z" };
    await vi.waitFor(() => expect(ids()).toEqual(["1"]));
    expect(transport.list.mock.calls[0]![1].aborted).toBe(true);
    answerOld({ items: [] });
    await nextTick();
    expect(ids()).toEqual(["1"]);
    scope.stop();
    expect(transport.list.mock.calls[1]![1].aborted).toBe(true);
  });

  it("reports a failed load and recovers on refresh", async () => {
    const { transport, flow, ids } = setup();
    transport.list.mockRejectedValueOnce(new Error("offline"));
    await flow.refresh();
    expect(flow.failed.value).toBe(true);
    await flow.refresh();
    expect(flow.failed.value).toBe(false);
    expect(ids()).toEqual(["1"]);
  });

  it("puts a logged day first and saves only one at a time", async () => {
    const { transport, flow, ids, notify } = setup();
    await vi.waitFor(() => expect(ids()).toEqual(["1"]));
    const saved = flow.log("hades", "Fast geschafft.");
    expect(await flow.log("hades", null)).toBe(false);
    expect(await saved).toBe(true);
    expect(transport.log).toHaveBeenCalledExactlyOnceWith("hades", "Fast geschafft.", undefined);
    expect(ids()).toEqual(["2", "1"]);
    expect(notify.success).toHaveBeenCalledOnce();

    transport.log.mockRejectedValueOnce(new Error("offline"));
    expect(await flow.log("hades", null)).toBe(false);
    expect(ids()).toEqual(["2", "1"]);
    expect(notify.error).toHaveBeenCalledOnce();
    expect(flow.saving.value).toBe(false);
  });

  it("puts a day logged later in its place", async () => {
    const { transport, flow, ids } = setup();
    await vi.waitFor(() => expect(ids()).toEqual(["1"]));
    transport.log.mockResolvedValueOnce(event("0", "2026-05-01"));
    expect(await flow.log("hades", null, "2026-05-01T12:00:00Z")).toBe(true);
    expect(transport.log).toHaveBeenCalledExactlyOnceWith("hades", null, "2026-05-01T12:00:00Z");
    expect(ids()).toEqual(["1", "0"]);
  });

  it("removes an event right away and restores it when that fails", async () => {
    const { first, transport, flow, ids, notify } = setup();
    await vi.waitFor(() => expect(ids()).toEqual(["1"]));
    transport.remove.mockRejectedValueOnce(new Error("offline"));
    const failed = flow.remove(first);
    expect(ids()).toEqual([]);
    await failed;
    expect(ids()).toEqual(["1"]);
    expect(notify.error).toHaveBeenCalledOnce();
    await flow.remove(first);
    expect(ids()).toEqual([]);
    expect(notify.success).toHaveBeenCalledOnce();
  });

  it("restores only the failed removal and never into another period", async () => {
    const { filters, transport, flow, ids } = setup();
    const events = ["3", "2", "1"].map((id) => event(id, `2026-05-0${id}`));
    transport.list.mockResolvedValue({ items: events });
    await flow.refresh();
    let fail!: (reason: Error) => void;
    const hold = () => new Promise((_, reject) => (fail = reject));
    transport.remove.mockImplementationOnce(hold);
    const first = flow.remove(events[1]!);
    await flow.remove(events[0]!);
    fail(new Error("offline"));
    await first;
    expect(ids()).toEqual(["2", "1"]);

    transport.remove.mockImplementationOnce(hold);
    const second = flow.remove(events[1]!);
    transport.list.mockResolvedValue({ items: [event("9", "2025-05-08")] });
    filters.value = { gameId: "celeste" };
    await vi.waitFor(() => expect(ids()).toEqual(["9"]));
    fail(new Error("offline"));
    await second;
    expect(ids()).toEqual(["9"]);
  });
});
