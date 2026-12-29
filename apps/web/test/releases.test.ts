import { expect, it } from "vite-plus/test";
import { releaseText, type Release } from "../shared/releases";

const now = new Date("2026-12-29T23:30:00Z");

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
