import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ref } from "vue";
import { useGameList, type GameListTransport } from "../app/composables/useGameList";
import { moved, type GameListItem, type GameListView } from "../shared/lists";

const item = (id: string): GameListItem => ({
  game: { id, title: id, kind: "game", coverUrl: null, isActive: true, release: null },
  note: null,
  libraryEntry: null,
});
let stored: GameListView;
let transport: GameListTransport;
const list = ref<GameListView>();
const ids = (value = list.value) => value?.items.map(({ game }) => game.id).join("");
const at = (id: string) => stored.items.findIndex(({ game }) => game.id === id);

/** An API that counts positions from its own order and answers later. */
beforeEach(() => {
  stored = {
    id: "list",
    name: "Top 4",
    description: null,
    ranked: true,
    shareId: null,
    updatedAt: "2026-01-01T00:00:00Z",
    items: ["a", "b", "c", "d"].map(item),
  };
  list.value = structuredClone(stored);
  const later = () => new Promise((resolve) => setTimeout(resolve, 1));
  transport = {
    refresh: vi.fn(async () => {
      const read = structuredClone(stored);
      await later();
      list.value = read;
    }),
    update: vi.fn(async ({ name }) => {
      stored = { ...stored, name: name ?? stored.name };
      const answer = structuredClone(stored);
      await later();
      return answer;
    }),
    addGame: vi.fn(async (id) => {
      await later();
      stored.items.push(item(id));
    }),
    updateGame: vi.fn(async (id, { position }) => {
      await later();
      stored.items = moved(stored.items, at(id), position! - 1);
    }),
    removeGame: vi.fn(async (id) => {
      await later();
      stored.items.splice(at(id), 1);
    }),
  };
});

describe("changes of a list", () => {
  it("keep the shown order when a game moves while another one is removed", async () => {
    const { remove, move } = useGameList(list, transport);
    const removed = remove(list.value!.items[0]!);
    expect(ids()).toBe("bcd");
    const result = move(2, 0);
    expect(ids()).toBe("dbc");
    expect(await Promise.all([removed, result])).toEqual([true, true]);
    expect(ids(stored)).toBe("dbc");
    expect(transport.refresh).not.toHaveBeenCalled();
  });

  it("never bring an older order back", async () => {
    const { add, update, move, refresh } = useGameList(list, transport);
    const done = [add("e"), update({ name: "Top 5" }), refresh()];
    done.push(move(3, 0));
    expect(ids()).toBe("dabc");
    await Promise.all(done);
    expect(ids(stored)).toBe("dabce");
    expect(ids()).toBe("dabce");
    expect(list.value?.name).toBe("Top 5");
    expect(transport.refresh).toHaveBeenCalledOnce();
  });

  it("load the list again when a game moves while it loads", async () => {
    const { refresh, move } = useGameList(list, transport);
    const loaded = refresh();
    await vi.waitFor(() => expect(transport.refresh).toHaveBeenCalledOnce(), { interval: 0 });
    const result = move(0, 3);
    await Promise.all([loaded, result]);
    expect(ids()).toBe("bcda");
    expect(ids(stored)).toBe("bcda");
  });

  it("show what is stored after a failed write", async () => {
    vi.mocked(transport.removeGame).mockRejectedValue(new Error("offline"));
    const { remove } = useGameList(list, transport);
    expect(await remove(list.value!.items[1]!)).toBe(false);
    expect(ids()).toBe("abcd");
  });
});
