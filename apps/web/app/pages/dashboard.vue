<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
definePageMeta({ middleware: "auth" });
const route = useRoute();
const query = computed(() =>
  typeof route.query.query === "string" ? route.query.query.trim() : "",
);
const searching = computed(() => query.value.length >= 2 && query.value.length <= 200);
useHead({ title: () => (searching.value ? "Suche · Unplayd" : "Übersicht · Unplayd") });
const results = useTemplateRef<{ retry: () => Promise<void> }>("results");
async function search(term: string) {
  if (term === query.value) {
    await results.value?.retry();
    return;
  }
  await navigateTo({ path: "/dashboard", query: { query: term } });
}
async function showOverview() {
  if (route.query.query !== undefined) {
    await navigateTo("/dashboard");
  }
}
async function openSuggestion(game: GameCardModel, term: string) {
  await navigateTo({ path: `/games/${game.id}`, query: { query: term } });
}
</script>

<template>
  <div>
    <GameSearchField
      class="mb-8"
      :query="query"
      enabled
      @search="search"
      @select="openSuggestion"
      @clear="showOverview"
    />
    <GameSearchResults v-if="searching" ref="results" :query="query" />
    <LibraryOverview v-else />
  </div>
</template>
