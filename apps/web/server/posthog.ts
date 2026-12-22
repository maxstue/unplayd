import { getHeader, getRequestURL, isError, type H3Event } from "h3";
import type { PostHog } from "posthog-node";
import { readLimited } from "./body";
import { safeRequestId } from "./log";
import { publicError } from "./proxy";

/** PostHog's EU region, the only destination of analytics and error reports. */
export const posthogHost = "https://eu.i.posthog.com";
const maxEventBytes = 1024 * 1024;
const relayTimeoutMs = 5_000;

/**
 * Relays an analytics request of the browser to PostHog, so events come from the app's own origin.
 * Cookies and all other headers stay behind, except for the client address and user agent, from
 * which PostHog derives its daily anonymous visitor hash.
 *
 * @param event - The incoming {@link H3Event}.
 * @param key - Project token; the relay answers 404 without one.
 * @param fetcher - Optional `fetch` override, used in tests.
 * @returns PostHog's status as a `Response` without body.
 */
export async function relayEvents(event: H3Event, key: string, fetcher = globalThis.fetch) {
  const requestId = safeRequestId(event.context.requestId);
  const url = getRequestURL(event);
  if (!key) {
    throw publicError(404, requestId);
  }
  const body = await readLimited(event, maxEventBytes);
  if (!body) {
    throw publicError(413, requestId);
  }
  const address = getHeader(event, "x-forwarded-for") ?? event.node.req.socket?.remoteAddress;
  const headers = {
    "Content-Type": getHeader(event, "content-type") ?? "application/json",
    "User-Agent": getHeader(event, "user-agent") ?? "",
    ...(address ? { "X-Forwarded-For": address } : {}),
  };
  try {
    const response = await fetcher(`${posthogHost}/e/${url.search}`, {
      method: "POST",
      headers,
      body: new Uint8Array(body),
      redirect: "error",
      signal: AbortSignal.timeout(relayTimeoutMs),
    });
    await response.body?.cancel();
    // Pass 200 on as it is: posthog-js treats any other success status as a failure and resends.
    return new Response(null, { status: response.status });
  } catch {
    throw publicError(503, requestId);
  }
}

/**
 * Reports an unexpected server error to PostHog. Errors raised on purpose with a status, such as
 * the proxy's public errors, are not reported. Only method, pathname and request ID go along.
 *
 * @param client - The `posthog-node` client.
 * @param error - The error passed to Nitro's `error` hook.
 * @param event - The request that failed, if any.
 */
export function reportError(
  client: Pick<PostHog, "captureException">,
  error: Error,
  event?: H3Event,
) {
  if (isError(error) && !error.unhandled) {
    return;
  }
  const request = event && {
    method: event.method,
    path: getRequestURL(event).pathname,
    requestId: safeRequestId(event.context.requestId),
  };
  client.captureException(isError(error) && error.cause ? error.cause : error, {
    distinctId: "web",
    properties: { service: "web", ...request },
    options: { process_person_profile: false },
  });
}
