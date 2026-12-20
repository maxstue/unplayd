import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp, createError, defineEventHandler, toNodeListener } from "h3";
import requestId from "../server/middleware/request-id";
import { logRequest } from "../server/request-log";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("request log", () => {
  async function serve(path: string, headers: Record<string, string> = {}) {
    const app = createApp({ onRequest: logRequest })
      .use(requestId)
      .use(
        "/api/health",
        defineEventHandler(() => ({ status: "ok" })),
      )
      .use(
        "/api/games",
        defineEventHandler(() => {
          throw createError({ statusCode: 503 });
        }),
      );
    const server = createServer(toNodeListener(app)).listen(0);
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    try {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
      await response.arrayBuffer();
      return response;
    } finally {
      server.close();
    }
  }

  it("writes one entry per request, also for errors, without query or headers", async () => {
    await serve("/api/games?q=private+search", {
      "X-Request-ID": "request_log",
      Authorization: "Bearer private-token",
    });
    await vi.waitFor(() => expect(console.log).toHaveBeenCalledOnce());
    const line = String(vi.mocked(console.log).mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      level: "INFO",
      msg: "request completed",
      requestId: "request_log",
      method: "GET",
      path: "/api/games",
      status: 503,
      durationMs: expect.any(Number),
    });
    expect(line).not.toContain("private");
  });

  it("skips liveness probes", async () => {
    const response = await serve("/api/health");
    expect(response.status).toBe(200);
    expect(console.log).not.toHaveBeenCalled();
  });
});
