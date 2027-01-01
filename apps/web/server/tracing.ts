import { deployment } from "#shared/deployment";
import {
  defaultTextMapGetter,
  defaultTextMapSetter,
  logs,
  metrics,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Context,
} from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { getHeader, getRequestURL, type H3Event } from "h3";
import { chartIds } from "#shared/catalog";
import { withoutShareId } from "#shared/lists";

const propagator = new W3CTraceContextPropagator();
const uuid = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
/** Pages and own endpoints by route. Any other path could hold anything and stays out of metrics. */
const knownRoutes = new Set([
  "/",
  "/account",
  "/api/account",
  "/dashboard",
  "/datenschutz",
  "/diary",
  "/diary/stats",
  "/games/{gameId}",
  "/library",
  "/lists",
  "/lists/{gameId}",
  "/next-game",
  "/shared/{shareId}",
  "/sign-in",
  "/sign-up",
  ...chartIds.map((chart) => `/charts/${chart}`),
]);
/** Paths without telemetry: liveness probes, build assets and the analytics relay. */
export const withoutTelemetry = /^\/(?:api\/health(?:\/|$)|_nuxt\/|ingest\/|favicon\.svg$)/;

/**
 * Exports spans, logs and metrics as configured by the standard `OTEL_*` variables. Off unless
 * `OTEL_EXPORTER_OTLP_ENDPOINT` is set; `OTEL_SDK_DISABLED=true` turns it off regardless, and
 * `OTEL_METRICS_EXPORTER=none` only the metrics.
 *
 * @param env - Process environment.
 * @returns A function that flushes pending data, or `undefined` when the export is off.
 */
export function setupTelemetry(env: NodeJS.ProcessEnv) {
  if (env.OTEL_SDK_DISABLED === "true" || !env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    return undefined;
  }
  const resource = resourceFromAttributes(deployment(env)).merge(
    detectResources({ detectors: [envDetector] }),
  );
  const spans = new TracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
  });
  const records = new LoggerProvider({
    resource,
    processors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
  });
  const meters = new MeterProvider({
    resource,
    readers:
      env.OTEL_METRICS_EXPORTER === "none"
        ? []
        : [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
  });
  trace.setGlobalTracerProvider(spans);
  metrics.setGlobalMeterProvider(meters);
  logs.setGlobalLoggerProvider(records);
  return async () => {
    await Promise.all([spans.shutdown(), records.shutdown(), meters.shutdown()]);
  };
}

/** The duration of all requests in seconds, with the buckets OpenTelemetry recommends for HTTP. */
function requestDuration() {
  return metrics.getMeter("web").createHistogram("http.server.request.duration", {
    unit: "s",
    description: "Duration of HTTP server requests.",
    advice: {
      explicitBucketBoundaries: [
        0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
      ],
    },
  });
}

/**
 * Records the server span and the duration of a request until its response is done, continuing a
 * valid incoming `traceparent`. IDs in the path are replaced in the span name; the query string can carry search
 * text and is left out. Requests that a page makes to its own server while rendering become child
 * spans, because Nuxt forwards the headers of the page request to them.
 * Without {@link setupTelemetry} nothing is recorded.
 *
 * @param event - The incoming {@link H3Event}.
 */
export function traceRequest(event: H3Event) {
  const path = getRequestURL(event).pathname;
  if (withoutTelemetry.test(path)) {
    return;
  }
  const route = withoutShareId(path).replaceAll(uuid, "{gameId}");
  const parent = traceContext(event);
  const span = trace.getTracer("web").startSpan(
    `${event.method} ${route}`,
    {
      kind: SpanKind.SERVER,
      attributes: { "http.request.method": event.method, "http.route": route },
    },
    parent,
  );
  if (span.isRecording()) {
    event.context.trace = trace.setSpan(parent, span);
    Object.assign(event.node.req.headers, traceHeaders(event));
  }
  const { res } = event.node;
  const startedAt = performance.now();
  const end = () => {
    res.off("finish", end);
    res.off("close", end);
    const status = res.statusCode;
    span.setAttribute("http.response.status_code", status);
    if (typeof event.context.requestId === "string") {
      span.setAttribute("request.id", event.context.requestId);
    }
    if (status >= 500) {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
    span.end();
    requestDuration().record((performance.now() - startedAt) / 1000, {
      "http.request.method": event.method,
      "http.response.status_code": status,
      // Each path that is no route would become a time series of its own.
      ...(event.context.apiRoute || knownRoutes.has(route) ? { "http.route": route } : {}),
    });
  };
  res.once("finish", end);
  res.once("close", end);
}

/** The trace of a request: its own span, or a valid incoming `traceparent` when tracing is off. */
export function traceContext(event: H3Event): Context {
  return (
    event.context.trace ??
    propagator.extract(
      ROOT_CONTEXT,
      { traceparent: getHeader(event, "traceparent") },
      defaultTextMapGetter,
    )
  );
}

/** The headers that continue the trace of a request in another service. */
export function traceHeaders(event: H3Event) {
  const headers: Record<string, string> = {};
  propagator.inject(traceContext(event), headers, defaultTextMapSetter);
  return headers;
}

/** The trace ID of a request, or `undefined` when it belongs to no trace. */
export function traceId(event: H3Event) {
  return trace.getSpanContext(traceContext(event))?.traceId;
}
