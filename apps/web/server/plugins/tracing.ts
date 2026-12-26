import { setupTelemetry, traceRequest } from "../tracing";

// defineNitroPlugin is auto-imported in the Nitro context, which types nitroApp.
export default defineNitroPlugin((nitroApp) => {
  const shutdown = setupTelemetry(process.env);
  if (shutdown) {
    nitroApp.hooks.hook("request", traceRequest);
    nitroApp.hooks.hook("close", shutdown);
  }
});
