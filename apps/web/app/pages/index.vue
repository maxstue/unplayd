<script setup lang="ts">
import type { SearchHit } from "#shared/catalog";
const route = useRoute();
const router = useRouter();
const { isSignedIn, isLoaded } = useAuth();
const query = computed(() => (typeof route.query.query === "string" ? route.query.query : ""));
const enabled = computed(() => Boolean(isLoaded.value && isSignedIn.value));
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
const searchEnabled = computed(() => mounted.value && enabled.value);
const { items, previewItems, status, nextCursor, loadingMore, moreError, retry, loadMore } =
  useGameSearch(
    query,
    searchEnabled,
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
const visibleItems = computed(() => (items.value.length ? items.value : previewItems.value));
async function submitSearch(term: string) {
  if (term === query.value) {
    await retry();
    return;
  }
  await router.push({ path: "/", query: { ...route.query, query: term } });
}
async function openSuggestion(game: { id: string }, term: string) {
  await navigateTo({ path: `/games/${game.id}`, query: { query: term } });
}
const knownEntries = useKnownEntries();
// Confirmed or pending toggles of this search; the hits keep the state from loading time.
const favorites = ref<Record<string, boolean>>({});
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
useHead({ title: "Spiele entdecken · Unplayd" });
</script>

<template>
  <section aria-labelledby="discover-title">
    <div class="mb-8">
      <h1 id="discover-title">Finde dein nächstes Spiel.</h1>
      <p class="mt-[0.6rem] leading-relaxed text-muted-foreground">
        Entdecke Spiele und mach sie zu deiner Sammlung.
      </p>
    </div>
    <template v-if="enabled">
      <GameSearchField
        :query="query"
        :enabled="enabled"
        @search="submitSearch"
        @select="openSuggestion"
      />
      <section
        class="mt-10"
        aria-labelledby="results-title"
        :aria-busy="status === 'loading' || loadingMore"
      >
        <div class="mb-6 border-b pb-4">
          <h2 id="results-title" class="wrap-anywhere">
            {{ query ? `Suchergebnisse für „${query}“` : "Suchergebnisse" }}
          </h2>
          <output
            v-if="status === 'success'"
            class="mt-[0.35rem] text-compact text-muted-foreground"
          >
            {{ items.length }} {{ items.length === 1 ? "Spiel" : "Spiele"
            }}{{ nextCursor ? " · weitere verfügbar" : "" }}
          </output>
        </div>
        <output v-if="status === 'loading'" class="state-message">
          {{ visibleItems.length ? "Suche nach weiteren Treffern …" : "Spiele werden gesucht …" }}
        </output>
        <div v-else-if="status === 'error'" role="alert" class="state-message">
          <p>Die Suche ist gerade nicht verfügbar. Bitte versuche es erneut.</p>
          <button type="button" class="mt-4" @click="retry()">Erneut versuchen</button>
        </div>
        <output v-else-if="status === 'success' && !items.length" class="state-message">
          Keine Spiele gefunden. Versuche einen anderen Titel.
        </output>
        <p v-else-if="status === 'idle'" class="text-muted-foreground">Deine Suche beginnt hier.</p>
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
                {{ hit.childCounts.reduce((count, group) => count + group.count, 0) }} Editionen
                &amp; Zusatzinhalte
              </p>
            </GameCard>
          </li>
        </ul>
        <div v-if="nextCursor" class="mt-8 flex flex-wrap items-center gap-4">
          <p v-if="moreError" role="alert" class="text-destructive">
            Weitere Spiele konnten nicht geladen werden.
          </p>
          <button
            type="button"
            class="button-secondary"
            :disabled="loadingMore"
            @click="loadMore()"
          >
            {{
              loadingMore ? "Wird geladen …" : moreError ? "Erneut laden" : "Weitere Spiele laden"
            }}
          </button>
        </div>
      </section>
    </template>
    <output v-else-if="!isLoaded" class="state-message">Unplayd wird geladen …</output>
    <div v-else class="state-message">
      <p>Melde dich an, um Spiele zu suchen und deine eigene Bibliothek aufzubauen.</p>
      <NuxtLink class="button mt-4 inline-block" to="/sign-in">Anmelden</NuxtLink>
      <NuxtLink class="button button-secondary mt-4 inline-block" to="/sign-up"
        >Konto erstellen</NuxtLink
      >
    </div>
  </section>
</template>
