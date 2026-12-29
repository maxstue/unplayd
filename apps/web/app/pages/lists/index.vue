<script setup lang="ts">
import type { LibraryOverview } from "#shared/library";
import type { GameListDraft, GameListsView, GameListView } from "#shared/lists";
definePageMeta({ middleware: "auth", viewTransition: { types: tabChange } });
useHead({ title: "Listen · Unplayd" });
const { data, error, refresh } = useLazyFetch<GameListsView>("/api/lists", browserLoad);
const { data: overview, refresh: refreshOverview } = useLazyFetch<LibraryOverview>(
  "/api/library/overview",
  browserLoad,
);
useReturn(() => void Promise.all([refresh(), refreshOverview()]));
const dialog = useTemplateRef<{ open: () => void }>("dialog");
const { track } = useAnalytics();
async function create(draft: GameListDraft) {
  try {
    const { id } = await $fetch<GameListView>("/api/lists", { method: "POST", body: draft });
    track("list_created", {});
    await navigateTo(`/lists/${id}`);
    return true;
  } catch {
    return false;
  }
}
useCommands(() => [
  {
    id: "new-list",
    label: "Neue Liste",
    group: "Auf dieser Seite",
    keywords: "anlegen erstellen",
    run: () => dialog.value?.open(),
  },
]);
</script>

<template>
  <section>
    <PageBackground
      :loading="!data && !error"
      :src="data?.items.find((list) => list.coverUrls.length)?.coverUrls[0]"
    />
    <h1 class="sr-only">Listen</h1>
    <LibraryTabs :overview="overview" />
    <div v-if="data?.items.length" class="mt-5 mb-7">
      <button
        type="button"
        class="button-secondary inline-flex items-center gap-2"
        @click="dialog?.open()"
      >
        <AppIcon name="plus" />Neue Liste
      </button>
    </div>
    <div v-if="error && !data" role="alert" class="state-message">
      <p>Deine Listen konnten nicht geladen werden.</p>
      <button type="button" class="mt-4" @click="refresh()">Erneut versuchen</button>
    </div>
    <output v-else-if="!data" class="state-message">Listen werden geladen …</output>
    <div v-else-if="!data.items.length" class="state-message">
      <h2 class="text-foreground">Noch keine Listen</h2>
      <p class="mt-1">
        Sammle Spiele zu einem Thema, zum Beispiel deine Top 10 oder Spiele für lange Abende. Eine
        Liste bleibt privat, bis du sie mit einem Link teilst.
      </p>
      <button type="button" class="mt-4 inline-flex items-center gap-2" @click="dialog?.open()">
        <AppIcon name="plus" />Neue Liste
      </button>
    </div>
    <ul
      v-else
      class="grid grid-cols-3 gap-x-8 gap-y-10 max-stage:grid-cols-2 max-phablet:grid-cols-1"
    >
      <li v-for="list in data.items" :key="list.id"><ListCard :list="list" /></li>
    </ul>
    <ListDialog ref="dialog" :save="create" />
  </section>
</template>
