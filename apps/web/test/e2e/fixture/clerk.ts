import { computed, ref } from "vue";
import { useCookie } from "nuxt/app";
import type * as Clerk from "@clerk/nuxt/composables";

export function useAuth() {
  const user = useCookie<string | null>("fixture-user");
  return {
    userId: computed(() => user.value),
    isSignedIn: computed(() => Boolean(user.value)),
    isLoaded: ref(true),
  };
}

export function useSignIn(): ReturnType<typeof Clerk.useSignIn> {
  const user = useCookie<string | null>("fixture-user");
  const incoming = {
    status: null as string | null,
    createdSessionId: null as string | null,
    async create({ identifier }: { identifier: string }) {
      incoming.status = "complete";
      incoming.createdSessionId = identifier.startsWith("bob") ? "bob" : "alice";
      return incoming;
    },
  };
  return {
    isLoaded: ref(true),
    signIn: ref(incoming),
    setActive: ref(
      async ({
        session,
        navigate,
      }: {
        session: string;
        navigate?: (value: unknown) => Promise<void>;
      }) => {
        // Like Clerk: the session becomes visible to the app only after `navigate`.
        await navigate?.({ session: { status: "active", currentTask: null } });
        user.value = session;
      },
    ),
  } as unknown as ReturnType<typeof Clerk.useSignIn>;
}

export function useSignUp(): ReturnType<typeof Clerk.useSignUp> {
  return { isLoaded: ref(true), signUp: ref({}) } as ReturnType<typeof Clerk.useSignUp>;
}

/** The only password the fixture accepts as the current one. */
const currentPassword = "test-password-only";

export function useUser() {
  const id = useCookie<string | null>("fixture-user");
  return {
    user: computed(() =>
      id.value
        ? {
            primaryEmailAddress: { emailAddress: `${id.value}@example.com` },
            updatePassword: async () => {},
          }
        : null,
    ),
  } as unknown as ReturnType<typeof Clerk.useUser>;
}

export function useSession() {
  // Stands in for the confirmation Clerk stores in the session token.
  const confirmed = useCookie<string | null>("fixture-confirmed");
  return {
    session: ref({
      startVerification: async () => {},
      attemptFirstFactorVerification: async ({ password }: { password: string }) => {
        if (password !== currentPassword) {
          throw { errors: [{ code: "form_password_incorrect" }] };
        }
        confirmed.value = "yes";
      },
      getToken: async () => {},
    }),
  } as unknown as ReturnType<typeof Clerk.useSession>;
}

export function useClerk() {
  const user = useCookie<string | null>("fixture-user");
  const end = async () => {
    user.value = null;
  };
  return ref({ signOut: end, setActive: end }) as unknown as ReturnType<typeof Clerk.useClerk>;
}
