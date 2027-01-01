<script setup lang="ts">
import { libraryReturnPath } from "#shared/library";
import { sharedListPath } from "#shared/lists";
const posthogEnabled = Boolean(useRuntimeConfig().public.posthogKey);
const { userId } = useAuth();
const route = useRoute();
const isAuthPage = computed(() => /^\/sign-(in|up)\/?$/.test(route.path));
const signedIn = computed(() => Boolean(userId.value));
const sections = [
  { path: "/dashboard", label: "Übersicht", icon: "home" },
  { path: "/library", label: "Bibliothek", icon: "shelf" },
  { path: "/next-game", label: "Nächstes Spiel", icon: "die" },
  { path: "/diary", label: "Tagebuch", icon: "diary" },
] as const;
// A game page belongs to the section it was opened from; the overview holds the search and the
// lists of notable games.
const section = computed(() => {
  const path = route.path.startsWith("/games/")
    ? (libraryReturnPath(route.query.returnTo) ?? "/dashboard")
    : route.path;
  const [first] = path.match(/^\/[^/?#]*/) ?? [];
  if (first === "/charts") {
    return "/dashboard";
  }
  return first === "/lists" ? "/library" : first;
});
// Tells screen readers about a new page, which loads without the browser announcing it.
const { message: pageAnnouncement } = useRouteAnnouncer();
// Pages stay as they were while a game is open, so its cover can travel back to its place. They hold
// the user's games, so signing out drops them.
const pagesWithGames = [
  "dashboard",
  "library",
  "[chart]",
  "next-game",
  "index",
  "stats",
  "[gameId]",
  "[listId]",
  "[shareId]",
];
const keptPages = computed(() => ({ include: signedIn.value ? pagesWithGames : [], max: 10 }));
const knownEntries = useKnownEntries();
const knownFavorites = useKnownFavorites();
const diaryNotes = useDiaryNotes();
const commandMenu = useTemplateRef<{ openShortcuts: () => void }>("commandMenu");
watch(userId, (current, previous) => {
  if (previous && current !== previous) {
    knownEntries.value = {};
    knownFavorites.value = {};
    diaryNotes.value = {};
    clearNuxtData();
    clearNuxtState((key) => key.startsWith("chart:"));
    if (current) {
      // Straight to another account: the open page may still hold the previous user's games.
      reloadNuxtApp({ path: "/", force: true });
    } else {
      void navigateTo("/");
    }
  }
});
</script>

<template>
  <div
    class="group/shell relative isolate flex min-h-dvh flex-col max-tablet:data-tab-bar:pb-[calc(64px+env(safe-area-inset-bottom))]"
    :data-tab-bar="signedIn ? '' : undefined"
  >
    <a class="fixed -top-20 left-4 z-100 bg-card p-4 focus:top-4" href="#main-content"
      >Zum Inhalt</a
    >
    <header class="app-header z-30 tablet:sticky tablet:top-0 tablet:[view-transition-name:header]">
      <div
        class="page-width flex flex-wrap items-center gap-x-6 max-tablet:gap-x-2 stage:flex-nowrap"
      >
        <NuxtLink
          :to="signedIn ? '/dashboard' : '/'"
          class="mr-auto inline-flex min-h-16 items-center text-[1.3125rem] font-bold tracking-[-0.045em] text-foreground no-underline tablet:mr-0"
          >Unplayd<span
            class="mb-[0.12em] ml-[0.2em] h-[0.72em] w-[0.17em] origin-bottom-left -rotate-14 rounded-[1px] bg-brand"
            aria-hidden="true"
        /></NuxtLink>
        <!-- On phones a tab bar: always visible and within thumb reach. -->
        <nav
          v-if="signedIn"
          aria-label="Hauptnavigation"
          class="app-tabs flex gap-1 max-tablet:fixed max-tablet:inset-x-0 max-tablet:bottom-0 max-tablet:z-40 max-tablet:gap-0 max-tablet:bg-background max-tablet:px-2 max-tablet:pb-[env(safe-area-inset-bottom)] max-tablet:[view-transition-name:tabs] tablet:mr-auto"
        >
          <NuxtLink
            v-for="item in sections"
            :key="item.path"
            :to="item.path"
            class="group/tab relative flex min-h-11 items-center px-3 font-medium whitespace-nowrap text-stage-foreground no-underline hover:text-foreground aria-[current=page]:text-foreground max-tablet:min-h-16 max-tablet:flex-1 max-tablet:flex-col max-tablet:justify-center max-tablet:gap-1 max-tablet:px-0 max-tablet:text-[min(var(--text-2xs),3.4vw)] max-tablet:text-muted-foreground"
            :aria-current="section === item.path ? 'page' : undefined"
            ><AppIcon
              :name="item.icon"
              class="group-aria-[current=page]/tab:text-brand tablet:hidden" />{{ item.label
            }}<span
              v-if="section === item.path"
              class="absolute inset-x-0 bottom-0 h-0.5 bg-brand max-tablet:hidden"
              aria-hidden="true"
          /></NuxtLink>
        </nav>
        <Show when="signed-out">
          <NuxtLink
            v-if="!isAuthPage"
            :to="{ path: '/sign-in', query: { returnTo: sharedListPath(route.path) ?? undefined } }"
            class="button button-secondary ml-auto"
            >Anmelden</NuxtLink
          >
        </Show>
        <Show when="signed-in">
          <HeaderSearch />
          <NuxtLink
            to="/account"
            aria-label="Konto"
            class="grid size-[44px] flex-none place-items-center rounded-full bg-foreground/10 text-foreground hover:bg-foreground/20"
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
      <NuxtPage :keepalive="keptPages" />
    </main>
    <footer class="py-6 text-sm text-muted-foreground">
      <div class="page-width flex flex-wrap items-center gap-x-6 gap-y-2">
        <span
          >Spieldaten von
          <a href="https://www.igdb.com/" target="_blank" rel="noopener noreferrer">IGDB</a></span
        >
        <NuxtLink to="/datenschutz" class="hover:text-foreground">Datenschutz</NuxtLink>
        <ClientOnly><ConsentBanner v-if="posthogEnabled" /></ClientOnly>
        <!-- Touch devices rarely have a keyboard. -->
        <button
          v-if="signedIn"
          type="button"
          class="button-link ml-auto hidden text-muted-foreground can-hover:block"
          @click="commandMenu?.openShortcuts()"
        >
          Tastenkürzel
        </button>
      </div>
    </footer>
    <ClientOnly>
      <p class="sr-only" aria-live="polite">{{ pageAnnouncement }}</p>
    </ClientOnly>
    <CommandMenu v-if="signedIn" ref="commandMenu" />
    <AppToaster />
  </div>
</template>
