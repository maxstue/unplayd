import withNuxt from "./.nuxt/eslint.config.mjs";
import tailwindcss from "eslint-plugin-better-tailwindcss";
import oxlint from "eslint-plugin-oxlint";
import { fileURLToPath } from "node:url";

// Keep type-dependent rules here: Nuxt's vue-tsc check is not typed linting.
export default withNuxt()
  .append(oxlint.configs["flat/recommended"])
  .append({
    name: "unplayd/typed-promises",
    files: ["app/**/*.ts", "app/**/*.vue", "server/**/*.ts", "shared/**/*.ts", "test/**/*.ts"],
    languageOptions: {
      parserOptions: {
        project: [
          "./.nuxt/tsconfig.app.json",
          "./.nuxt/tsconfig.server.json",
          "./.nuxt/tsconfig.shared.json",
          "./tsconfig.test.json",
        ],
        tsconfigRootDir: fileURLToPath(new URL(".", import.meta.url)),
      },
    },
    rules: {
      // Oxfmt emits self-closing void elements in Vue templates.
      "vue/html-self-closing": ["error", { html: { void: "always" } }],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  })
  .append({
    name: "unplayd/tailwindcss",
    files: ["app/**/*.vue"],
    plugins: { "better-tailwindcss": tailwindcss },
    settings: {
      "better-tailwindcss": { entryPoint: "app/assets/main.css", detectComponentClasses: true },
    },
    rules: {
      // The die is styled with plain CSS.
      "better-tailwindcss/no-unknown-classes": ["error", { ignore: ["^die(-.*)?$"] }],
      "better-tailwindcss/no-conflicting-classes": "error",
      "better-tailwindcss/no-duplicate-classes": "error",
      "better-tailwindcss/no-deprecated-classes": "error",
      "better-tailwindcss/enforce-canonical-classes": "error",
    },
  })
  .append({
    name: "unplayd/browser-boundary",
    files: ["app/**/*.{ts,vue}", "shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/server/**", "#server/**", "#internal/**", "node:*"],
              message: "Browser/shared code cannot import server modules. Use a BFF endpoint.",
            },
          ],
        },
      ],
    },
  });
