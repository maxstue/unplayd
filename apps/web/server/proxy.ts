import { diagnosticError } from "#shared/exceptions";
import { setTimeout as pause } from "node:timers/promises";
import {
  createError,
  getHeader,
  getRequestURL,
  setResponseHeader,
  setResponseStatus,
  type H3Event,
} from "h3";
import { chartIds } from "#shared/catalog";
import { retryAfterSeconds } from "#shared/http";
import { withoutShareId } from "#shared/lists";
import { optionalSession, requireSession } from "./auth/session";
import { readLimited } from "./body";
import { log } from "./log";
import { traceHeaders } from "./tracing";

export interface ApiConfig {
  appOrigin: string;
  apiUrl: string;
  apiTimeoutMs: number | string;
}

const uuid = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
/** The API routes the browser may call, with their methods. Everything else answers 404 or 405. */
const routes: [RegExp, readonly string[]][] = [
  [/^me$/, ["GET"]],
  [/^games$/, ["GET"]],
  [/^games\/(?:suggestions|charts)$/, ["GET"]],
  [new RegExp(`^games/charts/(?:${chartIds.join("|")})$`), ["GET"]],
  [new RegExp(`^games/${uuid}$`), ["GET"]],
  [/^library$/, ["GET", "POST"]],
  [/^library\/(?:overview|stats|platforms|next-game)$/, ["GET"]],
  [/^library\/events$/, ["GET", "POST"]],
  [new RegExp(`^library/events/${uuid}$`), ["DELETE"]],
  [new RegExp(`^library/${uuid}$`), ["GET", "PATCH", "DELETE"]],
  [/^lists$/, ["GET", "POST"]],
  [new RegExp(`^lists/${uuid}$`), ["GET", "PATCH", "DELETE"]],
  [new RegExp(`^lists/${uuid}/games/${uuid}$`), ["PUT", "PATCH", "DELETE"]],
];
/** Shared lists can be read without an account. */
const sharedList = new RegExp(`^/api/(shared-lists/${uuid})$`);
const maxBodyBytes = 64 * 1024;
const maxQueryLength = 2048;
const retryPauseMs = 200;
// Statuses whose API error body is passed on; the API writes only safe public messages.
const passedStatuses = new Set([400, 401, 404, 409, 503]);

/**
 * Creates an h3 error with the contract's error body (`{ error: { code, message, requestId } }`).
 * Unknown status codes fall back to 503.
 *
 * @param status - HTTP status, one of 400, 401, 403, 404, 405, 409, 413 or 503.
 * @param requestId - Correlation ID echoed to the client.
 * @returns An error to `throw` from a handler.
 */
export function publicError(status: number, requestId: string) {
  const errors: Record<number, [string, string]> = {
    400: ["invalid_request", "Invalid request"],
    401: ["unauthorized", "Unauthorized"],
    403: ["forbidden", "Forbidden"],
    404: ["not_found", "Not found"],
    405: ["method_not_allowed", "Method not allowed"],
    409: ["conflict", "Conflict"],
    413: ["payload_too_large", "Payload too large"],
    503: ["unavailable", "Service unavailable"],
  };
  const [code, message] = errors[status] ?? errors[503]!;
  return createError({
    statusCode: status in errors ? status : 503,
    statusMessage: message,
    data: { error: { code, message, requestId } },
  });
}

/**
 * Validates the API settings. Errors name the setting, never its value.
 *
 * @param config - Raw runtime {@link ApiConfig}.
 * @returns The config with a numeric `apiTimeoutMs` and `apiUrl` without trailing slash.
 * @throws If the URL is not a bare HTTP(S) origin or the timeout is out of range.
 */
export function validateApiConfig(config: ApiConfig) {
  let url: URL;
  try {
    url = new URL(config.apiUrl);
  } catch {
    throw diagnosticError`NUXT_API_URL must be an HTTP(S) origin.`;
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw diagnosticError`NUXT_API_URL must be an HTTP(S) origin without credentials, path or query.`;
  }
  const timeoutMs = Number(config.apiTimeoutMs);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw diagnosticError`NUXT_API_TIMEOUT_MS must be an integer between 1 and 30000.`;
  }
  return { ...config, apiUrl: url.origin, apiTimeoutMs: timeoutMs };
}

/**
 * Bounds work that does not accept an {@link AbortSignal} itself, e.g. SDK calls.
 * The task keeps running after an abort; only the returned promise settles early.
 *
 * @param task - The pending work to race against the signal.
 * @param signal - Signal whose abort rejects the returned promise with its reason.
 * @returns The task's result, unless the signal aborts first.
 */
export async function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let abort: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([task, aborted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

type Session = Pick<ReturnType<typeof requireSession>, "getToken">;
type Failure = "timeout" | "transport" | "parsing" | "http";

function reportFailure(event: H3Event, startedAt: number, outcome: Failure, status: number | null) {
  const pathname = withoutShareId(getRequestURL(event).pathname);
  log(event, "WARN", `API call failed: ${event.method} ${pathname} ${status ?? outcome}`, {
    outcome,
    status,
    durationMs: Math.round(performance.now() - startedAt),
  });
}

/** Aborts when the client disconnects; the response finishing normally does not count. */
function clientSignal(event: H3Event) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const close = () => {
    if (!event.node.res.writableEnded) {
      abort();
    }
  };
  event.node.req.once("aborted", abort);
  event.node.res.once("close", close);
  const signal = AbortSignal.any([
    controller.signal,
    ...(event.web?.request?.signal ? [event.web.request.signal] : []),
  ]);
  return {
    signal,
    dispose: () => {
      event.node.req.off("aborted", abort);
      event.node.res.off("close", close);
    },
  };
}

function route(event: H3Event, requestId: string) {
  const url = getRequestURL(event);
  const path = url.pathname.replace(/^\/api\//, "");
  const match = routes.find(([pattern]) => pattern.test(path));
  if (!match) {
    throw publicError(404, requestId);
  }
  // Tells the request metrics that the path is a route.
  event.context.apiRoute = true;
  if (!match[1].includes(event.method)) {
    setResponseHeader(event, "Allow", match[1].join(", "));
    throw publicError(405, requestId);
  }
  if (url.search.length > maxQueryLength) {
    throw publicError(400, requestId);
  }
  return `/${path}${url.search}`;
}

async function body(event: H3Event, requestId: string) {
  if (!["POST", "PATCH"].includes(event.method)) {
    return undefined;
  }
  const type = getHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    throw publicError(400, requestId);
  }
  if (Number(getHeader(event, "content-length") ?? 0) > maxBodyBytes) {
    throw publicError(413, requestId);
  }
  const raw = (await readLimited(event, maxBodyBytes))?.toString("utf8");
  if (raw === undefined) {
    throw publicError(413, requestId);
  }
  if (!raw) {
    throw publicError(400, requestId);
  }
  return raw;
}

async function errorBody(response: Response) {
  try {
    const data = await response.json();
    return typeof data?.error?.code === "string" && typeof data.error.message === "string"
      ? data
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Forwards an `/api/*` request to the Unplayd API on behalf of the signed-in user.
 *
 * Only routes in {@link routes} and reads of a {@link sharedList} pass. The latter work without a
 * session; for everything else the proxy requires a Clerk session (and the app origin for
 * mutations), sends its token, the request ID and the trace context, limits JSON bodies to
 * 64 KiB, waits for a waking API and bounds the whole call by `apiTimeoutMs`. API errors in the
 * contract's shape pass through; everything else becomes a 503 without upstream details. Failed
 * calls are logged, never with bodies, tokens or query strings; the API logs every call itself.
 *
 * @param event - The incoming {@link H3Event}.
 * @param input - Runtime {@link ApiConfig}.
 * @param fetcher - Optional `fetch` override, used in tests.
 * @returns The API's JSON body, or `null` for 204.
 */
export async function proxyApi(event: H3Event, input: ApiConfig, fetcher = globalThis.fetch) {
  const requestId: string = event.context.requestId;
  const shared = getRequestURL(event).pathname.match(sharedList)?.[1];
  if (shared && event.method === "GET") {
    setResponseHeader(event, "Cache-Control", "no-store");
    event.context.apiRoute = true;
    return callApi(
      event,
      input,
      optionalSession(event),
      { method: "GET", path: `/${shared}` },
      fetcher,
    );
  }
  const auth = requireSession(event, input.appOrigin);
  const path = route(event, requestId);
  return callApi(event, input, auth, { method: event.method, path }, fetcher);
}

/**
 * Calls one API route for the signed-in user, as described at {@link proxyApi}. Server routes use
 * it directly for API routes the browser may not call.
 *
 * @param event - The incoming {@link H3Event}, whose JSON body is sent along for POST and PATCH.
 * @param input - Runtime {@link ApiConfig}.
 * @param auth - The session from {@link requireSession}, or `null` for a public route without one.
 * @param target - Upstream method and path.
 * @param fetcher - Optional `fetch` override, used in tests.
 * @returns The API's JSON body, or `null` for 204.
 */
export async function callApi(
  event: H3Event,
  input: ApiConfig,
  auth: Session | null,
  target: { method: string; path: string },
  fetcher = globalThis.fetch,
) {
  const requestId: string = event.context.requestId;
  const config = validateApiConfig(input);
  const client = clientSignal(event);
  const signal = AbortSignal.any([client.signal, AbortSignal.timeout(config.apiTimeoutMs)]);
  const call: UpstreamCall = {
    event,
    requestId,
    signal,
    clientSignal: client.signal,
    startedAt: 0,
  };
  try {
    const payload = await abortable(body(event, requestId), signal);
    const token = auth && (await sessionToken(auth, call));
    call.startedAt = performance.now();
    const response = await send(fetcher, config.apiUrl + target.path, call, {
      method: target.method,
      headers: upstreamHeaders(event, token, requestId, payload),
      body: payload,
      redirect: "error",
      signal,
    });
    if (response.status === 204) {
      setResponseStatus(event, 204);
      return null;
    }
    if (!response.ok) {
      throw await forwardedError(event, response, call);
    }
    const data = await readJson(response, call);
    setResponseStatus(event, response.status);
    return data;
  } catch (error) {
    throw signal.aborted && !(error instanceof Error && "statusCode" in error)
      ? publicError(503, requestId)
      : error;
  } finally {
    client.dispose();
  }
}

/** One proxied call: its request and request ID, abort signals and the upstream start time for logging. */
interface UpstreamCall {
  event: H3Event;
  requestId: string;
  signal: AbortSignal;
  clientSignal: AbortSignal;
  startedAt: number;
}

/** Returns the session's Clerk token: 401 without one, 503 when Clerk fails or times out. */
async function sessionToken(auth: Session, call: UpstreamCall) {
  let token: string | null;
  try {
    token = await abortable<string | null>(auth.getToken(), call.signal);
  } catch {
    throw publicError(503, call.requestId);
  }
  if (!token) {
    throw publicError(401, call.requestId);
  }
  return token;
}

function upstreamHeaders(
  event: H3Event,
  token: string | null,
  requestId: string,
  payload: string | undefined,
) {
  return {
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    "X-Request-ID": requestId,
    ...(payload ? { "Content-Type": "application/json" } : {}),
    ...traceHeaders(event),
  } satisfies Record<string, string>;
}

/** Waits before the next attempt; false once the call's time is up or the client left. */
function waitForRetry(signal: AbortSignal) {
  return pause(retryPauseMs, true, { signal }).catch(() => false);
}

/** Whether a call that failed without an answer can be sent again without doing anything twice. */
function repeatable(method: string | undefined, error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && "code" in cause ? cause.code : undefined;
  // A refused connection has sent nothing yet. Other lost connections may have, which only
  // matters for writes.
  return code === "ECONNREFUSED" || (method === "GET" && typeof code === "string");
}

/**
 * Calls the API. A sleeping API cannot be reached until it is awake, so {@link repeatable} calls are
 * sent again within the call's time limit. Transport failures and timeouts become a 503 and are
 * logged unless the client left.
 */
async function send(
  fetcher: typeof globalThis.fetch,
  url: string,
  call: UpstreamCall,
  init: RequestInit,
) {
  try {
    return await fetcher(url, init);
  } catch (cause) {
    if (repeatable(init.method, cause) && (await waitForRetry(call.signal))) {
      return send(fetcher, url, call, init);
    }
    if (!call.clientSignal.aborted) {
      const timeout = cause instanceof Error && cause.name === "TimeoutError";
      reportFailure(call.event, call.startedAt, timeout ? "timeout" : "transport", null);
    }
    throw publicError(503, call.requestId);
  }
}

/**
 * Turns an API error response into the error to throw: contract errors with a passed status keep
 * their body (and `Retry-After` on 503), anything else becomes a 401 or 503 without details.
 */
async function forwardedError(event: H3Event, response: Response, call: UpstreamCall) {
  const error = passedStatuses.has(response.status) ? await errorBody(response) : undefined;
  // Answers such as "not found" or "already tracked" are part of normal use.
  if (!error || response.status >= 500) {
    reportFailure(call.event, call.startedAt, "http", response.status);
  }
  if (!error) {
    return publicError(response.status === 401 ? 401 : 503, call.requestId);
  }
  const retryAfter = retryAfterSeconds(response.headers);
  if (response.status === 503 && retryAfter !== undefined) {
    setResponseHeader(event, "Retry-After", retryAfter);
  }
  return createError({
    statusCode: response.status,
    statusMessage: error.error.message,
    data: error,
  });
}

/** Reads the API's JSON body; an unreadable body becomes a 503 and is logged as `parsing`. */
async function readJson(response: Response, call: UpstreamCall): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    if (!call.clientSignal.aborted) {
      reportFailure(call.event, call.startedAt, "parsing", response.status);
    }
    throw publicError(503, call.requestId);
  }
}
