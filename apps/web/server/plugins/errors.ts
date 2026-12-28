import { createClient, reportError } from "../posthog";

// Nitro auto-imports are used on purpose: they type nitroApp.
export default defineNitroPlugin((nitroApp) => {
  const { posthogKey } = useRuntimeConfig().public;
  if (!posthogKey) {
    return;
  }
  const client = createClient(posthogKey);
  nitroApp.hooks.hook("error", (error, { event }) => reportError(client, error, event));
  nitroApp.hooks.hook("close", () => client.shutdown());
});
