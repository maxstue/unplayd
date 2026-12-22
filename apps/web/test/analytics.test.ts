import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createApp, createError, createEvent, defineEventHandler, toWebHandler } from "h3";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { analyticsConfig, removeQueries } from "../app/utils/analytics";
import { relayEvents, reportError } from "../server/posthog";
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
  it("lose the query string, which can hold search terms, from every URL", () => {
    const event = {
      uuid: randomUUID(),
      event: "$pageview",
      properties: {
        $current_url: `${origin}/?query=private+search#top`,
        $referrer: "https://search.example/?q=private",
        $pathname: "/",
        results: 3,
      },
      $set_once: { $initial_current_url: `${origin}/games/1?query=private` },
    };
    const cleaned = removeQueries(event);
    expect(JSON.stringify(cleaned)).not.toContain("private");
    expect(cleaned?.properties).toMatchObject({ $current_url: `${origin}/`, results: 3 });
    expect(removeQueries(null)).toBeNull();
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
        method: "GET",
        path: "/api/games",
        requestId: "request_test",
      },
      options: { process_person_profile: false },
    });
  });

  it("are not reported when raised on purpose", () => {
    const client = { captureException: vi.fn() };
    reportError(client, createError({ statusCode: 503 }), event);
    expect(client.captureException).not.toHaveBeenCalled();
  });
});
