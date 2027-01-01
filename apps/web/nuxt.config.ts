import { deployment } from "./shared/deployment";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";

// Set only in Railway. Its build then uploads the browser source maps to PostHog.
const personalApiKey = process.env.POSTHOG_PERSONAL_API_KEY;
const hogPath = fileURLToPath(new URL("node_modules/.bin/hog", import.meta.url));

export default defineNuxtConfig({
  compatibilityDate: "2026-10-15",
  telemetry: false,
  css: ["@fontsource-variable/familjen-grotesk/wght.css", "~/assets/main.css"],
  // Folders group components by subject; their names already say what they are.
  components: [{ path: "~/components", pathPrefix: false }],
  // Skipped by Nuxt when the user prefers reduced motion.
  experimental: { viewTransition: true },
  vite: { plugins: [tailwindcss()] },
  app: {
    head: {
      title: "Unplayd",
      htmlAttrs: { lang: "de" },
      // Lets the mobile tab bar respect the home indicator via safe-area insets.
      viewport: "width=device-width, initial-scale=1, viewport-fit=cover",
      meta: [
        {
          name: "description",
          content:
            "Unplayd merkt sich, was in deinem Regal wartet, würfelt das nächste Spiel aus und hält fest, was du gespielt hast.",
        },
        // The browser's own bars take the page background.
        { name: "theme-color", content: "#101010", media: "(prefers-color-scheme: dark)" },
        { name: "theme-color", content: "#ffffff", media: "(prefers-color-scheme: light)" },
      ],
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
      deployment: deployment(process.env),
    },
  },
  routeRules: {
    "/favicon.svg": { headers: { "Cache-Control": "public, max-age=86400" } },
    "/": { headers: { "Cache-Control": "no-store" } },
    "/account/**": { headers: { "Cache-Control": "no-store" } },
    "/charts/**": { headers: { "Cache-Control": "no-store" } },
    "/dashboard/**": { headers: { "Cache-Control": "no-store" } },
    "/diary/**": { headers: { "Cache-Control": "no-store" } },
    "/library/**": { headers: { "Cache-Control": "no-store" } },
    "/lists/**": { headers: { "Cache-Control": "no-store" } },
    // The address is the secret that opens the list, so it stays out of search engines and referrers.
    "/shared/**": {
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "X-Robots-Tag": "noindex",
      },
    },
    "/next-game/**": { headers: { "Cache-Control": "no-store" } },
    "/games/**": { headers: { "Cache-Control": "no-store" } },
    "/sign-in/**": { headers: { "Cache-Control": "no-store" } },
    "/sign-up/**": { headers: { "Cache-Control": "no-store" } },
  },
  sourcemap: personalApiKey ? { client: "hidden" } : undefined,
  hooks: {
    // Uploading also writes an ID into each browser file. Nitro records the file sizes right
    // after this hook, so a later upload would make it serve truncated files.
    "nitro:build:public-assets": (nitro) => {
      if (!personalApiKey) {
        return;
      }
      const release = ["--release-name", "unplayd-web"];
      // The build has no git repository to read the commit from.
      const commit = process.env.RAILWAY_GIT_COMMIT_SHA;
      if (commit) {
        release.push("--release-version", commit);
      }
      execFileSync(
        hogPath,
        ["error-tracking", "process", nitro.options.output.publicDir, "--delete-after", ...release],
        // hog expects its own variable name.
        { stdio: "inherit", env: { ...process.env, HOG_PERSONAL_API_KEY: personalApiKey } },
      );
    },
  },
  typescript: { strict: true },
});
