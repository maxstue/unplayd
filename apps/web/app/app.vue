<script setup lang="ts">
const { userId } = useAuth();
const route = useRoute();
const isAuthPage = computed(() => /^\/sign-(in|up)\/?$/.test(route.path));
// Shared attributes for the decorative navigation icons, shown only in the mobile tab bar.
const icon = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.7,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
} as const;
const signedIn = computed(() => Boolean(userId.value));
const navLink =
  "flex min-h-18 items-center border-b-2 border-transparent text-sm font-medium text-muted-foreground no-underline aria-[current=page]:border-primary aria-[current=page]:text-foreground";
// On phones, signed-in users get a bottom tab bar: always visible and within thumb reach.
const nav = computed(() =>
  signedIn.value
    ? "max-phone:fixed max-phone:inset-x-0 max-phone:bottom-0 max-phone:z-40 max-phone:grid max-phone:auto-cols-[1fr] max-phone:grid-flow-col max-phone:gap-0 max-phone:border-t max-phone:bg-background max-phone:pb-[env(safe-area-inset-bottom)]"
    : "max-phone:order-3 max-phone:basis-full max-phone:flex-wrap max-phone:gap-4",
);
const navLinkPhone = computed(() =>
  signedIn.value
    ? "max-phone:min-h-15 max-phone:flex-col max-phone:justify-center max-phone:gap-1 max-phone:border-t-2 max-phone:border-b-0 max-phone:px-1 max-phone:text-center max-phone:text-2xs max-phone:[-webkit-tap-highlight-color:transparent] max-phone:aria-[current=page]:text-primary"
    : "max-phone:min-h-12 max-phone:text-compact",
);
const navIcon = computed(() => ["hidden size-5.5", { "max-phone:block": signedIn.value }]);
const knownEntries = useKnownEntries();
watch(userId, (current, previous) => {
  if (previous && current !== previous) {
    knownEntries.value = {};
    clearNuxtData();
    void navigateTo("/");
  }
});
</script>

<template>
  <div
    class="group/shell flex min-h-dvh flex-col max-phone:data-tab-bar:pb-[calc(61px+env(safe-area-inset-bottom))]"
    :data-tab-bar="signedIn ? '' : undefined"
  >
    <a class="fixed -top-20 left-4 z-100 bg-card p-4 focus:top-4" href="#main-content"
      >Zum Inhalt</a
    >
    <header class="border-b tablet:sticky tablet:top-0 tablet:z-30 tablet:bg-background">
      <div
        class="page-width flex items-center gap-12 max-phone:gap-4"
        :class="
          signedIn ? 'min-h-18 max-phone:min-h-15' : 'min-h-18 max-phone:flex-wrap max-phone:pt-4'
        "
      >
        <NuxtLink
          to="/"
          class="text-[1.4rem] font-[750] tracking-[-0.04em] text-foreground no-underline max-phone:flex-1"
          >Unplayd<span class="text-primary" aria-hidden="true">.</span></NuxtLink
        >
        <nav aria-label="Hauptnavigation" class="flex flex-1 items-center gap-7" :class="nav">
          <NuxtLink
            to="/"
            :class="[navLink, navLinkPhone]"
            :aria-current="
              $route.path === '/' || $route.path.startsWith('/games/') ? 'page' : undefined
            "
            ><svg v-bind="icon" aria-hidden="true" :class="navIcon">
              <circle cx="12" cy="12" r="9" />
              <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" /></svg
            >Entdecken</NuxtLink
          >
          <Show when="signed-in"
            ><NuxtLink to="/dashboard" :class="[navLink, navLinkPhone]"
              ><svg v-bind="icon" aria-hidden="true" :class="navIcon">
                <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" /></svg
              >Dashboard</NuxtLink
            ><NuxtLink to="/library" :class="[navLink, navLinkPhone]"
              ><svg v-bind="icon" aria-hidden="true" :class="navIcon">
                <path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" /></svg
              >Bibliothek</NuxtLink
            ><NuxtLink to="/next-game" :class="[navLink, navLinkPhone]"
              ><svg v-bind="icon" aria-hidden="true" :class="navIcon">
                <rect x="4" y="4" width="16" height="16" rx="3" />
                <path d="M9 9h.01M15 9h.01M9 15h.01M15 15h.01" stroke-width="2.5" /></svg
              >Nächstes Spiel</NuxtLink
            ></Show
          >
        </nav>
        <Show when="signed-out">
          <NuxtLink v-if="!isAuthPage" to="/sign-in" class="button button-secondary"
            >Anmelden</NuxtLink
          >
        </Show>
        <Show when="signed-in">
          <NuxtLink
            to="/account"
            class="flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground no-underline hover:text-foreground aria-[current=page]:text-foreground"
            ><svg v-bind="icon" aria-hidden="true" class="size-5.5">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></svg
            >Konto</NuxtLink
          >
        </Show>
      </div>
    </header>
    <main
      id="main-content"
      class="page-width flex-1 py-14 focus:outline-none has-data-dense:py-8 max-phone:not-has-data-dense:py-10"
      tabindex="-1"
    >
      <NuxtPage />
    </main>
    <footer class="border-t py-5 text-[0.8rem] text-muted-foreground">
      <div class="page-width">
        Spieldaten von
        <a href="https://www.igdb.com/" target="_blank" rel="noopener noreferrer">IGDB</a>
      </div>
    </footer>
    <AppToaster />
  </div>
</template>
