// Browser view models, derived from the API contract. Credentials stay in server/.
import type { components } from "./generated/api";

type Schemas = components["schemas"];
export type GameKind = Schemas["GameKind"];
/** The part of a catalog game that cards and lists show. */
export type GameCardModel = Pick<Schemas["Game"], "id" | "title" | "coverUrl" | "platforms">;
/** A search hit; `libraryEntry` is the user's entry, `null` when the game is not in the library. */
export type SearchHit = Schemas["GameSearchHit"];
export type GameDetailView = Schemas["GameDetail"];
export type GameCharts = Schemas["GameCharts"];
export type GameChartPage = Schemas["GameChartPage"];
export type ChartId = Exclude<keyof GameCharts, "refreshPending">;
/** The lists of notable games in the order the overview shows them. */
export const chartLabels = {
  recent: {
    title: "Neu erschienen",
    description:
      "Spiele, die in den letzten 60 Tagen erschienen sind. Die am meisten erwarteten stehen oben.",
  },
  upcoming: {
    title: "Kommt bald",
    description:
      "Spiele, die in den nächsten 120 Tagen erscheinen. Die am meisten erwarteten stehen oben.",
  },
  played: {
    title: "Wird gerade viel gespielt",
    description: "Die Spiele, die gerade am meisten gespielt werden.",
  },
} satisfies Record<ChartId, { title: string; description: string }>;
/**
 * Tells whether a value, such as a route parameter, names a chart.
 *
 * @param value - Untrusted value.
 * @returns Whether it is a {@link ChartId}.
 */
export function isChartId(value: unknown): value is ChartId {
  return typeof value === "string" && Object.hasOwn(chartLabels, value);
}
export type CatalogPage = Schemas["GamePage"];

export const kindLabels = {
  game: { singular: "Hauptspiel", plural: "Hauptspiel" },
  edition: { singular: "Edition", plural: "Editionen" },
  dlc: { singular: "DLC", plural: "DLCs" },
  expansion: { singular: "Erweiterung", plural: "Erweiterungen" },
  standalone_expansion: {
    singular: "Eigenständige Erweiterung",
    plural: "Eigenständige Erweiterungen",
  },
  pack: { singular: "Pack", plural: "Packs" },
  update: { singular: "Update", plural: "Updates" },
  bundle: { singular: "Bundle", plural: "Bundles" },
  remake: { singular: "Remake", plural: "Remakes" },
  remaster: { singular: "Remaster", plural: "Remaster" },
  expanded_game: { singular: "Erweiterte Edition", plural: "Erweiterte Editionen" },
  port: { singular: "Port", plural: "Ports" },
  mod: { singular: "Mod", plural: "Mods" },
  fork: { singular: "Abwandlung", plural: "Abwandlungen" },
  episode: { singular: "Episode", plural: "Episoden" },
  season: { singular: "Staffel", plural: "Staffeln" },
} satisfies Record<GameKind, { singular: string; plural: string }>;
