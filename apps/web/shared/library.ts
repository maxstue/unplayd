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
/** A random backlog draw; `entry` is `null` when no backlog entry outside the wishlist matches. */
export type NextGameView = Schemas["NextGame"];
export type LibraryOverview = Schemas["LibraryOverview"];
export type LibraryPlatforms = Schemas["LibraryPlatforms"];
/** Fields a PATCH changes; `null` removes a platform, rating or note. */
export type LibraryPatch = Schemas["LibraryEntryPatch"];
export interface LibraryFilters {
  status?: PlayStatus;
  platformId?: string;
  favorite?: "true";
  cursor?: string;
}
/**
 * Picks valid library filters from a route query and drops everything else.
 *
 * @param query - Raw route query.
 * @returns The valid {@link LibraryFilters}.
 */
export function libraryFilters(query: Record<string, unknown>): LibraryFilters {
  return {
    ...(typeof query.status === "string" && Object.hasOwn(statusLabels, query.status)
      ? { status: query.status as PlayStatus }
      : {}),
    ...(typeof query.platformId === "string" &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(query.platformId)
      ? { platformId: query.platformId }
      : {}),
    ...(query.favorite === "true" ? { favorite: "true" as const } : {}),
    ...(typeof query.cursor === "string" && query.cursor.length > 0 && query.cursor.length <= 512
      ? { cursor: query.cursor }
      : {}),
  };
}
/**
 * Accepts only internal library, dashboard or next-game paths as a return target, preventing open redirects.
 *
 * @param value - Untrusted return path, e.g. from a query parameter.
 * @returns The path, or `null` if it is not allowed.
 */
export function libraryReturnPath(value: unknown) {
  return typeof value === "string" && /^\/(library|dashboard|next-game)(\?|$)/.test(value)
    ? value
    : null;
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
