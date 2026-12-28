/**
 * Shared state of diary notes that were started but not saved, so they outlast a status change or
 * a look at another page.
 *
 * @returns A `useState` ref mapping game ID to the text.
 */
export function useDiaryNotes() {
  return useState<Record<string, string>>("diary-notes", () => ({}));
}
