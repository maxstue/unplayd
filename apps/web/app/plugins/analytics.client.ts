import { diagnosticProperties } from "#shared/exceptions";
import { analyticsConfig, removePrivateText, type Track } from "../utils/analytics";

/**
 * Loads PostHog after consent and reports uncaught browser errors. Without a project token
 * nothing is loaded or sent. Failures to load it stay silent: the app works without analytics.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const { posthogKey: key, deployment } = useRuntimeConfig().public;
  if (!key) {
    return { provide: { track: (() => {}) as Track } };
  }
  const { consent, restore } = useConsent();
  restore();
  window.addEventListener("storage", restore);
  async function load() {
    const { default: posthog } = await import("posthog-js/no-external");
    if (!consent.value?.statistics && !consent.value?.diagnostics) {
      loaded = undefined;
      return;
    }
    return posthog.init(key, {
      ...analyticsConfig(location.origin),
      request_batching: false,
      before_send(event) {
        const allowed =
          event?.event === "$exception" ? consent.value?.diagnostics : consent.value?.statistics;
        if (!allowed || !event) {
          return null;
        }
        Object.assign(event.properties, deployment);
        return removePrivateText(event);
      },
    });
  }
  let loaded: ReturnType<typeof load> | undefined;
  watch(
    consent,
    (choice, previous) => {
      if (!choice?.statistics && !choice?.diagnostics) {
        return;
      }
      loaded ??= load().catch(() => undefined);
      if (choice.statistics && !previous?.statistics) {
        void loaded.then((client) => client?.capture("$pageview"));
      }
    },
    { immediate: true, flush: "sync" },
  );
  const router = useRouter();
  router.afterEach((to, from, failure) => {
    if (failure || !from.matched.length || to.fullPath === from.fullPath) {
      return;
    }
    if (consent.value?.statistics) {
      void loaded?.then((client) => client?.capture("$pageview"));
    }
  });
  const report = (error: unknown, errorSource: "vue" | "browser" | "promise") => {
    if (!consent.value?.diagnostics) {
      return;
    }
    const route = router.currentRoute.value.matched.at(-1)?.path;
    loaded
      ?.then((posthog) =>
        posthog?.captureException(error, {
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
    if (consent.value?.statistics) {
      void loaded?.then((posthog) => posthog?.capture(name, properties));
    }
  };
  return { provide: { track } };
});
