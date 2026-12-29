/**
 * Options for page data: the page shows at once and its data loads in the browser, so a slow or
 * waking API never holds it back. The proxy already repeats calls, so a failure shows right away.
 */
export const browserLoad = { server: false, retry: 0 } as const;
