import type { components } from "./generated/api";
import { statusLabels, statusOf, uuidPattern, type GameStatus } from "./library";

type Schemas = components["schemas"];
export type GameListView = Schemas["GameList"];
export type GameListSummary = Schemas["GameListSummary"];
export type GameListsView = Schemas["GameLists"];
/** A list as everyone sees it who has its link. */
export type SharedListView = Schemas["SharedGameList"];
/** A listed game; `libraryEntry` belongs to whoever looks at the list, not to its owner. */
export type GameListItem = Schemas["GameListItem"];
export type GameListPatch = Schemas["GameListPatch"];
export type GameListItemPatch = Schemas["GameListItemPatch"];
/** What a new list or a change of its texts sends. */
export type GameListDraft = Required<Pick<GameListView, "name" | "description" | "ranked">>;

/** Limits in Unicode code points or games, matching the API. */
export const listNameMaxLength = 100;
export const listDescriptionMaxLength = 2000;
export const listNoteMaxLength = 500;

/** Where a listed game stands for the reader; `missing` games are not in their library. */
export type ListGroup = GameStatus | "missing";
/** In the order the statistics show them. */
export const listGroupLabels = {
  completed: statusLabels.completed,
  playing: statusLabels.playing,
  paused: statusLabels.paused,
  dropped: statusLabels.dropped,
  backlog: statusLabels.backlog,
  wishlist: statusLabels.wishlist,
  missing: "Fehlt dir noch",
} satisfies Record<ListGroup, string>;

export function listGroupOf({ libraryEntry }: Pick<GameListItem, "libraryEntry">): ListGroup {
  return libraryEntry ? statusOf(libraryEntry) : "missing";
}

/** Sums up what the reader has done with the games of a list. */
export function listStats(items: GameListItem[]) {
  const counts = new Map<ListGroup, number>();
  for (const item of items) {
    const group = listGroupOf(item);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const ratings = items.flatMap(({ libraryEntry }) => libraryEntry?.rating ?? []);
  return {
    total: items.length,
    completed: counts.get("completed") ?? 0,
    /** Only groups with games. */
    groups: (Object.keys(listGroupLabels) as ListGroup[]).flatMap((group) => {
      const count = counts.get(group);
      return count ? [{ group, count }] : [];
    }),
    rated: ratings.length,
    averageRating: ratings.length
      ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
      : null,
  };
}

/** The games of a list the reader has not started yet, which the die draws from. */
export function unplayedItems(items: GameListItem[]) {
  return items.filter((item) => ["backlog", "wishlist", "missing"].includes(listGroupOf(item)));
}

/**
 * Moves an item within a list.
 *
 * @param items - The list, which stays as it is.
 * @param from - Current index.
 * @param to - Index afterwards, limited to the list.
 */
export function moved<T>(items: T[], from: number, to: number) {
  const next = [...items];
  next.splice(Math.max(0, Math.min(to, items.length - 1)), 0, ...next.splice(from, 1));
  return next;
}

export const gameCount = (count: number) => (count === 1 ? "1 Spiel" : `${count} Spiele`);

const sharedPath = /(\/shared(?:-lists)?\/)[^/?#]+/g;
/** Replaces the secret part of a shared list's address, for logs and analytics. */
export const withoutShareId = (path: string) => path.replace(sharedPath, "$1{shareId}");

const sharedListAddress = new RegExp(`^/shared/${uuidPattern}$`);
/** Accepts only the address of a shared list as the page to return to after signing in. */
export function sharedListPath(value: unknown) {
  return typeof value === "string" && sharedListAddress.test(value) ? value : null;
}
