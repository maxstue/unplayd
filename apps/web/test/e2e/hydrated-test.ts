import { test as base, type Page } from "@playwright/test";

function hydrated(page: Page) {
  return page.waitForFunction(
    () =>
      (window as { useNuxtApp?: () => { isHydrating?: boolean } }).useNuxtApp?.().isHydrating ===
      false,
  );
}

/**
 * Playwright's `test` whose `page.goto` and `page.reload` also wait for Nuxt to hydrate. The
 * server-rendered page is visible before that, but drops any input.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    page.goto = async (...args) => {
      const response = await goto(...args);
      await hydrated(page);
      return response;
    };
    page.reload = async (...args) => {
      const response = await reload(...args);
      await hydrated(page);
      return response;
    };
    await use(page);
  },
});
