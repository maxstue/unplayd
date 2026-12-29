<script setup lang="ts">
import {
  countOf,
  libraryFilters,
  libraryTabs,
  playedStatuses,
  queryMaxLength,
  releaseStateLabels,
  statusLabels,
  statusPatch,
  tabOf,
  timeSort,
  type GameStatus,
  type LibraryEntryView,
  type LibraryFilters,
  type LibraryOverview,
  type LibraryPageView,
  type LibraryPlatforms,
  type LibraryTab,
} from "#shared/library";
import { capitalize, duration, inWords } from "#shared/dates";
import { isReleased, releaseDate, releaseText } from "#shared/releases";
import { groupRuns } from "#shared/timeline";
definePageMeta({ middleware: "auth" });
useHead({ title: "Bibliothek · Unplayd" });
const route = useRoute();
const router = useRouter();
const requestFetch = useRequestFetch();
const saveStatus = useSaveStatus();
// Coming back with the same filters keeps the object, so the list does not start over.
const filters = computed<LibraryFilters>((previous) => {
  const next = libraryFilters(route.query);
  return JSON.stringify(next) === JSON.stringify(previous) ? previous! : next;
});
// Start interactive list state after hydration; SSR and the first client render share the loading state.
const enabled = ref(false);
onMounted(() => {
  enabled.value = true;
});
const { page, outdated, loading, refreshing, failed, pending, refresh, mutate } = useLibrary(
  filters,
  {
    list: ({ sort, status, ...query }, signal) =>
      requestFetch<LibraryPageView>("/api/library", {
        query: {
          ...query,
          ...(status === "played" ? { status } : status && statusPatch(status)),
          sort: sort ?? timeSort(status),
          limit: 24,
        },
        signal,
        retry: 0,
      }),
    status: saveStatus,
    favorite: async (id, favorite) => {
      await $fetch(`/api/library/${id}`, { method: "PATCH", body: { favorite } });
      knownFavorites.value[id] = favorite;
    },
    remove: (id) => $fetch<null>(`/api/library/${id}`, { method: "DELETE" }),
  },
  enabled,
  useNotify(),
);
const {
  data: platforms,
  error: platformsError,
  refresh: refreshPlatforms,
} = useLazyFetch<LibraryPlatforms>("/api/library/platforms", browserLoad);
const { data: overview, refresh: refreshOverview } = useLazyFetch<LibraryOverview>(
  "/api/library/overview",
  browserLoad,
);
useReturn(() => void Promise.all([refresh(), refreshPlatforms(), refreshOverview()]));
const knownEntries = useKnownEntries();
const knownFavorites = useKnownFavorites();
const removeTarget = ref<LibraryEntryView | null>(null);
const heading = ref<HTMLHeadingElement | null>(null);
async function remove(id: string) {
  removeTarget.value = null;
  if (await mutate(id)) {
    knownEntries.value[id] = false;
    knownFavorites.value[id] = false;
    void refreshPlatforms();
    void refreshOverview();
  }
  await nextTick();
  heading.value?.focus({ preventScroll: true });
}
function freezeLeavingCard(element: Element) {
  const card = element as HTMLElement;
  const { width, height } = card.getBoundingClientRect();
  // Keep the leaving card in place while the keyed survivors move into its slot.
  Object.assign(card.style, {
    width: `${width}px`,
    height: `${height}px`,
    left: `${card.offsetLeft}px`,
    top: `${card.offsetTop}px`,
  });
}
function clearLeavingCard(element: Element) {
  const card = element as HTMLElement;
  for (const property of ["width", "height", "left", "top"]) {
    card.style.removeProperty(property);
  }
}
async function changeStatus(id: string, status: GameStatus) {
  if (await mutate(id, { status })) {
    void refreshOverview();
  }
}
/** Tabs keep the order by title and the filters they share but start at the first page. */
const tabs = computed(() => {
  const { query, platformId, favorite, sort, status: current } = filters.value;
  const shared = { query, platformId, favorite, sort: sort === "title" ? sort : undefined };
  return [undefined, ...(Object.keys(libraryTabs) as LibraryTab[])].map((status) => ({
    label: status ? libraryTabs[status] : "Alle",
    count: status ? countOf(overview.value, status) : overview.value?.total,
    current: (current && tabOf(current)) === status,
    to: { path: "/library", query: { ...shared, status } },
  }));
});
const tab = computed(() => filters.value.status && tabOf(filters.value.status));
const wishlist = computed(() => filters.value.status === "wishlist");
/** On phones the filters unfold on demand; the button says how many are set. */
const filtersOpen = ref(false);
const filterCount = computed(
  () =>
    [
      filters.value.status !== tab.value,
      filters.value.release,
      filters.value.platformId,
      filters.value.favorite,
    ].filter(Boolean).length,
);
const timeLabels = {
  oldest: "Längste Wartezeit",
  newest: "Zuletzt hinzugefügt",
  status_changed: "Zuletzt geändert",
  release: "Nach Erscheinung",
};
const orders = computed(() => [
  { value: "", label: timeLabels[timeSort(filters.value.status)] },
  ...(wishlist.value ? [{ value: "newest", label: timeLabels.newest }] : []),
  { value: "title", label: "A bis Z" },
]);
/** The time the current order is about; `null` where it was not recorded. */
function timeOf(entry: LibraryEntryView) {
  const time =
    timeSort(filters.value.status) === "status_changed" ? entry.statusChangedAt : entry.createdAt;
  return time ? new Date(time) : null;
}
/** One shelf per year, or a single one for the wishlist and when ordered by title. */
const shelves = computed(() =>
  groupRuns(page.value?.items ?? [], (entry) =>
    filters.value.sort || wishlist.value ? "" : String(timeOf(entry)?.getFullYear() ?? "Früher"),
  ),
);
function shelfHint(count: number) {
  const games = count === 1 ? "ein Spiel" : `${inWords(count)} Spiele`;
  switch (filters.value.status) {
    case "backlog":
      return `${games} ${count === 1 ? "wartet" : "warten"} seitdem`;
    case "played":
      return `${games} gespielt`;
    case "completed":
      return `${games} geschafft`;
    case "dropped":
      return `${games} abgebrochen`;
    case "paused":
      return `${games} pausiert`;
    default:
      return `${games} dazugekommen`;
  }
}
function metaOf(entry: LibraryEntryView) {
  const { release } = entry.game;
  const now = new Date();
  const coming = !!release && !isReleased(release, now);
  if (wishlist.value) {
    return release
      ? (coming ? releaseDate : releaseText)(release, now)
      : releaseStateLabels.undated;
  }
  if (coming) {
    return releaseText(release, now);
  }
  const time = timeOf(entry);
  if (!time || !filters.value.status || filters.value.status === "playing") {
    return "";
  }
  return ["backlog", "paused"].includes(filters.value.status)
    ? `Seit ${duration(time, now, true)}`
    : `Im ${capitalize(time.toLocaleDateString("de", { month: "long" }))}`;
}
/** The title search as typed; the address follows once typing pauses. */
const search = ref(filters.value.query ?? "");
let searched = filters.value.query;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
function searchNow() {
  clearTimeout(searchTimer);
  const query = libraryFilters({ query: search.value }).query;
  if (query !== filters.value.query) {
    searched = query;
    void router.replace({
      path: "/library",
      query: { ...filters.value, query, cursor: undefined },
    });
  }
}
function searchSoon() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchNow, 250);
}
watch(
  () => filters.value.query,
  (query) => {
    // Going back or resetting the filters changes the field, the own search must not: typing goes on.
    if (query !== searched) {
      clearTimeout(searchTimer);
      searched = query;
      search.value = query ?? "";
    }
  },
);
// A late search would call the user back to this page.
onBeforeRouteLeave(() => clearTimeout(searchTimer));
const emptyState = computed(() => {
  if (filters.value.query) {
    return {
      title: `Kein Spiel mit „${filters.value.query}“ im Titel`,
      hint: "Ändere die Suche oder die Filter, oder such das Spiel im Katalog.",
      link: "Im Katalog suchen",
    };
  }
  if (wishlist.value && !filterCount.value && !filters.value.cursor) {
    return {
      title: "Noch keine Wünsche",
      hint: "Füge ein Spiel mit „Wunschliste“ hinzu, dann siehst du hier, wann es erscheint.",
      link: "Spiele entdecken",
    };
  }
  return filters.value.status || filterCount.value || filters.value.cursor
    ? {
        title: "Keine Spiele auf dieser Seite",
        hint: "Ändere die Filter oder kehre zur ersten Seite zurück.",
        link: "Spiele entdecken",
      }
    : {
        title: "Deine Bibliothek wartet auf das erste Spiel",
        hint: "Entdecke ein Spiel und füge es deiner Bibliothek hinzu.",
        link: "Spiele entdecken",
      };
});
function filter(key: "status" | "platformId" | "favorite" | "release" | "sort", value?: string) {
  return router.push({
    path: "/library",
    query: { ...filters.value, [key]: value || undefined, cursor: undefined },
  });
}
</script>

<template>
  <section>
    <PageBackground :loading="loading" :src="page?.items[0]?.game.coverUrl" />
    <h1 ref="heading" class="sr-only" tabindex="-1">Bibliothek</h1>
    <nav
      aria-label="Bereiche der Bibliothek"
      class="flex flex-wrap gap-x-6 max-phone:justify-between max-phone:gap-x-2"
    >
      <NuxtLink
        v-for="item in tabs"
        :key="item.label"
        :to="item.to"
        class="page-tab max-phone:text-base"
        :aria-current="item.current ? 'page' : undefined"
        >{{ item.label }}
        <span
          v-if="item.count !== undefined"
          class="text-sm font-normal tracking-normal max-phone:sr-only"
          >{{ item.count }}</span
        ></NuxtLink
      >
    </nav>
    <div class="mt-5 mb-7 flex flex-wrap items-center gap-2">
      <form
        role="search"
        class="min-w-0 basis-68 max-phone:flex-1 max-phone:basis-0"
        @submit.prevent="searchNow()"
      >
        <label class="sr-only" for="library-search">Bibliothek durchsuchen</label>
        <input
          id="library-search"
          v-model="search"
          type="search"
          class="py-2"
          placeholder="Titel suchen …"
          :maxlength="queryMaxLength"
          autocomplete="off"
          enterkeyhint="search"
          @input="searchSoon()"
        />
      </form>
      <button
        type="button"
        class="button-secondary inline-flex items-center gap-2 px-3 phone:hidden"
        aria-controls="library-filters"
        :aria-expanded="filtersOpen"
        @click="filtersOpen = !filtersOpen"
      >
        <AppIcon name="filter" />Filter<span
          v-if="filterCount"
          class="grid size-5 place-items-center rounded-full bg-foreground text-xs text-background"
          >{{ filterCount }}</span
        >
      </button>
      <div
        id="library-filters"
        class="contents max-phone:order-last max-phone:grid max-phone:basis-full max-phone:grid-cols-2 max-phone:gap-2"
        :class="{ 'max-phone:hidden': !filtersOpen }"
      >
        <label class="sr-only" for="library-sort">Sortierung</label>
        <select
          id="library-sort"
          class="w-auto max-w-full py-2 text-sm max-phone:w-full max-phone:px-2"
          :value="filters.sort ?? ''"
          @change="filter('sort', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="order in orders" :key="order.value" :value="order.value">
            {{ order.label }}
          </option>
        </select>
        <template v-if="tab === 'played'">
          <label class="sr-only" for="library-status">Status</label>
          <select
            id="library-status"
            class="w-auto max-w-full py-2 text-sm max-phone:w-full max-phone:px-2"
            :value="filters.status"
            @change="filter('status', ($event.target as HTMLSelectElement).value)"
          >
            <option value="played">Alle gespielten</option>
            <option v-for="status in playedStatuses" :key="status" :value="status">
              {{ statusLabels[status] }}
            </option>
          </select>
        </template>
        <template v-if="wishlist">
          <label class="sr-only" for="library-release">Termin</label>
          <select
            id="library-release"
            class="w-auto max-w-full py-2 text-sm max-phone:w-full max-phone:px-2"
            :value="filters.release ?? ''"
            @change="filter('release', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">Alle Termine</option>
            <option v-for="(label, state) in releaseStateLabels" :key="state" :value="state">
              {{ label }}
            </option>
          </select>
        </template>
        <label class="sr-only" for="library-platform">Plattform</label>
        <select
          id="library-platform"
          class="w-auto max-w-full py-2 text-sm max-phone:w-full max-phone:px-2"
          :value="filters.platformId ?? ''"
          @change="filter('platformId', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">Alle Plattformen</option>
          <option
            v-if="filters.platformId && !platforms?.items.some((p) => p.id === filters.platformId)"
            :value="filters.platformId"
          >
            Ausgewählte Plattform
          </option>
          <option v-for="platform in platforms?.items" :key="platform.id" :value="platform.id">
            {{ platform.name }}
          </option>
        </select>
        <button
          type="button"
          class="button-secondary inline-flex items-center gap-2 aria-pressed:bg-foreground aria-pressed:text-background max-phone:justify-center"
          :class="{ 'max-phone:col-span-2': tab !== 'wishlist' && tab !== 'played' }"
          :aria-pressed="!!filters.favorite"
          @click="filter('favorite', filters.favorite ? undefined : 'true')"
        >
          <AppIcon name="heart" />Nur Favoriten
        </button>
      </div>
      <NuxtLink
        v-if="filters.status === 'backlog'"
        :to="{ path: '/next-game', query: { platformId: filters.platformId } }"
        class="button button-secondary inline-flex items-center gap-2 max-phone:px-3"
        ><AppIcon name="die" /><span class="max-phone:sr-only">Daraus würfeln</span></NuxtLink
      >
      <NuxtLink
        v-if="filterCount || filters.query || filters.cursor"
        class="button button-ghost"
        :to="{ path: '/library', query: { status: tab } }"
        >Filter zurücksetzen</NuxtLink
      >
    </div>
    <div v-if="platformsError" role="alert">
      <p>Plattformauswahl konnte nicht geladen werden.</p>
      <button type="button" class="button-secondary" @click="refreshPlatforms()">
        Plattformen erneut laden
      </button>
    </div>
    <output v-if="loading" class="state-message">Bibliothek wird geladen …</output>
    <div v-if="failed" role="alert" class="state-message">
      <p>Die Bibliothek konnte nicht geladen werden.</p>
      <button type="button" class="mt-4" @click="refresh()">Erneut versuchen</button>
    </div>
    <template v-if="page">
      <div v-if="!page.items.length && !pending && !refreshing" class="state-message">
        <h2 class="wrap-anywhere">{{ emptyState.title }}</h2>
        <p>{{ emptyState.hint }}</p>
        <NuxtLink
          :to="{ path: '/dashboard', query: { query: filters.query } }"
          class="button mt-4 inline-block"
          >{{ emptyState.link }}</NuxtLink
        >
      </div>
      <section v-for="shelf in shelves" :key="shelf.key" class="not-first:mt-9">
        <div v-if="shelf.key" class="mb-3 flex items-baseline gap-3.5">
          <h2 class="text-heading tracking-[-0.045em]">{{ shelf.key }}</h2>
          <!-- Only a complete list can count a whole year. -->
          <span v-if="!filters.cursor && !page.nextCursor" class="text-stage-foreground">{{
            shelfHint(shelf.items.length)
          }}</span>
        </div>
        <TransitionGroup
          tag="ul"
          class="shelf-grid relative"
          move-class="motion-safe:[transition:transform_200ms_ease,scale_200ms_ease,opacity_160ms_ease]"
          enter-active-class="motion-safe:[transition:transform_200ms_ease,scale_200ms_ease,opacity_160ms_ease]"
          leave-active-class="pointer-events-none absolute motion-safe:[transition:transform_200ms_ease,scale_200ms_ease,opacity_160ms_ease]"
          enter-from-class="scale-97 opacity-0"
          leave-to-class="scale-97 opacity-0"
          :aria-busy="!!pending || refreshing"
          @before-leave="freezeLeavingCard"
          @after-leave="clearLeavingCard"
          @leave-cancelled="clearLeavingCard"
        >
          <li v-for="entry in shelf.items" :key="entry.gameId">
            <LibraryEntryCard
              :entry="entry"
              :meta="metaOf(entry)"
              :return-to="route.fullPath"
              :disabled="!!pending || refreshing"
              :saving="pending === entry.gameId"
              @status="changeStatus(entry.gameId, $event)"
              @favorite="mutate(entry.gameId, { favorite: !entry.favorite })"
              @remove="removeTarget = entry"
            />
          </li>
        </TransitionGroup>
      </section>
      <nav class="mt-8 flex flex-wrap items-center gap-4" aria-label="Bibliotheksseiten">
        <NuxtLink
          v-if="filters.cursor"
          class="flex min-h-11 items-center font-medium no-underline"
          :to="{ path: '/library', query: { ...filters, cursor: undefined } }"
          >Zur ersten Seite</NuxtLink
        ><NuxtLink
          v-if="page.nextCursor && !outdated"
          class="flex min-h-11 items-center font-medium no-underline"
          :to="{ path: '/library', query: { ...filters, cursor: page.nextCursor } }"
          >Nächste Seite</NuxtLink
        >
      </nav>
    </template>
    <RemoveGameDialog
      :entry="removeTarget"
      @cancel="removeTarget = null"
      @confirm="remove($event)"
    />
  </section>
</template>
