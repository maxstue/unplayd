import { setupTracing } from "../tracing";

// defineNitroPlugin is auto-imported in the Nitro context, which types nitroApp.
export default defineNitroPlugin((nitroApp) => {
  const shutdown = setupTracing(process.env);
  if (shutdown) {
    nitroApp.hooks.hook("close", shutdown);
  }
});
