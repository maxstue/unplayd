import { diagnosticError, diagnosticProperties } from "../shared/exceptions";
import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createApp, createError, createEvent, defineEventHandler, toWebHandler } from "h3";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { analyticsConfig, removePrivateText } from "../app/utils/analytics";
import { createClient, relayEvents, reportError } from "../server/posthog";
import requestId from "../server/middleware/request-id";

const origin = "https://app.example";
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;

function relay(body: string, headers: Record<string, string> = {}, key = "phc_test") {
  const app = createApp()
    .use(requestId)
    .use(defineEventHandler((event) => relayEvents(event, key, fetcher)));
  return toWebHandler(app)(
    new Request(`${origin}/ingest/e/?compression=gzip-js`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", ...headers },
      body,
    }),
  );
}

beforeEach(() => {
  fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 1 }));
});

describe("browser events", () => {
  it("lose query strings and exception messages, which can hold user input", () => {
    const event = {
      uuid: randomUUID(),
      event: "$pageview",
      properties: {
        $current_url: `${origin}/?query=private+search#top`,
        $referrer: "https://search.example/?q=private",
        $pathname: "/",
        results: 3,
        $exception_list: [{ type: "TypeError", value: "private message", stacktrace: {} }],
        $exception_message: "private message",
      },
      $set_once: { $initial_current_url: `${origin}/games/1?query=private` },
    };
    const cleaned = removePrivateText(event);
    expect(JSON.stringify(cleaned)).not.toContain("private");
    expect(cleaned?.properties).toMatchObject({
      $current_url: `${origin}/`,
      results: 3,
      $exception_list: [{ type: "TypeError", value: "Unexpected error in web", stacktrace: {} }],
    });
    expect(removePrivateText(null)).toBeNull();
  });

  it("describes chained exceptions without copying property names or URLs", () => {
    const event = removePrivateText({
      uuid: randomUUID(),
      event: "$exception",
      properties: {
        ...diagnosticProperties(diagnosticError`Chart refresh timed out`),
        $exception_values: ["private"],
        $exception_list: [
          { type: "Error", value: "Chart refresh timed out" },
          { type: "TypeError", value: "Cannot read properties of undefined (reading 'private')" },
          {
            type: "Error",
            value: "Failed to fetch dynamically imported module: https://example.com/private",
          },
        ],
      },
    });
    expect(event?.properties?.$exception_values).toEqual([
      "Chart refresh timed out",
      "Cannot read properties of undefined",
      "Failed to fetch dynamically imported module",
    ]);
    expect(JSON.stringify(event)).not.toContain("private");
  });

  it("are configured without cookies, profiles, recordings or automatic capture", () => {
    expect(analyticsConfig(origin)).toMatchObject({
      api_host: `${origin}/ingest`,
      cookieless_mode: "always",
      person_profiles: "never",
      autocapture: false,
      disable_session_recording: true,
    });
  });
});

describe("event relay", () => {
  it("sends the event to PostHog without cookies or other request headers", async () => {
    const response = await relay("event", {
      Cookie: "__session=private-token",
      Authorization: "Bearer private-token",
      "User-Agent": "Test Browser",
      "X-Forwarded-For": "203.0.113.7",
    });
    expect(response.status).toBe(200);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://eu.i.posthog.com/e/?compression=gzip-js");
    expect(new TextDecoder().decode(init!.body as Uint8Array)).toBe("event");
    expect(init!.headers).toEqual({
      "Content-Type": "text/plain",
      "User-Agent": "Test Browser",
      "X-Forwarded-For": "203.0.113.7",
    });
  });

  it("is off without a project token", async () => {
    expect((await relay("event", {}, "")).status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects events over 1 MiB and reports an unreachable PostHog", async () => {
    expect((await relay("x".repeat(1024 * 1024 + 1))).status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockRejectedValueOnce(new Error("offline"));
    expect((await relay("event")).status).toBe(503);
  });
});

describe("server errors", () => {
  const request = new IncomingMessage(new Socket());
  request.url = "/api/games?query=private";
  request.method = "GET";
  request.headers.traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
  const event = createEvent(request, new ServerResponse(request));
  event.context.requestId = "request_test";

  it("are reported with their cause and without the query string", () => {
    const client = { captureException: vi.fn() };
    const cause = new TypeError("unexpected");
    reportError(client, Object.assign(createError({ cause }), { unhandled: true }), event);
    expect(client.captureException).toHaveBeenCalledWith(cause, {
      distinctId: "web",
      properties: {
        service: "web",
        errorSource: "server",
        method: "GET",
        path: "/api/games",
        requestId: "request_test",
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      },
      options: { process_person_profile: false },
    });
  });

  it("are sent without their message, with type, stack and trace", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 1 }));
    const client = createClient("phc_test", { fetch: send, disableCompression: true });
    reportError(client, new TypeError("private text"), event);
    await client.shutdown();
    const { properties } = JSON.parse(String(send.mock.calls[0]?.[1]?.body)).batch[0];
    expect(properties.$exception_list[0]).toMatchObject({
      type: "TypeError",
      value: "Unexpected error in server",
    });
    expect(JSON.stringify(properties.$exception_list[0].stacktrace)).toContain("analytics.test.ts");
    expect(properties.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
  });

  it("keeps a static diagnostic through the server SDK", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 1 }));
    const client = createClient("phc_test", { fetch: send, disableCompression: true });
    reportError(client, diagnosticError`Invalid server configuration`, event);
    await client.shutdown();
    const { properties } = JSON.parse(String(send.mock.calls[0]?.[1]?.body)).batch[0];
    expect(properties.$exception_list[0].value).toBe("Invalid server configuration");
    expect(properties).not.toHaveProperty("diagnosticMessage");
  });

  it("are not reported when raised on purpose", () => {
    const client = { captureException: vi.fn() };
    reportError(client, createError({ statusCode: 503 }), event);
    expect(client.captureException).not.toHaveBeenCalled();
  });
});
