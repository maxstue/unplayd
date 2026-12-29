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

/** The local calendar day as `YYYY-MM-DD`; what was played counts for the day it is for the user. */
export function dayKey(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** Writes a release day, which is the same day everywhere, such as „4. Dezember“. */
export const releaseDay = (iso: string) =>
  new Date(iso).toLocaleDateString("de-DE", { day: "numeric", month: "long", timeZone: "UTC" });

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
 * @param dative - Uses the case after „seit“ and „vor“; the same day is „heute“ there.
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
  if (dative && days < 1) {
    return "heute";
  }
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
