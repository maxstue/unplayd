import type { components } from "./generated/api";

type Schemas = components["schemas"];
/** A status change or a logged evening of a library game. */
export type LibraryEventView = Schemas["LibraryEvent"];
export type LibraryEventsView = Schemas["LibraryEvents"];
export interface EventFilters {
  gameId?: string;
  from?: string;
  to?: string;
}
/** Maximum length of an evening's note in Unicode code points, matching the API. */
export const eventNoteMaxLength = 500;
export const eventLabels = {
  played: "Gespielt",
  playing: "Losgelegt",
  paused: "Pausiert",
  completed: "Abgeschlossen",
  dropped: "Abgebrochen",
  backlog: "Zurück ins Backlog",
} satisfies Record<LibraryEventView["kind"], string>;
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

const numberWords = [
  "keine",
  "ein",
  "zwei",
  "drei",
  "vier",
  "fünf",
  "sechs",
  "sieben",
  "acht",
  "neun",
  "zehn",
  "elf",
  "zwölf",
];
/** Writes small numbers as German words. */
export const inWords = (value: number) => numberWords[value] ?? String(value);
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The local calendar day as `YYYY-MM-DD`; an evening belongs to the day it is on for the user. */
export function dayKey(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** Counts calendar days between two times, regardless of the time of day and clock changes. */
export function daysBetween(from: Date, to: Date) {
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((day(to) - day(from)) / 86_400_000);
}
/** Returns the date a number of calendar days before or after `date`, at local midnight. */
export function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

const units = {
  day: ["ein Tag", "einem Tag", "Tage", "Tagen"],
  week: ["eine Woche", "einer Woche", "Wochen", "Wochen"],
  month: ["ein Monat", "einem Monat", "Monate", "Monaten"],
  year: ["ein Jahr", "einem Jahr", "Jahre", "Jahren"],
} as const;
/**
 * Describes the time between two dates in words: days, then weeks, then years and months.
 *
 * @param dative - Uses the case after „seit“ and „vor“.
 */
export function duration(from: Date, to: Date, dative = false) {
  const amount = (value: number, unit: keyof typeof units) => {
    const [one, oneDative, many, manyDative] = units[unit];
    if (value === 1) {
      return dative ? oneDative : one;
    }
    return `${inWords(value)} ${dative ? manyDative : many}`;
  };
  const days = daysBetween(from, to);
  if (days < 14) {
    return amount(Math.max(days, 1), "day");
  }
  const months =
    (to.getFullYear() - from.getFullYear()) * 12 +
    to.getMonth() -
    from.getMonth() -
    (to.getDate() < from.getDate() ? 1 : 0);
  if (months < 2) {
    return amount(Math.round(days / 7), "week");
  }
  const years = Math.floor(months / 12);
  return [years && amount(years, "year"), months % 12 && amount(months % 12, "month")]
    .filter(Boolean)
    .join(" und ");
}
/** Describes a past day relative to now, such as „gestern“ or „vor drei Wochen“. */
export function ago(date: Date, now: Date) {
  const recent = ["heute", "gestern", "vorgestern"][Math.max(daysBetween(date, now), 0)];
  return recent ?? `vor ${duration(date, now, true)}`;
}

/** Counts the days on which something was played; moving a game to the backlog is no evening. */
export function countEvenings(events: LibraryEventView[]) {
  const played = events.filter(({ kind }) => kind !== "backlog");
  return new Set(played.map(({ occurredAt }) => dayKey(new Date(occurredAt)))).size;
}
/** Names a number of evenings, such as „ein Abend“ or „drei Abende“. */
export const evenings = (count: number) => `${inWords(count)} ${count === 1 ? "Abend" : "Abende"}`;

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
