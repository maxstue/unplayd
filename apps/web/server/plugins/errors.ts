import { PostHog } from "posthog-node";
import { posthogHost, reportError } from "../posthog";

// Nitro auto-imports are used on purpose: they type nitroApp.
export default defineNitroPlugin((nitroApp) => {
  const { posthogKey } = useRuntimeConfig().public;
  if (!posthogKey) {
    return;
  }
  const client = new PostHog(posthogKey, { host: posthogHost, flushAt: 1 });
  nitroApp.hooks.hook("error", (error, { event }) => reportError(client, error, event));
  nitroApp.hooks.hook("close", () => client.shutdown());
});
