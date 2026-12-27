import type { RegisterableHotkey } from "@tanstack/vue-hotkeys";

/** The groups of the command menu in the order it shows them. */
export const commandGroups = ["Auf dieser Seite", "Seiten", "Allgemein"] as const;

export interface Command {
  id: string;
  label: string;
  group: (typeof commandGroups)[number];
  /** Further words the command menu finds this command by. */
  keywords?: string;
  /** A chord such as `"F"`, or keys pressed one after the other such as `["G", "B"]`. */
  hotkey?: RegisterableHotkey;
  run: () => unknown;
}

const searchable = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/**
 * Finds commands whose label or keywords contain every typed word, ignoring case and accents.
 *
 * @param commands - The commands to search.
 * @param query - What the user typed; blank text matches every command.
 */
export function findCommands(commands: Command[], query: string) {
  const words = searchable(query).split(/\s+/).filter(Boolean);
  return commands.filter(({ label, keywords = "" }) => {
    const text = searchable(`${label} ${keywords}`);
    return words.every((word) => text.includes(word));
  });
}
