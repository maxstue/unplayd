/** What is already known about a game while its page loads. */
export interface OpenedGame {
  id: string;
  title: string;
  coverUrl: string | null;
}

/**
 * Shared state of the game whose cover was just opened, so its page starts with title and cover.
 *
 * @returns A `useState` ref, `null` until a cover was opened.
 */
export function useOpenedGame() {
  return useState<OpenedGame | null>("opened-game", () => null);
}
