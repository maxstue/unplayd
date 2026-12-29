import type { RouteLocationNormalized } from "vue-router";

/** Pages that are tabs of the same section. */
const tabPages = [
  ["/library", "/lists"],
  ["/diary", "/diary/stats"],
];

/**
 * The type of the view transition between two pages: "change-tab" between tabs of the same section,
 * where only the content below the tabs changes.
 */
export function tabChange(to: RouteLocationNormalized, from: RouteLocationNormalized) {
  const isTabChange = tabPages.some(
    (pages) => pages.includes(to.path) && pages.includes(from.path),
  );
  return isTabChange ? ["change-tab"] : [];
}
