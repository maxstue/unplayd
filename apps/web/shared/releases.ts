import type { components } from "./generated/api";

export type Release = components["schemas"]["Release"];
/**
 * Whether a game is out; one with a vague date only once its month, quarter or year is over. Days
 * change with UTC, as in the order of the API.
 */
export function isReleased({ date, precision }: Release, now: Date) {
  const today = now.toISOString().slice(0, 10);
  return precision === "day" ? date <= today : date < today;
}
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
