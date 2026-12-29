<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
/** Searches the catalog for games to put on a list; `add` resolves to whether that worked. */
const props = defineProps<{
  /** IDs of the games that are already on the list. */
  listed: Set<string>;
  add: (game: GameCardModel) => Promise<boolean>;
}>();
const dialog = useTemplateRef<{ open: () => Promise<void> }>("dialog");
const id = useId();
const query = ref("");
const submitted = ref("");
const active = ref(false);
const pending = ref<string | null>(null);
const failed = ref(false);
function open() {
  query.value = "";
  submitted.value = "";
  failed.value = false;
  active.value = true;
  return dialog.value?.open();
}
defineExpose({ open });
// Typing suggests known games. Only a finished search asks for all games, as everywhere else.
const suggestions = useGameSuggestions(query, active);
const search = useGameSearch(
  submitted,
  active,
  (term, _cursor, signal) =>
    $fetch("/api/games", { query: { query: term, limit: 20 }, signal, retry: 0 }),
  {
    debounceMs: 0,
    retryPending: true,
    fetchPreview: (term, signal) =>
      $fetch("/api/games/suggestions", { query: { query: term }, signal, retry: 0 }),
  },
);
const term = computed(() => query.value.trim());
const searched = computed(() => !!submitted.value && submitted.value === term.value);
const status = computed(() => (searched.value ? search.status.value : suggestions.status.value));
const games = computed(() => {
  if (!searched.value) {
    return suggestions.games.value;
  }
  const hits = search.items.value.length ? search.items.value : search.previewItems.value;
  return hits.map((hit) => hit.game);
});
const message = computed(() => {
  if (status.value === "loading") {
    return "Spiele werden gesucht …";
  }
  if (status.value === "error") {
    return "Die Suche ist gerade nicht verfügbar. Bitte versuche es erneut.";
  }
  if (status.value !== "success" || games.value.length) {
    return "";
  }
  return searched.value
    ? "Keine Spiele gefunden. Versuche einen anderen Titel."
    : "Noch nichts dabei. Mit „Suchen“ findest du alle Spiele.";
});
async function submit() {
  if (term.value.length < 2) {
    return;
  }
  if (searched.value && search.status.value === "error") {
    await search.retry();
  }
  submitted.value = term.value;
}
async function choose(game: GameCardModel) {
  failed.value = false;
  pending.value = game.id;
  failed.value = !(await props.add(game));
  pending.value = null;
}
</script>

<template>
  <FormDialog ref="dialog" v-slot="{ close }" title="Spiele hinzufügen">
    <form role="search" class="mt-5 flex gap-2" @submit.prevent="submit()">
      <label class="sr-only" :for="`${id}-query`">Spiel suchen</label>
      <input
        :id="`${id}-query`"
        v-model="query"
        type="search"
        autofocus
        class="min-w-0"
        placeholder="Titel suchen …"
        minlength="2"
        maxlength="200"
        autocomplete="off"
        enterkeyhint="search"
      />
      <button type="submit" class="button-secondary" :disabled="term.length < 2">Suchen</button>
    </form>
    <output class="text-sm text-muted-foreground not-empty:mt-4">{{ message }}</output>
    <p v-if="failed" role="alert" class="mt-4 text-sm text-destructive">
      Das Spiel konnte nicht hinzugefügt werden. Bitte versuche es erneut.
    </p>
    <ul class="mt-3">
      <li v-for="game in games" :key="game.id" class="hairline flex items-center gap-3 py-2">
        <span class="w-9 flex-none"
          ><GameCover :src="game.coverUrl" :title="game.title" variant="dialog"
        /></span>
        <span class="grid min-w-0 flex-1 gap-0.5 leading-snug">
          <span class="text-sm font-medium wrap-anywhere">{{ game.title }}</span>
          <span class="truncate text-xs text-muted-foreground">{{
            game.platforms.map((platform) => platform.name).join(" · ")
          }}</span>
        </span>
        <span
          v-if="listed.has(game.id)"
          class="flex min-h-11 items-center gap-1.5 text-compact text-muted-foreground"
          ><AppIcon name="check" class="size-4" />Auf der Liste</span
        >
        <button
          v-else
          type="button"
          class="button-secondary grid w-11 flex-none place-items-center px-0"
          :aria-label="`${game.title} hinzufügen`"
          :disabled="!!pending"
          @click="choose(game)"
        >
          <AppIcon name="plus" />
        </button>
      </li>
    </ul>
    <div class="dialog-actions mt-6">
      <button type="button" @click="close()">Fertig</button>
    </div>
  </FormDialog>
</template>
