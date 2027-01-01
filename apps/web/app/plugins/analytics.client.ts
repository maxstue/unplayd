import { diagnosticProperties } from "#shared/exceptions";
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
  const router = useRouter();
  const report = (error: unknown, errorSource: "vue" | "browser" | "promise") => {
    const route = router.currentRoute.value.matched.at(-1)?.path;
    loaded
      .then((posthog) =>
        posthog.captureException(error, {
          service: "web",
          errorSource,
          ...diagnosticProperties(error),
          route,
          online: navigator.onLine,
        }),
      )
      .catch(() => {});
  };
  nuxtApp.hook("vue:error", (error) => report(error, "vue"));
  window.addEventListener("error", (event) => report(event.error ?? event.message, "browser"));
  window.addEventListener("unhandledrejection", (event) => report(event.reason, "promise"));
  const track: Track = (name, properties) => {
    loaded.then((posthog) => posthog.capture(name, properties)).catch(() => {});
  };
  return { provide: { track } };
});
