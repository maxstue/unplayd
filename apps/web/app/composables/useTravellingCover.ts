/**
 * Which cover flies on a change between a page and a game's page, there and back.
 *
 * @returns `game`, the ID of the game whose cover flies, and `covers`, which maps a game to the
 *   cover it was last opened from. A page may show a game twice, but a name may exist only once.
 */
export function useTravellingCover() {
  return {
    game: useState<string | null>("travelling-game", () => null),
    covers: useState<Record<string, string>>("travelling-covers", () => ({})),
  };
}
