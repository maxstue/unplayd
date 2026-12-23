import type { H3Event } from "h3";
import { log, safeRequestId } from "../log";
import { abortable, callApi, publicError, type ApiConfig } from "../proxy";
import { requireSession } from "./session";

/** How recently the password must have been confirmed to delete the account, in minutes. */
const confirmedWithinMinutes = 5;

/**
 * Deletes the signed-in user's library data and then their Clerk user. In this order a failure
 * never leaves personal data behind without an owner, and the user can simply try again.
 *
 * @param event - The incoming {@link H3Event}.
 * @param config - Runtime {@link ApiConfig}.
 * @param deleteUser - Deletes the Clerk user with the given ID.
 * @param fetcher - Optional `fetch` override, used in tests.
 * @throws 403 unless the password was confirmed recently, 503 if a step fails.
 */
export async function deleteAccount(
  event: H3Event,
  config: ApiConfig,
  deleteUser: (userId: string) => Promise<unknown>,
  fetcher = globalThis.fetch,
) {
  const requestId: string = event.context.requestId;
  const auth = requireSession(event, config.appOrigin);
  if (
    !auth.has({ reverification: { level: "first_factor", afterMinutes: confirmedWithinMinutes } })
  ) {
    throw publicError(403, requestId);
  }
  await callApi(event, config, auth, { method: "DELETE", path: "/me" }, fetcher);
  try {
    await abortable(deleteUser(auth.userId), AbortSignal.timeout(Number(config.apiTimeoutMs)));
  } catch {
    // The only state that may need an operator: the data is gone, but the sign-in still exists.
    log("ERROR", "account deletion incomplete", { requestId: safeRequestId(requestId) });
    throw publicError(503, requestId);
  }
  return null;
}
