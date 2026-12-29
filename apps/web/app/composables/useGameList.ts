import type { Ref } from "vue";
import {
  moved,
  type GameListItem,
  type GameListItemPatch,
  type GameListPatch,
  type GameListView,
} from "#shared/lists";

export interface GameListTransport {
  /** Loads the list again into the `list` ref. */
  refresh: () => Promise<unknown>;
  update: (patch: GameListPatch) => Promise<GameListView>;
  addGame: (gameId: string) => Promise<unknown>;
  updateGame: (gameId: string, patch: GameListItemPatch) => Promise<unknown>;
  removeGame: (gameId: string) => Promise<unknown>;
}

/**
 * Changes a list. Moving and removing games shows at once.
 *
 * Writes go out one after the other, because a position counts from the order before. The list is
 * only loaded again once no write is waiting, so an older order never replaces a newer one.
 *
 * @param list - The shown list, or `undefined` until it is loaded.
 * @param transport - {@link GameListTransport} for reading and writing it.
 * @returns The changes, each of which resolves to whether it was saved, and `refresh`.
 */
export function useGameList(list: Ref<GameListView | undefined>, transport: GameListTransport) {
  let queue: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  let outdated = false;

  function enqueue(write: () => Promise<unknown>) {
    waiting += 1;
    const saved = queue.then(async () => {
      let success = true;
      try {
        await write();
      } catch {
        success = false;
        outdated = true;
      }
      waiting -= 1;
      if (outdated && !waiting) {
        await transport.refresh();
        // A change made while loading is missing in what was loaded.
        outdated = waiting > 0;
      }
      return success;
    });
    queue = saved;
    return saved;
  }
  /** A write whose result only the API knows. */
  const enqueueAndLoad = (write?: () => Promise<unknown>) =>
    enqueue(async () => {
      await write?.();
      outdated = true;
    });
  function show(changes: Partial<GameListView>) {
    if (list.value) {
      list.value = { ...list.value, ...changes };
    }
  }

  return {
    refresh: () => enqueueAndLoad(),
    update: (patch: GameListPatch) =>
      enqueue(async () => {
        const { items: _, ...info } = await transport.update(patch);
        show(info);
      }),
    add: (gameId: string) => enqueueAndLoad(() => transport.addGame(gameId)),
    updateItem: (item: GameListItem, patch: GameListItemPatch) =>
      enqueueAndLoad(() => transport.updateGame(item.game.id, patch)),
    move(from: number, to: number) {
      const items = list.value?.items ?? [];
      const gameId = items[from]!.game.id;
      show({ items: moved(items, from, to) });
      return enqueue(() => transport.updateGame(gameId, { position: to + 1 }));
    },
    remove(item: GameListItem) {
      show({ items: list.value?.items.filter(({ game }) => game.id !== item.game.id) ?? [] });
      return enqueue(() => transport.removeGame(item.game.id));
    },
  };
}
