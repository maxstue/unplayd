import { defineEventHandler, getRequestURL } from "h3";
import { enforceMutationOrigin } from "../auth/session";
import { relayEvents } from "../posthog";
import { useRuntimeConfig } from "#imports";

// Middleware instead of a route, so analytics requests never reach Clerk's session handling.
export default defineEventHandler((event) => {
  if (event.method !== "POST" || getRequestURL(event).pathname !== "/ingest/e/") {
    return undefined;
  }
  const config = useRuntimeConfig(event);
  enforceMutationOrigin(event, config.appOrigin);
  return relayEvents(event, config.public.posthogKey);
});
