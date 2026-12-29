import { chartIds } from "./catalog";
import type { components } from "./generated/api";

type Schemas = components["schemas"];
export type PlayStatus = Schemas["PlayStatus"];
export type Ownership = Schemas["Ownership"];
export const statusLabels = {
  backlog: "Backlog",
  playing: "Spiele ich gerade",
  paused: "Pausiert",
  completed: "Abgeschlossen",
  dropped: "Abgebrochen",
} satisfies Record<PlayStatus, string>;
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
  wishlist: "Wunschliste",
  subscription: "Abonnement",
} satisfies Record<Ownership, string>;
/** A library entry with the current catalog state of its game. */
export type LibraryEntryView = Schemas["LibraryEntry"];
export type LibraryPageView = Schemas["LibraryPage"];
/** A random backlog draw; `entry` is `null` when no backlog entry matches the filter. */
export type NextGameView = Schemas["NextGame"];
export type LibraryOverview = Schemas["LibraryOverview"];
export type LibraryStats = Schemas["LibraryStats"];
export type LibraryPlatforms = Schemas["LibraryPlatforms"];
/** Fields a PATCH changes; `null` removes a platform, rating or note. */
export type LibraryPatch = Schemas["LibraryEntryPatch"];
export interface LibraryFilters {
  /** Only titles that contain every word. */
  query?: string;
  status?: PlayStatus;
  platformId?: string;
  favorite?: "true";
  ownership?: "wishlist";
  /** Orders by title or release; without it each status has its own order in time, see {@link timeSort}. */
  sort?: "title" | "release";
  cursor?: string;
}
/**
 * Returns the order in time that fits a status: a backlog by waiting time, finished or paused games
 * by when that happened, everything else by when it was added.
 *
 * @param status - The listed status, if any.
 */
export function timeSort(status?: PlayStatus) {
  if (status === "backlog") {
    return "oldest";
  }
  return status && status !== "playing" ? "status_changed" : "newest";
}
/** The wishlist in the library, the next release first. */
export const wishlistPath = "/library?ownership=wishlist&sort=release";
/** Maximum length of a title search in Unicode code points, matching the API. */
export const queryMaxLength = 200;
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
    ...(typeof query.status === "string" && Object.hasOwn(statusLabels, query.status)
      ? { status: query.status as PlayStatus }
      : {}),
    ...(typeof query.platformId === "string" &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.platformId)
      ? { platformId: query.platformId }
      : {}),
    ...(query.favorite === "true" ? { favorite: "true" as const } : {}),
    ...(query.ownership === "wishlist" ? { ownership: "wishlist" as const } : {}),
    ...(query.sort === "title" || query.sort === "release" ? { sort: query.sort } : {}),
    ...(typeof query.cursor === "string" && query.cursor.length > 0 && query.cursor.length <= 512
      ? { cursor: query.cursor }
      : {}),
  };
}
const returnPath = new RegExp(
  `^/(library|dashboard|charts/(?:${chartIds.join("|")})|diary|diary/stats|next-game)([?#]|$)`,
);
/**
 * Accepts only internal library, dashboard, chart, diary, statistics or next-game paths as a return
 * target, preventing open redirects.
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
