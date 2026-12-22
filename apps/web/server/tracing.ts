import {
  defaultTextMapGetter,
  defaultTextMapSetter,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { detectResources, envDetector } from "@opentelemetry/resources";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { getHeader, getRequestURL, type H3Event } from "h3";

const propagator = new W3CTraceContextPropagator();
const uuid = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/**
 * Exports spans as configured by the standard `OTEL_*` variables. Off unless
 * `OTEL_EXPORTER_OTLP_ENDPOINT` is set; `OTEL_SDK_DISABLED=true` turns it off regardless.
 *
 * @param env - Process environment.
 * @returns A function that flushes pending spans, or `undefined` when tracing is off.
 */
export function setupTracing(env: NodeJS.ProcessEnv) {
  if (env.OTEL_SDK_DISABLED === "true" || !env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    return undefined;
  }
  const provider = new TracerProvider({
    resource: detectResources({ detectors: [envDetector] }),
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
  });
  trace.setGlobalTracerProvider(provider);
  return () => provider.shutdown();
}

/** The span of one proxied request, with the headers that continue its trace in the API. */
export interface RequestSpan {
  headers: Record<string, string>;
  fail: (error: unknown) => void;
  end: () => void;
}

/**
 * Starts the server span of an `/api/*` request, continuing a valid incoming `traceparent`. IDs in
 * the path are replaced in the span name; the query string can carry search text and is left out.
 * Without {@link setupTracing} nothing is recorded and an incoming `traceparent` just passes on.
 *
 * @param event - The incoming {@link H3Event}.
 * @param requestId - Correlation ID, set as `request.id` like in the API.
 * @returns The {@link RequestSpan}; call `end` once.
 */
export function startRequestSpan(event: H3Event, requestId: string): RequestSpan {
  const route = getRequestURL(event).pathname.replaceAll(uuid, "{gameId}");
  const parent = propagator.extract(
    ROOT_CONTEXT,
    { traceparent: getHeader(event, "traceparent") },
    defaultTextMapGetter,
  );
  const span = trace.getTracer("web").startSpan(
    `${event.method} ${route}`,
    {
      kind: SpanKind.SERVER,
      attributes: {
        "http.request.method": event.method,
        "http.route": route,
        "request.id": requestId,
      },
    },
    parent,
  );
  const headers: Record<string, string> = {};
  propagator.inject(trace.setSpan(parent, span), headers, defaultTextMapSetter);
  return {
    headers,
    fail(error) {
      const status =
        error instanceof Error && "statusCode" in error ? Number(error.statusCode) : 500;
      span.setAttribute("http.response.status_code", status);
      if (status >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
    },
    end: () => span.end(),
  };
}
