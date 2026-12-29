<script setup lang="ts">
import type { SearchHit } from "#shared/catalog";
/** Catalog hits for a search term, with the favorite toggle on each card. */
const props = defineProps<{ query: string }>();
const query = computed(() => props.query);
// Search only in the browser; until then the status is idle and shown as loading.
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
const { items, previewItems, status, nextCursor, loadingMore, moreError, retry, loadMore } =
  useGameSearch(
    query,
    mounted,
    (term, cursor, signal) =>
      $fetch("/api/games", {
        query: { query: term, limit: 24, ...(cursor ? { cursor } : {}) },
        signal,
        retry: 0,
      }),
    {
      debounceMs: 0,
      retryPending: true,
      fetchPreview: (term, signal) =>
        $fetch("/api/games/suggestions", { query: { query: term }, signal, retry: 0 }),
    },
  );
const { track } = useAnalytics();
watch(status, (value) => {
  if (value === "success") {
    track("search_performed", { results: items.value.length });
  }
});
const loading = computed(() => status.value === "idle" || status.value === "loading");
const visibleItems = computed(() => (items.value.length ? items.value : previewItems.value));
defineExpose({ retry });
const knownEntries = useKnownEntries();
// Confirmed or pending toggles, also from a game opened here; the hits keep the state from loading time.
const favorites = useKnownFavorites();
favorites.value = {};
const favoritePending = ref<string | null>(null);
const notify = useNotify();
watch(query, () => {
  favorites.value = {};
});
function isFavorite(hit: SearchHit) {
  return favorites.value[hit.game.id] ?? hit.libraryEntry?.favorite ?? false;
}
function inLibrary(hit: SearchHit) {
  return knownEntries.value[hit.game.id] ?? (favorites.value[hit.game.id] || !!hit.libraryEntry);
}
async function toggleFavorite(hit: SearchHit) {
  if (favoritePending.value) {
    return;
  }
  const id = hit.game.id;
  const favorite = !isFavorite(hit);
  const added = favorite && !inLibrary(hit);
  favoritePending.value = id;
  favorites.value[id] = favorite;
  try {
    await $fetch(`/api/library/${id}`, { method: "PATCH", body: { favorite } });
    if (favorite) {
      knownEntries.value[id] = true;
    }
    if (added) {
      track("game_added", { source: "favorite" });
    }
    notify.success(
      favorite
        ? `„${hit.game.title}“ als Favorit gespeichert.`
        : `„${hit.game.title}“ aus Favoriten entfernt.`,
      `library:${id}`,
    );
  } catch {
    favorites.value[id] = !favorite;
    notify.error(
      `„${hit.game.title}“ konnte nicht gespeichert werden. Bitte versuche es erneut.`,
      `library:${id}`,
    );
  } finally {
    favoritePending.value = null;
  }
}
</script>

<template>
  <section aria-labelledby="results-title" :aria-busy="loading || loadingMore">
    <h1 class="sr-only">Suche</h1>
    <PageBackground
      :loading="loading && !visibleItems.length"
      :src="visibleItems[0]?.game.coverUrl"
    />
    <div class="mb-6">
      <h2 id="results-title" class="wrap-anywhere">Suchergebnisse für „{{ query }}“</h2>
      <output v-if="status === 'success'" class="mt-[0.35rem] text-compact text-stage-foreground">
        {{ items.length }} {{ items.length === 1 ? "Spiel" : "Spiele"
        }}{{ nextCursor ? " · weitere verfügbar" : "" }}
      </output>
    </div>
    <output v-if="loading" class="state-message">
      {{ visibleItems.length ? "Suche nach weiteren Treffern …" : "Spiele werden gesucht …" }}
    </output>
    <div v-else-if="status === 'error'" role="alert" class="state-message">
      <p>Die Suche ist gerade nicht verfügbar. Bitte versuche es erneut.</p>
      <button type="button" class="mt-4" @click="retry()">Erneut versuchen</button>
    </div>
    <output v-else-if="status === 'success' && !items.length" class="state-message">
      Keine Spiele gefunden. Versuche einen anderen Titel.
    </output>
    <ul v-if="visibleItems.length" class="game-grid">
      <li v-for="hit in visibleItems" :key="hit.game.id">
        <GameCard
          :game="hit.game"
          :in-library="inLibrary(hit)"
          :favorite="isFavorite(hit)"
          :favorite-disabled="!!favoritePending"
          @favorite="toggleFavorite(hit)"
        >
          <details
            v-if="hit.matchedChildren.length"
            class="mt-2 text-[0.8rem] leading-normal text-muted-foreground"
          >
            <summary class="cursor-pointer py-1">
              {{ hit.matchedChildren.length }} passende Zusatzinhalte
            </summary>
            <ul class="list-[circle] pl-4">
              <li v-for="child in hit.matchedChildren" :key="child.id">
                <NuxtLink :to="{ path: `/games/${child.id}`, query: { query } }">{{
                  child.title
                }}</NuxtLink>
              </li>
            </ul>
          </details>
          <p v-else-if="hit.childCounts.length" class="game-meta">
            {{ hit.childCounts.reduce((count, group) => count + group.count, 0) }} Editionen &amp;
            Zusatzinhalte
          </p>
        </GameCard>
      </li>
    </ul>
    <div v-if="nextCursor" class="mt-8 flex flex-wrap items-center gap-4">
      <p v-if="moreError" role="alert" class="text-destructive">
        Weitere Spiele konnten nicht geladen werden.
      </p>
      <button type="button" class="button-secondary" :disabled="loadingMore" @click="loadMore()">
        {{ loadingMore ? "Wird geladen …" : moreError ? "Erneut laden" : "Weitere Spiele laden" }}
      </button>
    </div>
  </section>
</template>
