import { computed, ref, type Ref } from "vue";
import type { useClerk, useSession, useUser } from "@clerk/nuxt/composables";
import { authErrorCode, authErrorMessage } from "#shared/auth";

type Clerk = NonNullable<ReturnType<typeof useClerk>["value"]>;
type Session = NonNullable<ReturnType<typeof useSession>["session"]["value"]>;
type User = NonNullable<ReturnType<typeof useUser>["user"]["value"]>;
type Action = "password" | "delete";

export interface AccountSdk {
  clerk: Readonly<Ref<Pick<Clerk, "setActive"> | null>>;
  session: Readonly<
    Ref<
      | Pick<Session, "startVerification" | "attemptFirstFactorVerification" | "getToken">
      | null
      | undefined
    >
  >;
  user: Readonly<Ref<Pick<User, "updatePassword"> | null | undefined>>;
}

/**
 * Changes the password or deletes the account of the signed-in user. Both confirm the current
 * password with Clerk first; the server checks that confirmation again before it deletes anything.
 *
 * @param sdk - Clerk refs as {@link AccountSdk}.
 * @param requestDeletion - Deletes the user's data and Clerk user on the server.
 * @returns The running `pending` action, the last `failure` and the two actions, which resolve to
 *   whether they succeeded.
 */
export function useAccount(sdk: AccountSdk, requestDeletion: () => Promise<unknown>) {
  const pending = ref<Action>();
  const failure = ref<{ action: Action; message: string }>();
  const ready = computed(() => !!sdk.session.value && !!sdk.user.value && !pending.value);

  async function confirmPassword(password: string) {
    const session = sdk.session.value!;
    await session.startVerification({ level: "first_factor" });
    await session.attemptFirstFactorVerification({ strategy: "password", password });
    // The session cookie must carry the confirmation before the server can see it.
    await session.getToken({ skipCache: true });
  }
  async function run(action: Action, fallback: string, task: () => Promise<unknown>) {
    if (!ready.value) {
      return false;
    }
    pending.value = action;
    failure.value = undefined;
    try {
      await task();
      return true;
    } catch (cause) {
      const code = authErrorCode(cause);
      const known =
        code === "form_password_incorrect"
          ? "Das aktuelle Passwort stimmt nicht."
          : authErrorMessage(cause);
      failure.value = { action, message: code ? known : fallback };
      return false;
    } finally {
      pending.value = undefined;
    }
  }
  const changePassword = (currentPassword: string, newPassword: string) =>
    run(
      "password",
      "Das Passwort konnte nicht geändert werden. Bitte versuche es erneut.",
      async () => {
        await confirmPassword(currentPassword);
        await sdk.user.value!.updatePassword({
          currentPassword,
          newPassword,
          signOutOfOtherSessions: true,
        });
      },
    );
  const deleteAccount = (currentPassword: string) =>
    run(
      "delete",
      "Dein Konto konnte nicht vollständig gelöscht werden. Bitte versuche es erneut.",
      async () => {
        await confirmPassword(currentPassword);
        await requestDeletion();
        // Clerk's session is already gone, so only the browser's copy has to be cleared. The
        // account is deleted either way, so a failure here must not be reported as one.
        await sdk.clerk.value?.setActive({ session: null }).catch(() => {});
      },
    );
  return { pending, failure, ready, changePassword, deleteAccount };
}
