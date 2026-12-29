<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
import { gameCount, listGroupOf, moved } from "#shared/lists";
import type {
  GameListDraft,
  GameListItem,
  GameListItemPatch,
  GameListPatch,
  GameListView,
  ListGroup,
} from "#shared/lists";
definePageMeta({ middleware: "auth" });
const route = useRoute();
const id = route.params.listId as string;
const path = `/lists/${id}`;
const { data: list, error, refresh } = useLazyFetch<GameListView>(`/api${path}`, browserLoad);
useReturn(() => refresh());
useHead({ title: () => `${list.value?.name ?? "Liste"} · Unplayd` });
const notify = useNotify();
const { track } = useAnalytics();
const group = ref<ListGroup | null>(null);
// A group can lose its last game.
watch(list, (value) => {
  if (group.value && !value?.items.some((item) => listGroupOf(item) === group.value)) {
    group.value = null;
  }
});
const listed = computed(() => new Set(list.value?.items.map(({ game }) => game.id)));

async function patchList(patch: GameListPatch) {
  try {
    list.value = await $fetch<GameListView>(`/api${path}`, { method: "PATCH", body: patch });
    return true;
  } catch {
    return false;
  }
}
const saveTexts = (draft: GameListDraft) => patchList(draft);
async function share(shared: boolean) {
  const saved = await patchList({ shared });
  if (saved && shared) {
    track("list_shared", {});
  }
  return saved;
}

// Changes of the games go out one after the other, because a position counts from the order before.
let queue: Promise<unknown> = Promise.resolve();
function send(gameId: string, method: "PUT" | "PATCH" | "DELETE", body?: GameListItemPatch) {
  const sent = queue.then(async () => {
    try {
      await $fetch<null>(`/api${path}/games/${gameId}`, { method, body });
      return true;
    } catch {
      return false;
    }
  });
  queue = sent;
  return sent;
}
function showItems(items: GameListItem[]) {
  if (list.value) {
    list.value = { ...list.value, items };
  }
}
async function add(game: GameCardModel) {
  const saved = await send(game.id, "PUT");
  if (saved) {
    await refresh();
  }
  return saved;
}
async function move(from: number, to: number) {
  const item = list.value?.items[from];
  if (!item) {
    return;
  }
  showItems(moved(list.value!.items, from, to));
  if (!(await send(item.game.id, "PATCH", { position: to + 1 }))) {
    notify.error("Die Reihenfolge konnte nicht gespeichert werden. Bitte versuche es erneut.", id);
    await refresh();
  }
}
async function saveItem(item: GameListItem, patch: GameListItemPatch) {
  const saved = await send(item.game.id, "PATCH", patch);
  if (saved) {
    await refresh();
  }
  return saved;
}
const itemToRemove = ref<GameListItem>();
async function removeItem() {
  const item = itemToRemove.value!;
  itemToRemove.value = undefined;
  if (await send(item.game.id, "DELETE")) {
    showItems(list.value!.items.filter(({ game }) => game.id !== item.game.id));
    notify.success(`„${item.game.title}“ steht nicht mehr auf der Liste.`, id);
  } else {
    notify.error(
      `„${item.game.title}“ konnte nicht entfernt werden. Bitte versuche es erneut.`,
      id,
    );
  }
}
const deleting = ref(false);
async function removeList() {
  deleting.value = false;
  try {
    await $fetch<null>(`/api${path}`, { method: "DELETE" });
    notify.success(`„${list.value?.name}“ wurde gelöscht.`, id);
    await navigateTo("/lists", { replace: true });
  } catch {
    notify.error("Die Liste konnte nicht gelöscht werden. Bitte versuche es erneut.", id);
  }
}
const editDialog = useTemplateRef<{ open: () => void }>("editDialog");
const shareDialog = useTemplateRef<{ open: () => void }>("shareDialog");
const addDialog = useTemplateRef<{ open: () => void }>("addDialog");
const itemDialog = useTemplateRef<{
  open: (item: GameListItem, position: number, count: number) => void;
}>("itemDialog");
useCommands(() =>
  list.value
    ? [
        {
          id: "list-add",
          label: "Spiele hinzufügen",
          group: "Auf dieser Seite",
          run: () => addDialog.value?.open(),
        },
        {
          id: "list-share",
          label: "Liste teilen",
          group: "Auf dieser Seite",
          keywords: "Link freigeben",
          run: () => shareDialog.value?.open(),
        },
        {
          id: "list-edit",
          label: "Liste bearbeiten",
          group: "Auf dieser Seite",
          keywords: "Name Beschreibung Rangliste umbenennen",
          run: () => editDialog.value?.open(),
        },
      ]
    : [],
);
</script>

<template>
  <section>
    <PageBackground :loading="!list && !error" :src="list?.items[0]?.game.coverUrl" />
    <NuxtLink to="/lists" class="inline-flex min-h-11 items-center text-sm text-stage-foreground"
      >Zurück zu deinen Listen</NuxtLink
    >
    <div v-if="error && !list" role="alert" class="state-message">
      <h1 class="text-foreground">
        {{ error.statusCode === 404 ? "Liste nicht gefunden" : "Liste nicht verfügbar" }}
      </h1>
      <p class="mt-2">
        {{
          error.statusCode === 404
            ? "Diese Liste gibt es nicht mehr."
            : "Die Liste konnte nicht geladen werden. Bitte versuche es erneut."
        }}
      </p>
      <button v-if="error.statusCode !== 404" type="button" class="mt-4" @click="refresh()">
        Erneut versuchen
      </button>
    </div>
    <output v-else-if="!list" class="state-message">Liste wird geladen …</output>
    <template v-else>
      <ListHeader :list="list" />
      <div class="mt-6 mb-8 flex flex-wrap gap-2">
        <button
          type="button"
          class="inline-flex items-center gap-2 max-phone:px-3"
          :class="{ 'button-secondary': list.items.length }"
          @click="addDialog?.open()"
        >
          <AppIcon class="max-phone:hidden" name="plus" />Spiele hinzufügen
        </button>
        <button
          type="button"
          class="button-secondary inline-flex items-center gap-2 max-phone:px-3"
          @click="shareDialog?.open()"
        >
          <AppIcon class="max-phone:hidden" name="link" />{{ list.shareId ? "Geteilt" : "Teilen" }}
        </button>
        <button
          type="button"
          class="button-secondary inline-flex items-center gap-2 max-phone:px-3"
          @click="editDialog?.open()"
        >
          <AppIcon class="max-phone:hidden" name="edit" />Bearbeiten
        </button>
      </div>
      <p v-if="!list.items.length" class="state-message">
        Noch steht hier nichts. Du kannst jedes Spiel hinzufügen, auch wenn es nicht in deiner
        Bibliothek ist.
      </p>
      <div v-else class="list-layout">
        <ListStats v-model:group="group" :items="list.items" :return-to="path" />
        <ListGames
          :items="list.items"
          :ranked="list.ranked"
          :group="group"
          :return-to="path"
          editable
          personal
          @move="move"
          @edit="(item, index) => itemDialog?.open(item, index + 1, list!.items.length)"
          @remove="itemToRemove = $event"
        />
      </div>
      <button
        type="button"
        class="button-ghost mt-12 -ml-4 text-destructive"
        @click="deleting = true"
      >
        Liste löschen
      </button>
      <ListDialog ref="editDialog" :list="list" :save="saveTexts" />
      <ShareListDialog
        ref="shareDialog"
        :name="list.name"
        :share-id="list.shareId"
        :share="share"
      />
      <AddGamesDialog ref="addDialog" :listed="listed" :add="add" />
      <ListItemDialog ref="itemDialog" :save="saveItem" />
      <RemoveDialog
        v-if="itemToRemove"
        :game="itemToRemove.game"
        heading="Von der Liste nehmen?"
        action="Von der Liste nehmen"
        @cancel="itemToRemove = undefined"
        @confirm="removeItem()"
        >„{{ itemToRemove.game.title }}“ verschwindet von dieser Liste{{
          itemToRemove.note ? ", samt deiner Notiz dazu" : ""
        }}. In deiner Bibliothek ändert sich nichts.</RemoveDialog
      >
      <RemoveDialog
        v-if="deleting"
        :game="{ title: list.name, coverUrl: list.items[0]?.game.coverUrl ?? null }"
        heading="Liste löschen?"
        action="Liste löschen"
        @cancel="deleting = false"
        @confirm="removeList()"
        >„{{ list.name }}“ mit {{ gameCount(list.items.length) }} wird gelöscht{{
          list.shareId ? ", und der geteilte Link führt ins Leere" : ""
        }}. In deiner Bibliothek ändert sich nichts.</RemoveDialog
      >
    </template>
  </section>
</template>
