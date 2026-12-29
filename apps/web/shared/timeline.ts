import { dayKey, daysBetween, duration, inWords } from "./dates";
import type { components } from "./generated/api";

type Schemas = components["schemas"];
/** A status change or a logged day of a library game. */
export type LibraryEventView = Schemas["LibraryEvent"];
export type LibraryEventsView = Schemas["LibraryEvents"];
export interface EventFilters {
  gameId?: string;
  from?: string;
  to?: string;
}
/** Maximum length of a logged day's note in Unicode code points, matching the API. */
export const eventNoteMaxLength = 500;
export const eventLabels = {
  played: "Gespielt",
  playing: "Losgelegt",
  paused: "Pausiert",
  completed: "Abgeschlossen",
  dropped: "Abgebrochen",
  backlog: "Zurück ins Backlog",
} satisfies Record<LibraryEventView["kind"], string>;

/** Whether an event means the game was played that day; tidying up the library does not. */
export const isPlayed = ({ kind }: LibraryEventView) =>
  kind === "played" || kind === "playing" || kind === "completed";
/** Counts the days on which something was played. */
export function countPlayedDays(events: LibraryEventView[]) {
  return new Set(events.filter(isPlayed).map(({ occurredAt }) => dayKey(new Date(occurredAt))))
    .size;
}
/** Counts the played days per slot of a scale, such as the twelve months; `slotOf` maps a date to its slot. */
export function playedDaysBy(
  events: LibraryEventView[],
  slots: number,
  slotOf: (date: Date) => number,
) {
  return Array.from({ length: slots }, (_, slot) =>
    countPlayedDays(events.filter(({ occurredAt }) => slotOf(new Date(occurredAt)) === slot)),
  );
}
/** Returns the games with the most played days, most first; equal ones keep the order of the events. */
export function mostPlayed(events: LibraryEventView[], limit: number) {
  const played = events.filter(isPlayed);
  return [...new Map(played.map(({ game }) => [game.id, game])).values()]
    .map((game) => ({ game, count: countPlayedDays(played.filter((e) => e.game.id === game.id)) }))
    .toSorted((a, b) => b.count - a.count)
    .slice(0, limit);
}
/** Says on how many days something was played, such as „einen Tag gespielt“. */
export function playedDays(count: number) {
  if (count < 2) {
    return `${count ? "einen" : "keinen"} Tag gespielt`;
  }
  return `${inWords(count)} Tage gespielt`;
}

/** Returns each game's latest event, keyed by game ID. Expects the newest event first. */
export function latestByGame(events: LibraryEventView[]) {
  const latest: Record<string, LibraryEventView> = {};
  for (const event of events) {
    latest[event.game.id] ??= event;
  }
  return latest;
}
/** Splits items into groups of consecutive equal keys and keeps their order. */
export function groupRuns<Item, Key>(items: Item[], keyOf: (item: Item) => Key) {
  const groups: { key: Key; items: Item[] }[] = [];
  for (const item of items) {
    const key = keyOf(item);
    const last = groups.at(-1);
    if (last?.key === key) {
      last.items.push(item);
    } else {
      groups.push({ key, items: [item] });
    }
  }
  return groups;
}

/** Describes how long a game has been waiting in the backlog. */
export function waiting(since: Date, now: Date) {
  return daysBetween(since, now) < 1
    ? "Heute hinzugefügt."
    : `Wartet seit ${duration(since, now, true)}.`;
}
