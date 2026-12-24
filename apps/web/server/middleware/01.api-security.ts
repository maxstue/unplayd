import { defineEventHandler, getRequestURL, setHeader } from "h3";
import { enforceMutationOrigin } from "../auth/session";
import { useRuntimeConfig } from "#imports";

export default defineEventHandler((event) => {
  const { pathname } = getRequestURL(event);
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    // Set here and not as a route rule: Nitro replaces a route rule's value with `no-cache` on errors.
    setHeader(event, "Cache-Control", "no-store");
    enforceMutationOrigin(event, useRuntimeConfig(event).appOrigin);
  }
});
