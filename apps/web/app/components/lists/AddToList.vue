<script setup lang="ts">
import {
  gameCount,
  listNameMaxLength,
  type GameListSummary,
  type GameListsView,
  type GameListView,
} from "#shared/lists";
/** Button that opens the user's lists to put a game on them or take it off, or on a new one. */
const props = defineProps<{ game: { id: string; title: string } }>();
const dialog = useTemplateRef<{ open: () => Promise<void> }>("dialog");
const id = useId();
const lists = ref<GameListSummary[]>();
const loadFailed = ref(false);
const failed = ref(false);
const pending = ref(false);
const name = ref("");
const { track } = useAnalytics();
async function load() {
  loadFailed.value = false;
  try {
    const { items } = await $fetch<GameListsView>("/api/lists", {
      query: { gameId: props.game.id },
      retry: 0,
    });
    lists.value = items;
  } catch {
    loadFailed.value = true;
  }
}
async function open() {
  lists.value = undefined;
  failed.value = false;
  name.value = "";
  void load();
  await dialog.value?.open();
}
defineExpose({ open });
async function save(task: () => Promise<void>) {
  if (pending.value) {
    return;
  }
  failed.value = false;
  pending.value = true;
  try {
    await task();
  } catch {
    failed.value = true;
  } finally {
    pending.value = false;
  }
}
async function toggle(list: GameListSummary, event: Event) {
  await save(async () => {
    const hasGame = !list.hasGame;
    const change = (value: boolean) => {
      list.hasGame = value;
      list.games += value ? 1 : -1;
    };
    change(hasGame);
    try {
      await $fetch<null>(`/api/lists/${list.id}/games/${props.game.id}`, {
        method: hasGame ? "PUT" : "DELETE",
      });
    } catch (cause) {
      change(!hasGame);
      throw cause;
    }
  });
  // The box already changed by itself, also when nothing was saved.
  (event.target as HTMLInputElement).checked = list.hasGame;
}
const create = () =>
  save(async () => {
    const { items, ...list } = await $fetch<GameListView>("/api/lists", {
      method: "POST",
      body: { name: name.value.trim(), gameId: props.game.id },
    });
    track("list_created", {});
    name.value = "";
    lists.value?.unshift({
      ...list,
      games: items.length,
      completed: 0,
      coverUrls: [],
      hasGame: true,
    });
  });
</script>

<template>
  <div>
    <button
      type="button"
      class="button-secondary inline-flex items-center gap-2"
      aria-haspopup="dialog"
      @click="open()"
    >
      <AppIcon name="list" />Zu Liste hinzufügen
    </button>
    <FormDialog ref="dialog" v-slot="{ close }" title="Zu Liste hinzufügen" :subtitle="game.title">
      <div v-if="loadFailed" role="alert" class="mt-5 text-sm">
        <p class="mb-3">Deine Listen konnten nicht geladen werden.</p>
        <button type="button" class="button-secondary" @click="load()">Erneut versuchen</button>
      </div>
      <output v-else-if="!lists" class="mt-5 text-sm text-muted-foreground"
        >Listen werden geladen …</output
      >
      <template v-else>
        <ul v-if="lists.length" class="mt-4 max-h-[40dvh] overflow-y-auto">
          <li v-for="list in lists" :key="list.id" class="hairline">
            <label
              class="mb-0 flex min-h-12 cursor-pointer items-center gap-3 px-1 py-2 text-foreground"
            >
              <input
                type="checkbox"
                class="size-5 min-h-0 flex-none accent-brand"
                :checked="list.hasGame"
                :aria-disabled="pending"
                @change="toggle(list, $event)"
              />
              <span class="min-w-0 flex-1 font-medium wrap-anywhere">{{ list.name }}</span>
              <span class="flex-none text-compact text-muted-foreground">{{
                gameCount(list.games)
              }}</span>
            </label>
          </li>
        </ul>
        <p v-else class="mt-4 text-sm text-muted-foreground">
          Du hast noch keine Liste. Gib ihr einen Namen, dann steht das Spiel gleich darauf.
        </p>
        <form class="mt-4 flex items-end gap-2" @submit.prevent="name.trim() && create()">
          <div class="min-w-0 flex-1">
            <label class="font-medium" :for="`${id}-name`">Neue Liste</label>
            <input
              :id="`${id}-name`"
              v-model="name"
              :maxlength="listNameMaxLength"
              placeholder="Name der Liste"
              autocomplete="off"
            />
          </div>
          <button type="submit" class="button-secondary" :disabled="pending || !name.trim()">
            Anlegen
          </button>
        </form>
      </template>
      <p v-if="failed" role="alert" class="mt-4 text-sm text-destructive">
        Das konnte nicht gespeichert werden. Bitte versuche es erneut.
      </p>
      <div class="dialog-actions mt-6">
        <button type="button" @click="close()">Fertig</button>
      </div>
    </FormDialog>
  </div>
</template>
