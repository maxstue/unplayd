// Browser view models. Service credentials and clients stay in server/.
import type { LibraryState } from "./library";

export interface GameCardModel {
  id: string;
  title: string;
  coverUrl: string | null;
  platforms: { id: string; name: string }[];
}

export interface SearchHit {
  game: GameCardModel;
  childCounts: { kind: string; count: number }[];
  matchedChildren: GameCardModel[];
  /** The user's state for this game; `null` when it could not be loaded. */
  library: LibraryState | null;
}

export interface GameDetailView {
  game: GameCardModel & { isActive: boolean; parent: { id: string; title: string } | null };
  children: { kind: string; games: GameCardModel[] }[];
}

export interface CatalogPage {
  items: SearchHit[];
  nextCursor: string | null;
  refreshPending?: boolean;
}

export const kindLabels: Record<string, { singular: string; plural: string }> = {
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
};
