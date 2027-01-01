import { mainSectionIndex } from "../utils/main-sections";

/** Selects the navigation transition and the cover that travels between pages. */
export default defineNuxtPlugin(() => {
  const { game } = useTravellingCover();
  const openedGame = useOpenedGame();
  // Before Nuxt starts the view transition, which already needs the name on the old page.
  useRouter().beforeEach((to, from) => {
    const fromSection = mainSectionIndex(from.path);
    const toSection = mainSectionIndex(to.path);
    if (fromSection >= 0 && toSection >= 0 && fromSection !== toSection) {
      // The main navigation animates the live content so another tab can be clicked immediately.
      to.meta.viewTransition = false;
    }
    const opened = to.params.gameId as string | undefined;
    const left = from.params.gameId as string | undefined;
    // From one game to another, only a click on its cover opens the second; anything else goes back.
    game.value = (opened && (!left || openedGame.value?.id === opened) ? opened : left) ?? null;
  });
});
