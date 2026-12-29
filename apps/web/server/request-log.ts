import { getRequestURL, type H3Event } from "h3";
import { withoutShareId } from "#shared/lists";
import { log } from "./log";
import { withoutTelemetry } from "./tracing";

/**
 * Writes one entry such as `GET /library 200` with request ID, method, path, status and duration once the
 * response is finished, including error responses. Only the pathname is logged: the query string
 * can carry search text. Requests the client abandons before the response finishes are not logged.
 */
export function logRequest(event: H3Event) {
  const path = getRequestURL(event).pathname;
  if (withoutTelemetry.test(path)) {
    return;
  }
  const loggedPath = withoutShareId(path);
  const startedAt = performance.now();
  event.node.res.once("finish", () => {
    const status = event.node.res.statusCode;
    log(event, "INFO", `${event.method} ${loggedPath} ${status}`, {
      method: event.method,
      path: loggedPath,
      status,
      durationMs: Math.round(performance.now() - startedAt),
    });
  });
}
