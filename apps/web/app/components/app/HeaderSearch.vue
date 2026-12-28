<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
/**
 * The catalog search in the header of every signed-in page. Wide screens always show the field;
 * narrower ones show it on the overview and behind a button elsewhere.
 */
const route = useRoute();
const search = useShowResults();
const onOverview = computed(() => route.path === "/dashboard");
// A game page keeps the term it was found with, so the way back to the results stays visible.
const query = computed(() =>
  (onOverview.value || route.path.startsWith("/games/")) && typeof route.query.query === "string"
    ? route.query.query.trim()
    : "",
);
const opened = ref(false);
const field = useTemplateRef<{ focus: () => void }>("field");
watch(
  () => route.fullPath,
  () => {
    opened.value = false;
  },
);
async function openField() {
  opened.value = true;
  await nextTick();
  field.value?.focus();
}
useCommands(() => [
  {
    id: "search",
    label: "Spiel suchen",
    group: "Allgemein",
    keywords: "hinzufügen finden",
    hotkey: "/",
    run: openField,
  },
]);
async function open(game: GameCardModel, term: string) {
  await navigateTo({ path: `/games/${game.id}`, query: { query: term } });
}
async function clear() {
  if (onOverview.value && route.query.query !== undefined) {
    await navigateTo("/dashboard");
  }
}
</script>

<template>
  <button
    v-if="!onOverview"
    type="button"
    class="ml-auto grid size-[44px] flex-none place-items-center rounded-full bg-foreground/10 p-0 text-foreground hover:bg-foreground/20 stage:hidden"
    aria-label="Suche"
    :aria-expanded="opened"
    @click="opened ? (opened = false) : openField()"
  >
    <AppIcon :name="opened ? 'close' : 'search'" />
  </button>
  <GameSearchField
    ref="field"
    class="max-stage:order-last max-stage:mb-3 max-stage:basis-full stage:ml-auto stage:w-72 stage:min-w-0 stage:focus-within:w-96 stage:motion-safe:transition-[width]"
    :class="!onOverview && !opened && 'max-stage:hidden'"
    :query="query"
    @search="search"
    @select="open"
    @clear="clear"
  />
</template>
