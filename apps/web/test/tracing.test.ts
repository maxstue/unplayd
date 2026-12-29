import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { logs, metrics, SpanStatusCode, trace } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { createApp, createError, defineEventHandler, toNodeListener } from "h3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { log } from "../server/log";
import requestId from "../server/middleware/request-id";
import { setupTelemetry, traceHeaders, traceRequest } from "../server/tracing";

const incomingTrace = "4bf92f3577b34da6a3ce929d0e0e4736";
const traceparent = `00-${incomingTrace}-00f067aa0ba902b7-01`;

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  trace.disable();
  logs.disable();
  metrics.disable();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Serves `listener` on a free port while `use` runs. */
async function serving<T>(listener: RequestListener, use: (origin: string) => Promise<T>) {
  const server = createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

/** Runs one request through the app's hooks and returns the headers for the API. */
async function request(path: string, headers: Record<string, string> = {}, status = 200) {
  let upstream: Record<string, string> = {};
  const app = createApp({ onRequest: traceRequest })
    .use(requestId)
    .use(
      defineEventHandler((event) => {
        upstream = traceHeaders(event);
        // As the proxy does for its routes.
        event.context.apiRoute = event.path.endsWith("?apiRoute");
        log(event, "WARN", "handled", { status, missing: null });
        if (status !== 200) {
          throw createError({ statusCode: status });
        }
        return "ok";
      }),
    );
  await serving(toNodeListener(app), async (origin) => {
    const response = await fetch(origin + path, { headers });
    await response.arrayBuffer();
  });
  return upstream;
}

function recordSpans() {
  const exporter = new InMemorySpanExporter();
  trace.setGlobalTracerProvider(
    new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] }),
  );
  return exporter;
}

describe("request spans", () => {
  it("continue the browser's trace and pass it to the API", async () => {
    const exporter = recordSpans();
    const headers = await request(`/api/games/${randomUUID()}?query=private`, {
      traceparent,
      "X-Request-ID": "request_test",
    });
    await vi.waitFor(() => expect(exporter.getFinishedSpans()).toHaveLength(1));
    const [span] = exporter.getFinishedSpans();
    expect(span).toMatchObject({
      name: "GET /api/games/{gameId}",
      attributes: {
        "http.route": "/api/games/{gameId}",
        "http.response.status_code": 200,
        "request.id": "request_test",
      },
    });
    expect(JSON.stringify(span!.attributes)).not.toContain("private");
    expect(span!.spanContext().traceId).toBe(incomingTrace);
    expect(headers.traceparent).toBe(`00-${incomingTrace}-${span!.spanContext().spanId}-01`);
  });

  it("mark server errors and link the log line to the trace", async () => {
    const exporter = recordSpans();
    await request("/library", {}, 503);
    await vi.waitFor(() => expect(exporter.getFinishedSpans()).toHaveLength(1));
    const [span] = exporter.getFinishedSpans();
    expect(span).toMatchObject({
      attributes: { "http.response.status_code": 503 },
      status: { code: SpanStatusCode.ERROR },
    });
    const line = vi
      .mocked(console.warn)
      .mock.calls.find(([text]) => String(text).includes("handled"));
    expect(JSON.parse(String(line?.[0])).traceId).toBe(span!.spanContext().traceId);
  });

  it("skip probes, assets and the analytics relay", async () => {
    const exporter = recordSpans();
    for (const path of ["/api/health", "/_nuxt/entry.js", "/ingest/e/"]) {
      await request(path);
    }
    expect(exporter.getFinishedSpans()).toEqual([]);
  });

  it("only pass a valid incoming trace on when tracing is off", async () => {
    expect(await request("/api/library")).toEqual({});
    expect(await request("/api/library", { traceparent })).toEqual({ traceparent });
  });
});

describe("request metrics", () => {
  function recordMetrics() {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.DELTA);
    const reader = new PeriodicExportingMetricReader({ exporter });
    metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
    /** The attributes of the new data points, one list per export. */
    return async () => {
      await reader.forceFlush();
      const exports = exporter
        .getMetrics()
        .map(({ scopeMetrics }) =>
          scopeMetrics
            .flatMap((scope) => scope.metrics)
            .flatMap(({ dataPoints }) => dataPoints.map(({ attributes }) => attributes)),
        );
      exporter.reset();
      return exports;
    };
  }

  it("count requests whose trace is not sampled and send nothing while idle", async () => {
    recordSpans();
    const collect = recordMetrics();
    await request(`/games/${randomUUID()}`, { traceparent: traceparent.replace(/01$/, "00") });
    await vi.waitFor(async () =>
      expect(await collect()).toEqual([
        [
          {
            "http.request.method": "GET",
            "http.response.status_code": 200,
            "http.route": "/games/{gameId}",
          },
        ],
      ]),
    );
    expect(await collect()).toEqual([]);
  });

  it.each([
    ["/api/anything", 403],
    ["/games/anything", 302],
    ["/anything", 503],
  ])("leave out the unknown path %s", async (path, status) => {
    const collect = recordMetrics();
    await request(path, {}, status);
    await vi.waitFor(async () =>
      expect(await collect()).toEqual([
        [{ "http.request.method": "GET", "http.response.status_code": status }],
      ]),
    );
  });

  it("know every page and the API routes the proxy accepts", async () => {
    const pages = readdirSync("app/pages", { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".vue"))
      .map((file) =>
        `/${file.slice(0, -".vue".length)}`
          .replace(/\/?index$/, "")
          .replace(/\[(game|list|share)Id\]/, randomUUID())
          .replace("[chart]", "recent"),
      );
    const collect = recordMetrics();
    for (const path of [...pages, "/api/library?apiRoute"]) {
      await request(path || "/");
    }
    await vi.waitFor(async () => {
      const routes = (await collect()).flat().map((attributes) => attributes["http.route"]);
      expect(routes).toHaveLength(pages.length + 1);
      expect(routes).not.toContain(undefined);
    });
  });
});

describe("setup", () => {
  it("stays off without an endpoint or when disabled", () => {
    expect(setupTelemetry({})).toBeUndefined();
    expect(
      setupTelemetry({ OTEL_SDK_DISABLED: "true", OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel" }),
    ).toBeUndefined();
  });

  it("leaves only the metrics out with OTEL_METRICS_EXPORTER=none", async () => {
    const urls: (string | undefined)[] = [];
    await serving(
      (incoming, response) => {
        urls.push(incoming.url);
        incoming.resume().on("end", () => response.end());
      },
      async (origin) => {
        vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", origin);
        vi.stubEnv("OTEL_METRICS_EXPORTER", "none");
        const shutdown = setupTelemetry(process.env);
        await request("/library");
        await shutdown?.();
      },
    );
    expect(urls.sort()).toEqual(["/v1/logs", "/v1/traces"]);
  });

  it("flushes spans, logs and metrics without private values to the endpoint on shutdown", async () => {
    const exports: { url?: string; authorization?: string; body: Buffer }[] = [];
    const collect: RequestListener = (incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        exports.push({
          url: incoming.url,
          authorization: incoming.headers.authorization,
          body: Buffer.concat(chunks),
        });
        response.end();
      });
    };
    await serving(collect, async (origin) => {
      vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", `${origin}/i`);
      vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "Authorization=Bearer%20phc_test");
      vi.stubEnv("OTEL_SERVICE_NAME", "web");
      const shutdown = setupTelemetry(process.env);
      await request("/library?query=private", {
        traceparent,
        Authorization: "Bearer private-token",
        "User-Agent": "private agent",
        "X-Request-ID": "request_test",
      });
      await shutdown?.();
    });
    expect(exports.map(({ url }) => url).sort()).toEqual([
      "/i/v1/logs",
      "/i/v1/metrics",
      "/i/v1/traces",
    ]);
    const metric = exports.find(({ url }) => url === "/i/v1/metrics")!;
    expect(metric.body.includes("http.server.request.duration")).toBe(true);
    expect(metric.body.includes("/library")).toBe(true);
    for (const { url, authorization, body } of exports) {
      expect(authorization).toBe("Bearer phc_test");
      expect(body.includes("service.name")).toBe(true);
      expect(body.includes("private")).toBe(false);
      if (url !== "/i/v1/metrics") {
        expect(body.includes(url === "/i/v1/logs" ? "handled" : "GET /library")).toBe(true);
        expect(body.includes("request_test")).toBe(true);
        expect(body.includes(Buffer.from(incomingTrace, "hex"))).toBe(true);
      }
    }
  });
});
