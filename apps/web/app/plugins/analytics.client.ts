import { analyticsConfig, type Track } from "../utils/analytics";

/**
 * Loads PostHog after hydration and reports uncaught browser errors. Without a project token
 * nothing is loaded or sent. Failures to load it stay silent: the app works without analytics.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const key = useRuntimeConfig().public.posthogKey;
  if (!key) {
    return { provide: { track: (() => {}) as Track } };
  }
  const loaded = new Promise<void>((resolve) => onNuxtReady(() => resolve()))
    .then(() => import("posthog-js/no-external"))
    .then(({ default: posthog }) => posthog.init(key, analyticsConfig(location.origin)));
  loaded.catch(() => {});
  // Events and errors from before PostHog has loaded wait for it.
  const report = (error: unknown) => {
    loaded.then((posthog) => posthog.captureException(error)).catch(() => {});
  };
  nuxtApp.hook("vue:error", report);
  window.addEventListener("error", (event) => report(event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) => report(event.reason));
  const track: Track = (name, properties) => {
    loaded.then((posthog) => posthog.capture(name, properties)).catch(() => {});
  };
  return { provide: { track } };
});
