import { deployment } from "#shared/deployment";
import { logs, SeverityNumber } from "@opentelemetry/api";
import type { H3Event } from "h3";
import { traceContext, traceId } from "./tracing";

type Level = "INFO" | "WARN" | "ERROR";
type Field = string | number | boolean | null;

/**
 * Writes one flat JSON line in the shape of the Go API: `time`, `level`, `msg`, then `fields`,
 * `requestId` and `traceId`. The same entry goes to the OTLP export when `setupTelemetry` turned
 * it on. Callers pass only safe values: never tokens, headers, query strings or bodies.
 *
 * @param event - The request the entry belongs to; links it to the request's trace.
 * @param level - INFO goes to stdout, WARN and ERROR to stderr.
 * @param msg - Short text that says what happened, e.g. `GET /library 200`.
 * @param fields - Flat, typed fields such as `status` or `durationMs`.
 */
export function log(event: H3Event, level: Level, msg: string, fields: Record<string, Field> = {}) {
  const attributes = { requestId: safeRequestId(event.context.requestId), ...fields };
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    msg,
    ...deployment(process.env),
    ...attributes,
    traceId: traceId(event),
  });
  if (level === "INFO") {
    console.log(line);
  } else {
    console.warn(line);
  }
  logs.getLogger("web").emit({
    severityNumber: SeverityNumber[level],
    severityText: level,
    body: msg,
    attributes: Object.fromEntries(
      Object.entries(attributes).filter(([, value]) => value !== null),
    ),
    context: traceContext(event),
  });
}

/** Returns `id` when it is a valid correlation ID and `unknown` otherwise, so logs never echo raw input. */
export function safeRequestId(id: unknown) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : "unknown";
}
