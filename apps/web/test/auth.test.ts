import { randomUUID } from "node:crypto";
import { createApp, defineEventHandler, toWebHandler } from "h3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { requireSession } from "../server/auth/session";

const config = { appOrigin: "https://app.example" };

function clerkSession(userId = "user_alice") {
  return {
    isAuthenticated: true,
    userId: userId as string | null,
    sessionId: `session_${userId}` as string | null,
    getToken: vi.fn<() => Promise<string | null>>().mockResolvedValue(randomUUID()),
  };
}

function sessionApp(auth: ReturnType<typeof vi.fn>) {
  return toWebHandler(
    createApp()
      .use(
        defineEventHandler((event) => {
          Object.assign(event.context, { auth });
        }),
      )
      .use(
        "/api/private",
        defineEventHandler((event) => {
          const session = requireSession(event, config.appOrigin);
          return { userId: session.userId, sessionId: session.sessionId };
        }),
      ),
  );
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected external fetch")),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("requireSession through H3", () => {
  it("accepts only a Clerk session token and marks the response private", async () => {
    const session = clerkSession();
    const auth = vi.fn(() => session);
    const response = await sessionApp(auth)(new Request(`${config.appOrigin}/api/private`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ userId: session.userId, sessionId: session.sessionId });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(auth).toHaveBeenCalledExactlyOnceWith({ acceptsToken: "session_token" });
    expect(session.getToken).not.toHaveBeenCalled();
  });

  it.each([
    { name: "missing Clerk context", session: undefined },
    { name: "unauthenticated session", session: { ...clerkSession(), isAuthenticated: false } },
    { name: "missing user ID", session: { ...clerkSession(), userId: null } },
    { name: "empty user ID", session: { ...clerkSession(), userId: "" } },
    { name: "missing session ID", session: { ...clerkSession(), sessionId: null } },
    { name: "empty session ID", session: { ...clerkSession(), sessionId: "" } },
  ])("rejects $name even when browser identity headers are present", async ({ session }) => {
    const auth = vi.fn(() => session);
    const response = await sessionApp(auth)(
      new Request(`${config.appOrigin}/api/private`, {
        headers: { Authorization: `Bearer ${randomUUID()}`, "X-User-ID": "user_forged" },
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ statusCode: 401, statusMessage: "Unauthorized" });
  });

  it("rejects requests with no Clerk auth function", async () => {
    const app = createApp().use(
      defineEventHandler((event) => requireSession(event, config.appOrigin)),
    );
    const response = await toWebHandler(app)(new Request(`${config.appOrigin}/api/private`));

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each(["GET", "HEAD", "OPTIONS"])(
    "allows a session-authenticated %s without an Origin",
    async (method) => {
      const auth = vi.fn(() => clerkSession());
      const response = await sessionApp(auth)(
        new Request(`${config.appOrigin}/api/private`, { method }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(auth).toHaveBeenCalledExactlyOnceWith({ acceptsToken: "session_token" });
    },
  );

  it.each(["POST", "PUT", "PATCH", "DELETE", "PROPFIND"])(
    "allows %s only with the exact configured Origin",
    async (method) => {
      const response = await sessionApp(vi.fn(() => clerkSession()))(
        new Request(`${config.appOrigin}/api/private`, {
          method,
          headers: { Origin: config.appOrigin, "Sec-Fetch-Site": "same-origin" },
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    },
  );

  it.each(["POST", "PUT", "PATCH", "DELETE", "PROPFIND"])(
    "rejects %s without an Origin before consulting Clerk",
    async (method) => {
      const auth = vi.fn(() => clerkSession());
      const response = await sessionApp(auth)(
        new Request(`${config.appOrigin}/api/private`, { method }),
      );

      expect(response.status).toBe(403);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(auth).not.toHaveBeenCalled();
    },
  );

  it.each<{ name: string; headers: Record<string, string> }>([
    { name: "null Origin", headers: { Origin: "null" } },
    { name: "foreign Origin", headers: { Origin: "https://attacker.example" } },
    { name: "different scheme", headers: { Origin: "http://app.example" } },
    { name: "different port", headers: { Origin: "https://app.example:8443" } },
    { name: "Origin with a trailing slash", headers: { Origin: `${config.appOrigin}/` } },
    {
      name: "cross-site fetch despite matching Origin",
      headers: { Origin: config.appOrigin, "Sec-Fetch-Site": "cross-site" },
    },
    {
      name: "forged Host",
      headers: { Origin: "https://attacker.example", Host: "attacker.example" },
    },
    {
      name: "forged proxy headers",
      headers: {
        Origin: "https://attacker.example",
        "X-Forwarded-Host": "attacker.example",
        "X-Forwarded-Proto": "https",
      },
    },
  ])("rejects mutation with $name", async ({ headers }) => {
    const auth = vi.fn(() => clerkSession());
    const response = await sessionApp(auth)(
      new Request(`${config.appOrigin}/api/private`, {
        method: "POST",
        headers: new Headers(headers),
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ statusCode: 403, statusMessage: "Forbidden" });
    expect(auth).not.toHaveBeenCalled();
  });
});
