/**
 * Shared state of favorites changed since the search results were loaded, on whichever page.
 *
 * @returns A `useState` ref mapping game ID to whether it is a favorite.
 */
export function useKnownFavorites() {
  return useState<Record<string, boolean>>("known-favorites", () => ({}));
}
