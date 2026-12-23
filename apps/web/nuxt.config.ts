export default defineNuxtConfig({
  compatibilityDate: "2026-10-15",
  telemetry: false,
  css: [
    "~/assets/main.css",
    "~/assets/library.css",
    "~/assets/next-game.css",
    "~/assets/game-die.css",
    "~/assets/account.css",
  ],
  app: {
    head: {
      title: "Unplayd",
      htmlAttrs: { lang: "de" },
      // Lets the mobile tab bar respect the home indicator via safe-area insets.
      viewport: "width=device-width, initial-scale=1, viewport-fit=cover",
      link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    },
  },
  modules: ["@nuxt/eslint", "@clerk/nuxt"],
  clerk: {
    skipServerMiddleware: true,
    signInUrl: "/sign-in",
    signUpUrl: "/sign-up",
    signInFallbackRedirectUrl: "/dashboard",
    signUpFallbackRedirectUrl: "/dashboard",
  },
  devtools: { enabled: false },
  runtimeConfig: {
    appOrigin: "http://localhost:8444",
    apiUrl: "http://localhost:8445",
    apiTimeoutMs: 5_000,
    public: {
      // PostHog project token (NUXT_PUBLIC_POSTHOG_KEY). Empty turns analytics and error tracking off.
      posthogKey: "",
    },
  },
  routeRules: {
    "/favicon.svg": { headers: { "Cache-Control": "public, max-age=86400" } },
    "/": { headers: { "Cache-Control": "no-store" } },
    "/account/**": { headers: { "Cache-Control": "no-store" } },
    "/dashboard/**": { headers: { "Cache-Control": "no-store" } },
    "/library/**": { headers: { "Cache-Control": "no-store" } },
    "/next-game/**": { headers: { "Cache-Control": "no-store" } },
    "/games/**": { headers: { "Cache-Control": "no-store" } },
    "/sign-in/**": { headers: { "Cache-Control": "no-store" } },
    "/sign-up/**": { headers: { "Cache-Control": "no-store" } },
    "/api/**": { headers: { "Cache-Control": "no-store" } },
  },
  typescript: { strict: true },
});
