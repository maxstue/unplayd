import { addDays, dayKey } from "./dates";
import type { components } from "./generated/api";
import type { LibraryEntryView } from "./library";

type Release = components["schemas"]["Release"];
/** Whether a game is out; one with a vague date only once its month, quarter or year is over. */
export const isReleased = ({ date, precision }: Release, now: Date) =>
  precision === "day" ? date <= dayKey(now) : date < dayKey(now);
/**
 * Writes a release date as exactly as it is known, such as „4. März“, „März 2027“, „1. Quartal 2027“
 * or „2027“. A day of the current year goes without the year.
 */
export function releaseDate({ date, precision }: Release, now: Date) {
  const day = new Date(date);
  const year = day.getUTCFullYear();
  const write = (options: Intl.DateTimeFormatOptions) =>
    day.toLocaleDateString("de-DE", { ...options, timeZone: "UTC" });
  switch (precision) {
    case "day":
      return write({
        day: "numeric",
        month: "long",
        year: year === now.getFullYear() ? undefined : "numeric",
      });
    case "month":
      return write({ month: "long", year: "numeric" });
    case "quarter":
      return `${Math.floor(day.getUTCMonth() / 3) + 1}.\u00a0Quartal ${year}`;
    case "year":
      return String(year);
  }
}
const prepositions = { day: "am ", month: "im ", quarter: "im ", year: "" };
/** Says when a game comes or came out, such as „Erscheint im März 2027“. */
export const releaseText = (release: Release, now: Date) =>
  `${isReleased(release, now) ? "Erschienen" : "Erscheint"} ${prepositions[release.precision]}${releaseDate(release, now)}`;

/** Splits a wishlist, which comes ordered by release, by whether its games are out. */
export function wishlistSections(entries: LibraryEntryView[], now: Date) {
  const out = ({ game }: LibraryEntryView) => !!game.release && isReleased(game.release, now);
  // A year alone is not a date to look forward to.
  const dated = ({ game }: LibraryEntryView) => !!game.release && game.release.precision !== "year";
  return {
    /** The next release first. */
    upcoming: entries.filter((entry) => dated(entry) && !out(entry)),
    /** Those with a year first. */
    undated: entries.filter((entry) => !dated(entry) && !out(entry)),
    /** The latest release first. */
    released: entries.filter(out).toReversed(),
  };
}
/** How many days a release counts as new, as in the list „Neu erschienen“. */
const newForDays = 60;
/**
 * Picks what is worth a look on the overview: what comes next, then what came out lately, then games
 * without a date.
 */
export function wishlistNews(entries: LibraryEntryView[], now: Date) {
  const { upcoming, undated, released } = wishlistSections(entries, now);
  const since = dayKey(addDays(now, -newForDays));
  return [...upcoming, ...released.filter(({ game }) => game.release!.date >= since), ...undated];
}
