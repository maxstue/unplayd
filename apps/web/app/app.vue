<script setup lang="ts">
import { libraryReturnPath } from "#shared/library";
const { userId } = useAuth();
const route = useRoute();
const isAuthPage = computed(() => /^\/sign-(in|up)\/?$/.test(route.path));
const signedIn = computed(() => Boolean(userId.value));
const sections = [
  { path: "/dashboard", label: "Übersicht", icon: "home" },
  { path: "/library", label: "Bibliothek", icon: "shelf" },
  { path: "/next-game", label: "Nächstes Spiel", short: "Würfeln", icon: "die" },
  { path: "/diary", label: "Tagebuch", icon: "diary" },
  { path: "/", label: "Suche", icon: "search" },
] as const;
// A game page belongs to the section it was opened from.
const section = computed(() => {
  const path = route.path.startsWith("/games/")
    ? (libraryReturnPath(route.query.returnTo) ?? "/")
    : route.path;
  return path.split("?")[0];
});
const pageCover = usePageCover();
const accent = useCoverAccent(() => pageCover.value?.src);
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
    v-bind="accent"
    class="group/shell relative isolate flex min-h-dvh flex-col max-tablet:data-tab-bar:pb-[calc(64px+env(safe-area-inset-bottom))]"
    :data-tab-bar="signedIn ? '' : undefined"
  >
    <a class="fixed -top-20 left-4 z-100 bg-card p-4 focus:top-4" href="#main-content"
      >Zum Inhalt</a
    >
    <header class="app-header z-30 tablet:sticky tablet:top-0">
      <div class="page-width flex min-h-16 items-center gap-6">
        <NuxtLink
          :to="signedIn ? '/dashboard' : '/'"
          class="inline-flex items-baseline text-[1.3125rem] font-bold tracking-[-0.045em] text-foreground no-underline"
          >Unplayd<span
            class="ml-[0.2em] h-[0.72em] w-[0.17em] origin-bottom-left -rotate-14 rounded-[1px] bg-game"
            aria-hidden="true"
        /></NuxtLink>
        <!-- On phones a tab bar: always visible and within thumb reach. -->
        <nav
          v-if="signedIn"
          aria-label="Hauptnavigation"
          class="app-tabs flex flex-1 gap-1 max-tablet:fixed max-tablet:inset-x-0 max-tablet:bottom-0 max-tablet:z-40 max-tablet:gap-0 max-tablet:bg-background max-tablet:px-2 max-tablet:pb-[env(safe-area-inset-bottom)]"
        >
          <NuxtLink
            v-for="item in sections"
            :key="item.path"
            :to="item.path"
            class="group/tab relative flex min-h-11 items-center px-3 font-medium whitespace-nowrap text-stage-foreground no-underline hover:text-foreground aria-[current=page]:text-foreground max-tablet:min-h-16 max-tablet:flex-1 max-tablet:flex-col max-tablet:justify-center max-tablet:gap-1 max-tablet:px-0 max-tablet:text-2xs max-tablet:text-muted-foreground"
            :aria-current="section === item.path ? 'page' : undefined"
            :aria-label="item.label"
            ><AppIcon
              :name="item.icon"
              class="group-aria-[current=page]/tab:text-game tablet:hidden" /><span
              class="tablet:hidden"
              >{{ "short" in item ? item.short : item.label }}</span
            ><span class="max-tablet:hidden">{{ item.label }}</span
            ><span
              v-if="section === item.path"
              class="absolute inset-x-0 bottom-0 h-0.5 bg-game max-tablet:hidden"
              aria-hidden="true"
          /></NuxtLink>
        </nav>
        <Show when="signed-out">
          <NuxtLink v-if="!isAuthPage" to="/sign-in" class="button button-secondary ml-auto"
            >Anmelden</NuxtLink
          >
        </Show>
        <Show when="signed-in">
          <NuxtLink
            to="/account"
            aria-label="Konto"
            class="ml-auto grid size-11 place-items-center rounded-full bg-foreground/10 text-foreground hover:bg-foreground/20"
            ><AppIcon name="account"
          /></NuxtLink>
        </Show>
      </div>
    </header>
    <main
      id="main-content"
      class="page-width flex-1 pt-6 pb-16 [view-transition-name:page] focus:outline-none max-tablet:pt-3 max-tablet:pb-10"
      tabindex="-1"
    >
      <NuxtPage />
    </main>
    <footer class="py-6 text-sm text-muted-foreground">
      <div class="page-width">
        Spieldaten von
        <a href="https://www.igdb.com/" target="_blank" rel="noopener noreferrer">IGDB</a>
      </div>
    </footer>
    <AppToaster />
  </div>
</template>
