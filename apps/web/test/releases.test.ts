import { expect, it } from "vite-plus/test";
import type { LibraryEntryView } from "../shared/library";
import { releaseText, wishlistNews, wishlistSections } from "../shared/releases";

const now = new Date(2026, 11, 29, 23, 30);
type Release = NonNullable<LibraryEntryView["game"]["release"]>;

it.each<[Release["precision"], string, string]>([
  ["day", "2026-12-04", "Erschienen am 4. Dezember"],
  ["day", "2026-12-29", "Erschienen am 29. Dezember"],
  ["day", "2026-12-30", "Erscheint am 30. Dezember"],
  ["day", "2017-03-03", "Erschienen am 3. März 2017"],
  ["month", "2027-03-31", "Erscheint im März 2027"],
  ["month", "2026-12-31", "Erscheint im Dezember 2026"],
  // The last day of a period still belongs to it.
  ["month", "2026-12-29", "Erscheint im Dezember 2026"],
  ["month", "2026-12-28", "Erschienen im Dezember 2026"],
  ["quarter", "2027-03-31", "Erscheint im 1.\u00a0Quartal 2027"],
  ["quarter", "2027-12-31", "Erscheint im 4.\u00a0Quartal 2027"],
  ["year", "2027-12-31", "Erscheint 2027"],
  ["year", "2025-12-31", "Erschienen 2025"],
])("writes a release known by the %s: %s", (precision, date, text) => {
  expect(releaseText({ date, precision }, now)).toBe(text);
});

it("orders the wishlist around today", () => {
  const entry = (gameId: string, date?: string, precision: Release["precision"] = "day") =>
    ({
      gameId,
      game: { release: date ? { date, precision } : null },
    }) as LibraryEntryView;
  const entries = [
    entry("old", "2020-01-01"),
    entry("lately", "2026-11-20"),
    entry("today", "2026-12-29"),
    entry("next", "2027-01-05"),
    entry("later", "2027-06-01"),
    entry("next year", "2027-12-31", "year"),
    entry("someday"),
  ];
  const ids = (list: LibraryEntryView[]) => list.map(({ gameId }) => gameId);
  const { upcoming, undated, released } = wishlistSections(entries, now);
  expect(ids(upcoming)).toEqual(["next", "later"]);
  expect(ids(undated)).toEqual(["next year", "someday"]);
  expect(ids(released)).toEqual(["today", "lately", "old"]);
  // The overview leaves out what has been out for long.
  expect(ids(wishlistNews(entries, now))).toEqual([
    "next",
    "later",
    "today",
    "lately",
    "next year",
    "someday",
  ]);
});
