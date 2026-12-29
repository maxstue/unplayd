/** Decides before each page change whose cover flies: the game that opens, or else the one left. */
export default defineNuxtPlugin(() => {
  const { game } = useTravellingCover();
  const openedGame = useOpenedGame();
  // Before Nuxt starts the view transition, which already needs the name on the old page.
  useRouter().beforeEach((to, from) => {
    const opened = to.params.gameId as string | undefined;
    const left = from.params.gameId as string | undefined;
    // From one game to another, only a click on its cover opens the second; anything else goes back.
    game.value = (opened && (!left || openedGame.value?.id === opened) ? opened : left) ?? null;
  });
});
