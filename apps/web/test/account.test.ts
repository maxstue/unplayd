import { createApp, createRouter, defineEventHandler, toWebHandler } from "h3";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ref } from "vue";
import { useAccount, type AccountSdk } from "../app/composables/useAccount";
import { deleteAccount } from "../server/auth/account";
import requestId from "../server/middleware/request-id";

const config = { appOrigin: "https://app.example", apiUrl: "http://api:8445", apiTimeoutMs: 50 };

describe("account deletion on the server", () => {
  const fetcher = vi.fn<typeof fetch>();
  const deleteUser = vi.fn<(id: string) => Promise<unknown>>();
  const has = vi.fn(() => true);
  const remove = (origin = config.appOrigin) => {
    const auth = {
      isAuthenticated: true,
      userId: "user_alice",
      sessionId: "sess_alice",
      getToken: async () => "token",
      has,
    };
    const app = createApp()
      .use(requestId)
      .use(defineEventHandler((event) => void Object.assign(event.context, { auth: () => auth })))
      .use(
        createRouter().delete(
          "/api/account",
          defineEventHandler((event) => deleteAccount(event, config, deleteUser, fetcher)),
        ),
      );
    return toWebHandler(app)(
      new Request(`${config.appOrigin}/api/account`, {
        method: "DELETE",
        headers: { Origin: origin },
      }),
    );
  };
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetcher.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
    deleteUser.mockReset().mockResolvedValue({});
    has.mockReset().mockReturnValue(true);
  });

  it("removes the data before the Clerk user", async () => {
    deleteUser.mockImplementation(async () => expect(fetcher).toHaveBeenCalledOnce());
    expect((await remove()).status).toBe(204);
    expect(fetcher.mock.calls[0]).toMatchObject(["http://api:8445/me", { method: "DELETE" }]);
    expect(deleteUser).toHaveBeenCalledWith("user_alice");
  });

  it("touches nothing without a recent password confirmation or from a foreign origin", async () => {
    expect((await remove("https://evil.example")).status).toBe(403);
    has.mockReturnValue(false);
    expect((await remove()).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("keeps the Clerk user when the data could not be removed", async () => {
    fetcher.mockRejectedValue(new Error("offline"));
    expect((await remove()).status).toBe(503);
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it.each([
    ["fails", () => Promise.reject(new Error("private detail"))],
    ["hangs", () => new Promise(() => {})],
  ])("logs one error without user details when Clerk %s", async (_name, clerk) => {
    deleteUser.mockImplementation(clerk);
    const response = await remove();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private detail");
    const lines = vi.mocked(console.warn).mock.calls.map(([line]) => String(line));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: "ERROR",
      msg: "account deletion incomplete",
    });
    expect(lines[0]).not.toContain("user_alice");
  });
});

describe("account actions in the browser", () => {
  function setup() {
    const calls: string[] = [];
    const step = (name: string) => vi.fn(async (): Promise<unknown> => void calls.push(name));
    const session = {
      startVerification: step("start"),
      attemptFirstFactorVerification: step("confirm"),
      getToken: step("token"),
    };
    const user = { updatePassword: step("update") };
    const clerk = { setActive: step("sign out") };
    const request = step("delete");
    const sdk = { clerk: ref(clerk), session: ref(session), user: ref(user) };
    const account = useAccount(sdk as unknown as AccountSdk, request);
    return { calls, session, user, clerk, request, account };
  }

  it("confirm the password first and end other sessions after a change", async () => {
    const { account, calls, user } = setup();
    expect(await account.changePassword("old", "new")).toBe(true);
    expect(calls).toEqual(["start", "confirm", "token", "update"]);
    expect(user.updatePassword).toHaveBeenCalledWith({
      currentPassword: "old",
      newPassword: "new",
      signOutOfOtherSessions: true,
    });
  });

  it("stop at a wrong password", async () => {
    const { account, session, request } = setup();
    session.attemptFirstFactorVerification.mockRejectedValue({
      errors: [{ code: "form_password_incorrect" }],
    });
    expect(await account.deleteAccount("wrong")).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(account.failure.value).toEqual({
      action: "delete",
      message: "Das aktuelle Passwort stimmt nicht.",
    });
  });

  it("sign out after a deletion, whose success does not depend on it", async () => {
    const { account, calls, clerk } = setup();
    expect(await account.deleteAccount("old")).toBe(true);
    expect(calls).toEqual(["start", "confirm", "token", "delete", "sign out"]);
    clerk.setActive.mockRejectedValue(new Error("offline"));
    expect(await account.deleteAccount("old")).toBe(true);
  });

  it("report a failed deletion, stay signed in and ignore a second click", async () => {
    const { account, clerk, request } = setup();
    let fail!: (cause: Error) => void;
    request.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const first = account.deleteAccount("old");
    expect(await account.deleteAccount("old")).toBe(false);
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    fail(new Error("503"));
    expect(await first).toBe(false);
    expect(clerk.setActive).not.toHaveBeenCalled();
    expect(account.failure.value?.message).toContain("nicht vollständig gelöscht");
    expect(account.pending.value).toBeUndefined();
  });
});
