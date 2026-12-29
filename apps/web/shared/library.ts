import { chartIds } from "./catalog";
import type { components } from "./generated/api";

type Schemas = components["schemas"];
export type PlayStatus = Schemas["PlayStatus"];
export type Ownership = Schemas["Ownership"];
/** Where a game stands for its user: still wished for or somewhere in playing, never both. */
export type GameStatus = PlayStatus | "wishlist";
/** In the order a game usually takes. */
export const statusLabels = {
  wishlist: "Wunschliste",
  backlog: "Backlog",
  playing: "Läuft",
  paused: "Pausiert",
  completed: "Abgeschlossen",
  dropped: "Abgebrochen",
} satisfies Record<GameStatus, string>;
/** Statuses of games the user has played, which the library lists together as "played". */
export const playedStatuses = ["paused", "completed", "dropped"] as const;
/** The parts of the library. */
export const libraryTabs = {
  wishlist: statusLabels.wishlist,
  backlog: statusLabels.backlog,
  playing: statusLabels.playing,
  played: "Gespielt",
} as const;
export type LibraryTab = keyof typeof libraryTabs;
/** The part of the library a listed status belongs to. */
export function tabOf(status: GameStatus | "played"): LibraryTab {
  return status in libraryTabs ? (status as LibraryTab) : "played";
}
/** What a rating means in words; the index is the rating. */
export const ratingWords = [
  "",
  "Zeit zurück, bitte",
  "Nein",
  "Eher nicht",
  "Zäh",
  "Ging so",
  "Ganz nett",
  "Gut",
  "Richtig gut",
  "Bleibt hängen",
  "Für immer",
] as const;
/** Maximum note length in Unicode code points, matching the API. */
export const noteMaxLength = 10_000;
export const ownershipLabels = {
  owned: "In Besitz",
  wishlist: statusLabels.wishlist,
  subscription: "Abonnement",
} satisfies Record<Ownership, string>;
/** A library entry with the current catalog state of its game. */
export type LibraryEntryView = Schemas["LibraryEntry"];
/** The API keeps the wishlist as a kind of ownership; the app shows it as one of the statuses. */
export function statusOf(entry: Pick<LibraryEntryView, "ownership" | "status">): GameStatus {
  return entry.ownership === "wishlist" ? "wishlist" : entry.status;
}
/** Returns the entry as the API answers after {@link statusPatch}. */
export function withStatus(entry: LibraryEntryView, status: GameStatus): LibraryEntryView {
  if (status === "wishlist") {
    return { ...entry, ownership: "wishlist", status: "backlog" };
  }
  return {
    ...entry,
    ownership: entry.ownership === "wishlist" ? "owned" : entry.ownership,
    status,
  };
}
export function statusPatch(status: GameStatus): LibraryPatch {
  return status === "wishlist" ? { ownership: "wishlist" } : { status };
}
export type LibraryPageView = Schemas["LibraryPage"];
/** A random backlog draw; `entry` is `null` when no backlog entry matches the filter. */
export type NextGameView = Schemas["NextGame"];
export type LibraryOverview = Schemas["LibraryOverview"];
/** Counts the games with a status or everything played, once the overview is loaded. */
export function countOf(
  overview: LibraryOverview | null | undefined,
  status: GameStatus | "played",
): number | undefined {
  if (!overview) {
    return undefined;
  }
  if (status === "played") {
    return playedStatuses.reduce((sum, played) => sum + overview.statuses[played], 0);
  }
  return status === "wishlist" ? overview.wishlist : overview.statuses[status];
}
export type LibraryStats = Schemas["LibraryStats"];
export type LibraryPlatforms = Schemas["LibraryPlatforms"];
/** Fields a PATCH changes; `null` removes a platform, rating or note. */
export type LibraryPatch = Schemas["LibraryEntryPatch"];
export const releaseStateLabels = {
  upcoming: "Kommt noch",
  released: "Schon erschienen",
  undated: "Noch ohne Termin",
} as const;
type ReleaseState = keyof typeof releaseStateLabels;
export interface LibraryFilters {
  /** Only titles that contain every word. */
  query?: string;
  /** One status, or everything played. */
  status?: GameStatus | "played";
  platformId?: string;
  favorite?: "true";
  /** Only in the wishlist: whether games are still to come, out or without a date. */
  release?: ReleaseState;
  /**
   * Orders by title, or the wishlist by when a game was added. Without it each status has its own
   * order in time, see {@link timeSort}.
   */
  sort?: "title" | "newest";
  cursor?: string;
}
/**
 * Returns the order in time that fits a status: a backlog by waiting time, finished or paused games
 * by when that happened, the wishlist by release, everything else by when it was added.
 *
 * @param status - The listed status, if any.
 */
export function timeSort(status?: LibraryFilters["status"]) {
  if (status === "wishlist") {
    return "release";
  }
  if (status === "backlog") {
    return "oldest";
  }
  return status && status !== "playing" ? "status_changed" : "newest";
}
export const wishlistPath = "/library?status=wishlist";
/** Maximum length of a title search in Unicode code points, matching the API. */
export const queryMaxLength = 200;
function wishlistFilters({ release, sort }: Record<string, unknown>): LibraryFilters {
  return {
    ...(typeof release === "string" && Object.hasOwn(releaseStateLabels, release)
      ? { release: release as ReleaseState }
      : {}),
    ...(sort === "newest" ? { sort } : {}),
  };
}
/**
 * Picks valid library filters from a route query and drops everything else.
 *
 * @param query - Raw route query.
 * @returns The valid {@link LibraryFilters}.
 */
export function libraryFilters(query: Record<string, unknown>): LibraryFilters {
  const title = typeof query.query === "string" ? query.query.trim() : "";
  return {
    ...(title && [...title].length <= queryMaxLength ? { query: title } : {}),
    ...(query.status === "wishlist" ? wishlistFilters(query) : {}),
    ...(typeof query.status === "string" &&
    Object.hasOwn({ ...statusLabels, played: true }, query.status)
      ? { status: query.status as GameStatus | "played" }
      : {}),
    ...(typeof query.platformId === "string" &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.platformId)
      ? { platformId: query.platformId }
      : {}),
    ...(query.favorite === "true" ? { favorite: "true" as const } : {}),
    ...(query.sort === "title" ? { sort: "title" as const } : {}),
    ...(typeof query.cursor === "string" && query.cursor.length > 0 && query.cursor.length <= 512
      ? { cursor: query.cursor }
      : {}),
  };
}
export const uuidPattern = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const returnPath = new RegExp(
  `^/(library|dashboard|charts/(?:${chartIds.join("|")})|diary|diary/stats|next-game|lists|(?:lists|shared)/${uuidPattern})([?#]|$)`,
);
/**
 * Accepts only internal library, dashboard, chart, diary, statistics, next-game or list paths as a
 * return target, preventing open redirects.
 *
 * @param value - Untrusted return path, e.g. from a query parameter.
 * @returns The path, or `null` if it is not allowed.
 */
export function libraryReturnPath(value: unknown) {
  return typeof value === "string" && returnPath.test(value) ? value : null;
}
/**
 * Returns the display name of an entry's platform.
 *
 * @param entry - The {@link LibraryEntryView}.
 * @returns The platform name, or a German placeholder if none is set.
 */
export function platformLabel(entry: Pick<LibraryEntryView, "platform">) {
  return entry.platform?.name ?? "Ohne Plattform";
}
