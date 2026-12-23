<script setup lang="ts">
import {
  libraryFilters,
  statusLabels,
  type LibraryPageView,
  type LibraryEntryView,
  type LibraryPlatforms,
} from "#shared/library";
definePageMeta({ middleware: "auth" });
useHead({ title: "Meine Bibliothek · Unplayd" });
const route = useRoute();
const router = useRouter();
const requestFetch = useRequestFetch();
const saveStatus = useSaveStatus();
const filters = computed(() => libraryFilters(route.query));
// Start interactive list state after hydration; SSR and the first client render share the loading state.
const enabled = ref(false);
onMounted(() => {
  enabled.value = true;
});
const { page, loading, refreshing, failed, pending, refresh, mutate } = useLibrary(
  filters,
  {
    list: (query, signal) =>
      requestFetch<LibraryPageView>("/api/library", { query: { ...query, limit: 24 }, signal }),
    status: saveStatus,
    favorite: (id, favorite) =>
      $fetch(`/api/library/${id}`, { method: "PATCH", body: { favorite } }),
    remove: (id) => $fetch<null>(`/api/library/${id}`, { method: "DELETE" }),
  },
  enabled,
  useNotify(),
);
const {
  data: platforms,
  error: platformsError,
  refresh: refreshPlatforms,
} = await useLazyFetch<LibraryPlatforms>("/api/library/platforms");
const knownEntries = useKnownEntries();
const removeTarget = ref<LibraryEntryView | null>(null);
const heading = ref<HTMLHeadingElement | null>(null);
async function remove(id: string) {
  removeTarget.value = null;
  if (await mutate(id)) {
    knownEntries.value[id] = false;
    void refreshPlatforms();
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
const filtered = computed(
  () => !!(filters.value.status || filters.value.platformId || filters.value.favorite),
);
function filter(key: "status" | "platformId" | "favorite", value: string) {
  return router.push({
    path: "/library",
    query: { ...filters.value, [key]: value || undefined, cursor: undefined },
  });
}
</script>

<template>
  <section data-dense>
    <div
      class="mb-6 flex items-center justify-between gap-4 max-phone:flex-wrap max-phone:items-start"
    >
      <div>
        <h1 ref="heading" class="text-2xl max-phone:text-xl" tabindex="-1">Meine Bibliothek</h1>
        <p class="mt-[0.6rem] text-sm leading-[1.6] text-muted-foreground">
          Deine Spiele. Dein Tempo.
        </p>
      </div>
      <NuxtLink to="/" class="button button-secondary max-phone:min-h-10 max-phone:text-xs"
        >Spiel hinzufügen</NuxtLink
      >
    </div>
    <div class="mb-5 flex flex-wrap items-end gap-3.5">
      <div
        class="min-w-[min(100%,12rem)] flex-[0_1_15rem] max-phone:min-w-0 max-phone:flex-[1_1_8rem]"
      >
        <label class="text-xs" for="library-status">Status</label
        ><select
          id="library-status"
          class="min-h-10 px-[0.7rem] py-[0.55rem] text-compact"
          :value="filters.status ?? ''"
          @change="filter('status', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">Alle Status</option>
          <option v-for="(label, value) in statusLabels" :key="value" :value="value">
            {{ label }}
          </option>
        </select>
      </div>
      <div
        class="min-w-[min(100%,12rem)] flex-[0_1_15rem] max-phone:min-w-0 max-phone:flex-[1_1_8rem]"
      >
        <label class="text-xs" for="library-platform">Plattform</label
        ><select
          id="library-platform"
          class="min-h-10 px-[0.7rem] py-[0.55rem] text-compact"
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
      </div>
      <label class="mb-0 flex min-h-10 items-center gap-2 text-xs"
        ><input
          class="min-h-[18px] w-[18px] accent-primary"
          type="checkbox"
          :checked="!!filters.favorite"
          @change="filter('favorite', ($event.target as HTMLInputElement).checked ? 'true' : '')"
        />
        Nur Favoriten</label
      >
      <NuxtLink v-if="filtered || filters.cursor" class="pb-[0.65rem] text-compact" to="/library"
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
      <div v-if="!page.items.length && !pending" class="state-message">
        <h2>
          {{
            filtered || filters.cursor
              ? "Keine Spiele auf dieser Seite"
              : "Deine Bibliothek wartet auf das erste Spiel"
          }}
        </h2>
        <p>
          {{
            filtered || filters.cursor
              ? "Ändere die Filter oder kehre zur ersten Seite zurück."
              : "Entdecke ein Spiel und füge es deiner Bibliothek hinzu."
          }}
        </p>
        <NuxtLink to="/" class="button mt-4 inline-block">Spiele entdecken</NuxtLink>
      </div>
      <TransitionGroup
        tag="ul"
        class="game-grid relative grid-cols-[repeat(auto-fill,minmax(145px,165px))] gap-x-[1.1rem] gap-y-6 max-phone:grid-cols-2 max-phone:gap-x-4 max-phone:gap-y-5"
        move-class="motion-safe:[transition:transform_200ms_ease,opacity_160ms_ease]"
        enter-active-class="motion-safe:[transition:transform_200ms_ease,opacity_160ms_ease]"
        leave-active-class="pointer-events-none absolute motion-safe:[transition:transform_200ms_ease,opacity_160ms_ease]"
        enter-from-class="transform-[scale(0.97)] opacity-0"
        leave-to-class="transform-[scale(0.97)] opacity-0"
        :aria-busy="!!pending || refreshing"
        @before-leave="freezeLeavingCard"
        @after-leave="clearLeavingCard"
        @leave-cancelled="clearLeavingCard"
      >
        <li v-for="entry in page.items" :key="entry.gameId">
          <LibraryEntryCard
            :entry="entry"
            :return-to="route.fullPath"
            :disabled="!!pending || refreshing"
            :saving="pending === entry.gameId"
            @status="mutate(entry.gameId, { status: $event })"
            @favorite="mutate(entry.gameId, { favorite: !entry.favorite })"
            @remove="removeTarget = entry"
          />
        </li>
      </TransitionGroup>
      <nav class="mt-8 flex flex-wrap items-center gap-4" aria-label="Bibliotheksseiten">
        <NuxtLink
          v-if="filters.cursor"
          class="flex min-h-11 items-center font-medium no-underline"
          :to="{ path: '/library', query: { ...filters, cursor: undefined } }"
          >Zur ersten Seite</NuxtLink
        ><NuxtLink
          v-if="page.nextCursor"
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
