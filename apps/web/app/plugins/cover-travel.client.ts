import type { RouteLocationNormalized } from "vue-router";
import {
  centerOf,
  findTravelingCover,
  travelingCovers,
  type Point,
  type TravelingCover,
} from "~/utils/coverTravel";

/** The page stands still while its content loads, so it may only wait briefly. */
const maxWaitMs = 400;
const gameOf = (route: RouteLocationNormalized) =>
  route.path.startsWith("/games/") ? String(route.params.gameId) : undefined;

/** Waits until the page meets a condition, but not longer than `maxWaitMs`. */
function waitForPage(met: () => boolean) {
  return new Promise<void>((resolve) => {
    // Frames pause during a view transition, changes to the document are still reported.
    const observer = new MutationObserver(() => {
      if (met()) {
        finish();
      }
    });
    const timeout = setTimeout(finish, maxWaitMs);
    function finish() {
      clearTimeout(timeout);
      observer.disconnect();
      resolve();
    }
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    if (met()) {
      finish();
    }
  });
}

/** Scrolls to where the router will scroll later, too late for the view transition. */
function restoreScroll(to: RouteLocationNormalized, saved?: Point) {
  const target = to.hash && document.getElementById(to.hash.slice(1));
  if (saved) {
    window.scrollTo({ left: saved.x, top: saved.y, behavior: "instant" });
  } else if (target) {
    target.scrollIntoView({ behavior: "instant" });
  } else {
    window.scrollTo({ left: 0, top: 0, behavior: "instant" });
  }
}

/**
 * Lets the cover of a game travel between a list and the game's page as one continuous movement.
 * Nuxt starts the view transitions; this picks the one cover that takes part and holds the new page
 * back until that cover is in place.
 */
export default defineNuxtPlugin({
  name: "cover-travel",
  // Its page:finish hook must run before the one of Nuxt that ends the view transition.
  enforce: "pre",
  dependsOn: ["nuxt:router"],
  setup(nuxtApp) {
    const opened = useOpenedGame();
    let clicked: Point = { x: 0, y: 0 };
    /** Where the last game was opened, to find the same cover on the way back. */
    let origin: { id: string; path: string; point: Point; scroll: Point } | undefined;
    /** Whether the browser's back or forward button led here, which keeps the scroll position. */
    let popped = false;
    let route:
      | { to: RouteLocationNormalized; from: RouteLocationNormalized; popped: boolean }
      | undefined;
    let leaving: TravelingCover | undefined;
    let transition: ViewTransition | undefined;
    const named = new Set<HTMLElement>();

    function name({ element }: TravelingCover) {
      element.style.viewTransitionName = "cover";
      named.add(element);
    }
    function clearNames() {
      for (const element of named) {
        element.style.viewTransitionName = "";
      }
      named.clear();
    }

    document.addEventListener(
      "click",
      ({ target }) => {
        if (target instanceof Element) {
          clicked = centerOf(target);
        }
      },
      { capture: true },
    );

    window.addEventListener("popstate", () => {
      popped = true;
    });
    const router = useRouter();
    router.afterEach(() => {
      popped = false;
    });
    router.beforeResolve((to, from) => {
      if (to.path === from.path) {
        return;
      }
      route = { to, from, popped };
      const next = gameOf(to);
      const id = next ?? gameOf(from);
      leaving = id ? findTravelingCover(id, clicked) : undefined;
      if (next) {
        const known = leaving ?? [...travelingCovers].find((cover) => cover.id === next);
        opened.value = known
          ? { id: known.id, title: known.title, coverUrl: known.coverUrl }
          : null;
        origin = leaving && {
          id: next,
          path: from.path,
          point: centerOf(leaving.element),
          scroll: { x: window.scrollX, y: window.scrollY },
        };
      }
    });

    nuxtApp.hook("page:view-transition:start", (started) => {
      transition = started;
      clearNames();
      if (leaving) {
        name(leaving);
      }
      void started.finished
        .catch(() => {})
        .finally(() => {
          if (transition === started) {
            transition = undefined;
            clearNames();
          }
        });
    });

    nuxtApp.hook("page:finish", async () => {
      const current = transition;
      if (!current || !route) {
        return;
      }
      const { to, from } = route;
      const next = gameOf(to);
      const id = next ?? gameOf(from);
      const back = !next && origin?.id === id && origin?.path === to.path ? origin : undefined;
      if (back && leaving) {
        await waitForPage(
          () =>
            !document.querySelector("[data-stage=loading]") &&
            [...travelingCovers].some((cover) => cover.id === id),
        );
      }
      if (transition !== current) {
        return;
      }
      restoreScroll(to, route.popped ? back?.scroll : undefined);
      const arriving = leaving && id && findTravelingCover(id, back?.point ?? { x: 0, y: 0 });
      if (!arriving) {
        return;
      }
      name(arriving);
      // Otherwise the cover could arrive as an empty frame.
      const image = arriving.element.querySelector("img");
      if (image) {
        image.loading = "eager";
        await Promise.race([
          image.decode().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, maxWaitMs)),
        ]);
      }
    });
  },
});
