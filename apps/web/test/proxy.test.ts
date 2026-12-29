import { randomUUID } from "node:crypto";
import { createApp, createRouter, defineEventHandler, getHeader, toWebHandler } from "h3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { proxyApi, validateApiConfig } from "../server/proxy";
import requestId from "../server/middleware/request-id";

const config = { appOrigin: "https://app.example", apiUrl: "http://api:8445", apiTimeoutMs: 1000 };
const tokens = { alice: randomUUID(), bob: randomUUID() };
const gameId = randomUUID();
const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;

function app(timeoutMs = config.apiTimeoutMs) {
  const router = createRouter().use(
    "/api/**",
    defineEventHandler((event) => proxyApi(event, { ...config, apiTimeoutMs: timeoutMs }, fetcher)),
  );
  return toWebHandler(
    createApp()
      .use(requestId)
      .use(
        defineEventHandler((event) => {
          const user = getHeader(event, "x-test-session") ?? "alice";
          const token = user === "token-hangs" ? new Promise<string>(() => {}) : null;
          Object.assign(event.context, {
            auth: () =>
              user === "none"
                ? undefined
                : {
                    isAuthenticated: true,
                    userId: `user_${user}`,
                    sessionId: `sess_${user}`,
                    getToken: () => token ?? Promise.resolve(tokens[user as "alice"] ?? null),
                  },
          });
        }),
      )
      .use(router),
  );
}

function send(
  path: string,
  init: { method?: string; body?: string; headers?: Record<string, string> } = {},
  timeoutMs?: number,
  signal?: AbortSignal,
) {
  return app(timeoutMs)(
    new Request(config.appOrigin + path, {
      method: init.method ?? "GET",
      headers: {
        Origin: config.appOrigin,
        "X-Request-ID": "request_test",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...init.headers,
      },
      body: init.body,
      signal,
    }),
  );
}

/** The single request the proxy sent upstream. */
function upstream() {
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0]!;
  return { url: String(url), init: init!, headers: new Headers(init!.headers) };
}

/** How Node's fetch reports a connection that failed. */
function connectionError(code: string) {
  return new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
}

/** Parsed log lines of one console method. */
function logged(method: "log" | "warn") {
  return vi.mocked(console[method]).mock.calls.map(([line]) => JSON.parse(String(line)));
}

beforeEach(() => {
  fetcher = vi.fn<typeof fetch>();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("forwarding", () => {
  it("forwards a read with its query, the session token, the request ID and a valid traceparent", async () => {
    fetcher.mockResolvedValue(Response.json({ items: [], nextCursor: null }));
    const response = await send("/api/library?status=backlog&limit=24", {
      headers: { traceparent },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ items: [], nextCursor: null });
    const { url, init, headers } = upstream();
    expect(url).toBe(`${config.apiUrl}/library?status=backlog&limit=24`);
    expect(init).toMatchObject({ method: "GET", redirect: "error", body: undefined });
    expect(Object.fromEntries(headers)).toEqual({
      accept: "application/json",
      authorization: `Bearer ${tokens.alice}`,
      "x-request-id": "request_test",
      traceparent,
    });
    expect(logged("log")).toEqual([]);
  });

  it.each([
    "00-00000000000000000000000000000000-00f067aa0ba902b7-01",
    "not-a-trace",
    "x".repeat(60),
  ])("drops the invalid traceparent %s", async (value) => {
    fetcher.mockResolvedValue(Response.json({}));
    await send("/api/me", { headers: { traceparent: value } });
    expect(upstream().headers.has("traceparent")).toBe(false);
  });

  it("forwards a JSON body and the API's status", async () => {
    const entry = { id: randomUUID(), gameId };
    fetcher.mockResolvedValue(Response.json(entry, { status: 201 }));
    const body = JSON.stringify({ gameId, ownership: "owned", platformId: null });
    const response = await send("/api/library", { method: "POST", body });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(entry);
    const { init, headers } = upstream();
    expect(init).toMatchObject({ method: "POST", body });
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("forwards PATCH and answers DELETE with 204", async () => {
    fetcher.mockResolvedValueOnce(Response.json({ gameId, favorite: true }));
    const patch = await send(`/api/library/${gameId}`, {
      method: "PATCH",
      body: JSON.stringify({ favorite: true }),
    });
    expect(patch.status).toBe(200);
    expect(fetcher.mock.calls[0]![0]).toBe(`${config.apiUrl}/library/${gameId}`);

    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const remove = await send(`/api/library/${gameId}`, { method: "DELETE" });
    expect(remove.status).toBe(204);
    expect(await remove.text()).toBe("");
    expect(fetcher.mock.calls[1]![1]).toMatchObject({ method: "DELETE", body: undefined });
  });

  it("forwards reading, logging and removing library events", async () => {
    fetcher.mockImplementation(async () => Response.json({ items: [] }));
    const body = JSON.stringify({ gameId, note: null });
    await send(`/api/library/events?gameId=${gameId}`);
    await send("/api/library/events", { method: "POST", body });
    await send(`/api/library/events/${gameId}`, { method: "DELETE" });
    expect(fetcher.mock.calls.map(([url, init]) => [init!.method, url])).toEqual([
      ["GET", `${config.apiUrl}/library/events?gameId=${gameId}`],
      ["POST", `${config.apiUrl}/library/events`],
      ["DELETE", `${config.apiUrl}/library/events/${gameId}`],
    ]);
  });

  it("sends each request with its own session's token", async () => {
    fetcher.mockImplementation(async () => Response.json({}));
    await Promise.all([
      send("/api/me", { headers: { "X-Request-ID": "request_alice" } }),
      send("/api/me", { headers: { "X-Request-ID": "request_bob", "x-test-session": "bob" } }),
    ]);
    const sent = fetcher.mock.calls.map(([, init]) => {
      const headers = new Headers(init!.headers);
      return [headers.get("authorization"), headers.get("x-request-id")];
    });
    expect(sent).toEqual(
      expect.arrayContaining([
        [`Bearer ${tokens.alice}`, "request_alice"],
        [`Bearer ${tokens.bob}`, "request_bob"],
      ]),
    );
  });
});

describe("shared lists", () => {
  const path = `/shared-lists/${randomUUID()}`;
  it("can be read without a session", async () => {
    fetcher.mockResolvedValue(Response.json({ name: "Top 10" }));
    const response = await send(`/api${path}`, { headers: { "x-test-session": "none" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(upstream().url).toBe(config.apiUrl + path);
    expect(upstream().headers.has("authorization")).toBe(false);
  });

  it("carry the reader's token for their own progress", async () => {
    fetcher.mockResolvedValue(Response.json({ name: "Top 10" }));
    await send(`/api${path}`);
    expect(upstream().headers.get("authorization")).toBe(`Bearer ${tokens.alice}`);
  });

  it("open nothing else without a session", async () => {
    for (const [other, method] of [
      [path, "DELETE"],
      [`${path}/games`, "GET"],
      ["/shared-lists", "GET"],
      ["/lists", "GET"],
      [`/lists/${randomUUID()}`, "GET"],
    ] as const) {
      const response = await send(`/api${other}`, {
        method,
        headers: { "x-test-session": "none" },
      });
      expect(response.status).toBe(401);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("stay out of the logs with their secret", async () => {
    fetcher.mockResolvedValue(new Response("", { status: 503 }));
    await send(`/api${path}`, {}, 50);
    const logs = JSON.stringify([...logged("log"), ...logged("warn")]);
    expect(logs).toContain("/api/shared-lists/{shareId}");
    expect(logs).not.toContain(path);
  });
});

describe("guards", () => {
  it("requires a session", async () => {
    const response = await send("/api/me", { headers: { "x-test-session": "none" } });
    expect(response.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("answers 401 when the session has no token", async () => {
    const response = await send("/api/me", { headers: { "x-test-session": "no-token" } });
    expect(response.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([
    { Origin: "https://evil.example" },
    { Origin: config.appOrigin, "Sec-Fetch-Site": "cross-site" },
  ])("rejects a foreign mutation %o", async (headers) => {
    const response = await send(`/api/library/${gameId}`, { method: "DELETE", headers });
    expect(response.status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    "/api/health/ready",
    "/api/games/batch",
    "/api/games/not-a-uuid",
    "/api/library/events/not-a-uuid",
    `/api/library/${gameId}/status`,
    "/api/library/..%2Fme",
    "/api/library%2Foverview",
    "/api/favorites",
  ])("answers 404 for the unknown route %s", async (path) => {
    const response = await send(path);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      data: { error: { code: "not_found", requestId: "request_test" } },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("answers 405 with Allow for a method the route does not support", async () => {
    const response = await send("/api/library/overview", { method: "DELETE" });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { name: "a non-JSON body", body: "status=playing", type: "text/plain", status: 400 },
    { name: "an empty body", body: "", type: "application/json", status: 400 },
    {
      name: "a body over 64 KiB",
      body: JSON.stringify({ note: "x".repeat(70_000) }),
      type: "application/json",
      status: 413,
    },
  ])("rejects $name", async ({ body, type, status }) => {
    const response = await send(`/api/library/${gameId}`, {
      method: "PATCH",
      body,
      headers: { "Content-Type": type },
    });
    expect(response.status).toBe(status);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects a body over 64 KiB of unknown length before it ends", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Never closed: only a limit enforced while reading can answer.
        controller.enqueue(new Uint8Array(40_000));
        controller.enqueue(new Uint8Array(40_000));
      },
    });
    const init: RequestInit & { duplex: "half" } = {
      method: "PATCH",
      headers: { Origin: config.appOrigin, "Content-Type": "application/json" },
      body,
      duplex: "half",
    };
    const response = await app()(new Request(`${config.appOrigin}/api/library/${gameId}`, init));
    expect(response.status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects an overlong query", async () => {
    const response = await send(`/api/games?query=${"a".repeat(2100)}`);
    expect(response.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("upstream failures", () => {
  it.each([400, 401, 404, 409])("passes the API's %i error body on", async (status) => {
    const error = { error: { code: "conflict", message: "Already tracked.", requestId: "x" } };
    fetcher.mockResolvedValue(Response.json(error, { status }));
    const response = await send("/api/me");
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: error });
    expect(logged("warn")).toEqual([]);
  });

  it("passes a pending search's Retry-After on", async () => {
    const error = { error: { code: "unavailable", message: "Loading.", requestId: "x" } };
    fetcher.mockResolvedValue(
      Response.json(error, { status: 503, headers: { "Retry-After": "1" } }),
    );
    const response = await send("/api/games?query=zelda");
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("1");
  });

  it.each([
    { status: 500, body: { error: { code: "internal_error", message: "private detail" } } },
    { status: 403, body: { error: { code: "forbidden", message: "private detail" } } },
    { status: 404, body: { private: "detail" } },
    { status: 502, body: { private: "detail" } },
  ])("hides an unexpected $status response behind a 503", async ({ status, body }) => {
    fetcher.mockResolvedValue(Response.json(body, { status }));
    const response = await send("/api/me");
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).not.toContain("private detail");
    expect(text).toContain("request_test");
    expect(logged("warn")).toEqual([
      expect.objectContaining({
        level: "WARN",
        msg: `API call failed: GET /api/me ${status}`,
        requestId: "request_test",
        outcome: "http",
        status,
        durationMs: expect.any(Number),
      }),
    ]);
  });

  it("answers 503 for an invalid JSON success body", async () => {
    fetcher.mockResolvedValue(new Response("<html>", { status: 200 }));
    const response = await send("/api/me");
    expect(response.status).toBe(503);
    expect(logged("warn")).toEqual([expect.objectContaining({ outcome: "parsing", status: 200 })]);
  });

  it("logs a transport failure without its private message", async () => {
    fetcher.mockRejectedValue(new Error("connect ECONNREFUSED http://api:8445/?token=secret"));
    const response = await send("/api/me?query=private");
    expect(response.status).toBe(503);
    expect(logged("warn")).toEqual([
      expect.objectContaining({ outcome: "transport", status: null }),
    ]);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(/secret|private/);
  });

  it.each([
    { method: "GET", code: "ECONNREFUSED" },
    { method: "GET", code: "ECONNRESET" },
    { method: "POST", code: "ECONNREFUSED" },
  ])("repeats a $method call after $code until the API is awake", async ({ method, code }) => {
    fetcher
      .mockRejectedValueOnce(connectionError(code))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const response = await send("/api/library", {
      method,
      body: method === "POST" ? "{}" : undefined,
    });
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]).toEqual(fetcher.mock.calls[0]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("does not repeat a write that may have reached the API", async () => {
    fetcher.mockRejectedValue(connectionError("ECONNRESET"));
    const response = await send("/api/library", { method: "POST", body: "{}" });
    expect(response.status).toBe(503);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("gives up on an API that stays away at the timeout and logs it once", async () => {
    fetcher.mockRejectedValue(connectionError("ECONNREFUSED"));
    const response = await send("/api/me", {}, 300);
    expect(response.status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(logged("warn")).toEqual([expect.objectContaining({ outcome: "transport" })]);
  });

  it("bounds the API call by the timeout", async () => {
    fetcher.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), {
            once: true,
          });
        }),
    );
    const response = await send("/api/me", {}, 20);
    expect(response.status).toBe(503);
    expect(logged("warn")).toEqual([expect.objectContaining({ outcome: "timeout" })]);
  });

  it("bounds a hanging session token by the timeout", async () => {
    const response = await send("/api/me", { headers: { "x-test-session": "token-hangs" } }, 20);
    expect(response.status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("cancels the API call when the browser leaves, without logging a failure", async () => {
    const controller = new AbortController();
    let started!: () => void;
    const start = new Promise<void>((resolve) => {
      started = resolve;
    });
    fetcher.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          started();
          init!.signal!.addEventListener("abort", () => reject(new Error("disconnect")), {
            once: true,
          });
        }),
    );
    const pending = send("/api/me", {}, undefined, controller.signal);
    await start;
    controller.abort();
    expect((await pending).status).toBe(503);
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe("validateApiConfig", () => {
  it("accepts an origin and normalizes the timeout", () => {
    expect(validateApiConfig({ ...config, apiTimeoutMs: "2500" })).toMatchObject({
      apiUrl: "http://api:8445",
      apiTimeoutMs: 2500,
    });
  });

  it.each([
    { apiUrl: "not-a-url" },
    { apiUrl: "ftp://api:8445" },
    { apiUrl: `https://${randomUUID()}@api.example` },
    { apiUrl: "https://api.example/path" },
    { apiUrl: "https://api.example?secret=value" },
    { apiTimeoutMs: 0 },
    { apiTimeoutMs: 30_001 },
    { apiTimeoutMs: "soon" },
  ])("rejects %o without echoing the value", (change) => {
    expect(() => validateApiConfig({ ...config, ...change })).toThrow(/^NUXT_API_/);
  });
});
