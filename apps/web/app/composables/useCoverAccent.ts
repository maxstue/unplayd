import { computed, shallowRef, watch } from "vue";
import { loadCoverAccent, type CoverAccent } from "../utils/cover-accent";

/**
 * Colors an element after a cover: bind the result with `v-bind` and `game` colors inside the
 * element follow the cover. Until the cover is read, or without one, the outer accent stays.
 *
 * @param src - Returns the cover's URL; changes recolor the element.
 */
export function useCoverAccent(src: () => string | null | undefined) {
  const accent = shallowRef<CoverAccent | null>(null);
  watch(
    src,
    async (current) => {
      // Reading pixels needs a browser.
      if (import.meta.server) {
        return;
      }
      const loaded = current ? await loadCoverAccent(current) : null;
      // Another cover may have taken over while this one loaded.
      if (src() === current) {
        accent.value = loaded;
      }
    },
    { immediate: true },
  );
  return computed(() =>
    accent.value
      ? {
          class: "cover-accent",
          style: { "--cover-chroma": accent.value.chroma, "--cover-hue": accent.value.hue },
        }
      : {},
  );
}

/** The cover behind the current page, which also colors the header. Set by `GameStage`. */
export const usePageCover = () =>
  useState<{ owner: string; src: string } | null>("page-cover", () => null);
