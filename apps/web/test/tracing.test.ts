import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { createApp, defineEventHandler, toWebHandler } from "h3";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { publicError } from "../server/proxy";
import { setupTracing, startRequestSpan } from "../server/tracing";

const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";

afterEach(() => {
  trace.disable();
  vi.unstubAllEnvs();
});

/** Runs one request through a span and returns the headers for the API. */
async function request(path: string, headers: Record<string, string> = {}, error?: Error) {
  let upstream: Record<string, string> = {};
  const app = createApp().use(
    defineEventHandler((event) => {
      const span = startRequestSpan(event, "request_test");
      upstream = span.headers;
      if (error) {
        span.fail(error);
      }
      span.end();
      return "ok";
    }),
  );
  await toWebHandler(app)(new Request(`https://app.example${path}`, { headers }));
  return upstream;
}

describe("request spans", () => {
  it("continue the browser's trace and pass it to the API", async () => {
    const exporter = new InMemorySpanExporter();
    trace.setGlobalTracerProvider(
      new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] }),
    );
    const headers = await request(`/api/games/${randomUUID()}?query=private`, {
      traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
    });
    await request("/api/library", {}, publicError(503, "request_test"));

    const [detail, failed] = exporter.getFinishedSpans();
    expect(detail).toMatchObject({
      name: "GET /api/games/{gameId}",
      attributes: { "http.route": "/api/games/{gameId}", "request.id": "request_test" },
    });
    expect(detail!.spanContext().traceId).toBe(traceId);
    expect(headers.traceparent).toBe(`00-${traceId}-${detail!.spanContext().spanId}-01`);
    expect(failed).toMatchObject({
      attributes: { "http.response.status_code": 503 },
      status: { code: SpanStatusCode.ERROR },
    });
  });

  it("add no trace context when tracing is off", async () => {
    expect(await request("/api/library")).toEqual({});
  });
});

describe("setup", () => {
  it("stays off without an endpoint or when disabled", () => {
    expect(setupTracing({})).toBeUndefined();
    expect(
      setupTracing({ OTEL_SDK_DISABLED: "true", OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel" }),
    ).toBeUndefined();
  });

  it("flushes spans to the configured endpoint on shutdown", async () => {
    const requests: { url?: string; authorization?: string; body: string }[] = [];
    const server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        requests.push({
          url: incoming.url,
          authorization: incoming.headers.authorization,
          body: Buffer.concat(chunks).toString("latin1"),
        });
        response.end();
      });
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", `http://127.0.0.1:${port}/i`);
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "Authorization=Bearer%20phc_test");
    vi.stubEnv("OTEL_SERVICE_NAME", "web");
    try {
      const shutdown = setupTracing(process.env);
      await request("/api/library");
      await shutdown?.();
    } finally {
      server.close();
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ url: "/i/v1/traces", authorization: "Bearer phc_test" });
    expect(requests[0]!.body).toContain("GET /api/library");
    expect(requests[0]!.body).toContain("service.name");
  });
});
