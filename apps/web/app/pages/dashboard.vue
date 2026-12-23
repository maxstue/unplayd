<script setup lang="ts">
import type { LibraryPageView, LibraryOverview } from "#shared/library";
definePageMeta({ middleware: "auth" });
useHead({ title: "Dashboard · Unplayd" });
const {
  data: overview,
  error: overviewError,
  refresh: refreshOverview,
} = useLazyFetch<LibraryOverview>("/api/library/overview");
const requestFetch = useRequestFetch();
const notify = useNotify();
const saveStatus = useSaveStatus();
// Start the sections after hydration, as in the library; SSR renders their loading state.
const enabled = ref(false);
onMounted(() => {
  enabled.value = true;
});
function section(status: "playing" | "backlog", limit: number) {
  return useLibrary(
    computed(() => ({ status })),
    {
      list: (query, signal) =>
        requestFetch<LibraryPageView>("/api/library", { query: { ...query, limit }, signal }),
      status: saveStatus,
      favorite: (id, favorite) =>
        $fetch(`/api/library/${id}`, { method: "PATCH", body: { favorite } }),
      remove: (id) => $fetch<null>(`/api/library/${id}`, { method: "DELETE" }),
    },
    enabled,
    notify,
  );
}
const playing = section("playing", 3);
const backlog = section("backlog", 6);
const busy = computed(
  () =>
    !!(playing.pending.value || backlog.pending.value) ||
    playing.refreshing.value ||
    backlog.refreshing.value,
);
async function complete(list: typeof playing, gameId: string) {
  if (await list.mutate(gameId, { status: "completed" })) {
    void refreshOverview();
  }
}
const panelLink =
  "flex min-h-11 items-center justify-between border-b px-2 py-[0.65rem] text-compact font-medium text-foreground no-underline first:rounded-[0.3rem] first:border first:border-primary/20 first:bg-primary/7 first:text-primary last:border-b-0";
const summary = computed(() => [
  {
    label: "Spiele insgesamt",
    count: overview.value?.total,
    status: undefined,
    icon: "collection",
  },
  {
    label: "Gerade aktiv",
    count: overview.value?.statuses.playing,
    status: "playing",
    icon: "play",
  },
  {
    label: "Im Backlog",
    count: overview.value?.statuses.backlog,
    status: "backlog",
    icon: "bookmark",
  },
  {
    label: "Abgeschlossen",
    count: overview.value?.statuses.completed,
    status: "completed",
    icon: "check",
  },
]);
</script>

<template>
  <section class="grid gap-5" data-dense>
    <div class="flex items-center justify-between gap-4 max-phone:flex-wrap max-phone:items-start">
      <div>
        <h1 class="text-2xl max-phone:text-xl">Dein Dashboard</h1>
        <p class="mt-[0.4rem] text-md text-muted-foreground max-phone:text-compact">
          Deine Sammlung. Dein nächstes Abenteuer.
        </p>
      </div>
      <NuxtLink
        to="/"
        class="button inline-flex flex-none items-center gap-2 max-phone:min-h-10 max-phone:text-xs"
        ><svg
          class="size-5 flex-none"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        Spiel hinzufügen</NuxtLink
      >
    </div>
    <div v-if="overviewError" class="notice" role="alert">
      Die Übersicht ist gerade nicht verfügbar.
      <button type="button" class="button-link" @click="refreshOverview()">Erneut versuchen</button>
    </div>
    <nav
      v-else
      class="grid grid-cols-4 rounded-xl border bg-card max-tablet:grid-cols-2"
      aria-label="Deine Sammlung nach Status"
    >
      <NuxtLink
        v-for="item in summary"
        :key="item.label"
        :to="{ path: '/library', query: { status: item.status } }"
        class="flex min-h-[62px] items-center gap-[0.8rem] px-5 py-4 text-compact font-medium text-foreground no-underline not-first:border-l hover:bg-foreground/2 max-tablet:min-h-[58px] max-tablet:gap-[0.55rem] max-tablet:p-[0.8rem] max-tablet:text-xs max-tablet:nth-3:border-l-0 max-tablet:nth-[n+3]:border-t"
      >
        <svg
          class="size-5 flex-none text-primary"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            v-if="item.icon === 'collection'"
            d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"
          />
          <path v-else-if="item.icon === 'play'" d="m8 4 12 8-12 8V4Z" />
          <path v-else-if="item.icon === 'bookmark'" d="M6 4h12v17l-6-4-6 4V4Z" />
          <path v-else d="m5 12 4 4L19 6" /></svg
        ><span
          ><strong class="mr-[0.35rem] text-[1.1rem] font-strong">{{ item.count ?? "—" }}</strong>
          {{ item.label }}</span
        >
      </NuxtLink>
    </nav>
    <div class="grid grid-cols-[minmax(0,2fr)_minmax(250px,1fr)] gap-5 max-tablet:grid-cols-1">
      <DashboardGameSection
        title="Weiterspielen"
        :page="playing.page.value"
        :pending="playing.loading.value"
        :failed="playing.failed.value"
        status="playing"
        compact
        :busy="busy"
        :saving="playing.pending.value"
        @retry="playing.refresh()"
        @complete="complete(playing, $event.gameId)"
      />
      <aside class="panel" aria-labelledby="collection-title">
        <h2 id="collection-title" class="text-[1.0625rem]">Deine Bibliothek</h2>
        <p
          class="mt-[0.65rem] text-compact leading-[1.6] text-muted-foreground max-tablet:max-w-120"
        >
          Alles, was du spielst. Und alles, was noch auf dich wartet.
        </p>
        <nav class="mt-4" aria-label="Bibliothek entdecken">
          <NuxtLink to="/library" :class="panelLink"
            >Alle Spiele
            <svg
              class="size-5 flex-none"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <path d="m9 5 7 7-7 7" /></svg></NuxtLink
          ><NuxtLink :to="{ path: '/library', query: { status: 'paused' } }" :class="panelLink"
            >Pausiert
            <span v-if="overview" class="text-muted-foreground">{{
              overview.statuses.paused
            }}</span></NuxtLink
          ><NuxtLink :to="{ path: '/library', query: { status: 'completed' } }" :class="panelLink"
            >Abgeschlossen
            <span v-if="overview" class="text-muted-foreground">{{
              overview.statuses.completed
            }}</span></NuxtLink
          ><NuxtLink to="/next-game" :class="panelLink"
            >Nächstes Spiel würfeln
            <svg
              class="size-5 flex-none"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <path d="m9 5 7 7-7 7" /></svg></NuxtLink
          ><NuxtLink to="/" :class="panelLink"
            >Spiele entdecken
            <svg
              class="size-5 flex-none"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <path d="m9 5 7 7-7 7" /></svg
          ></NuxtLink>
        </nav>
      </aside>
    </div>
    <DashboardGameSection
      title="Aus deinem Backlog"
      subtitle="Dein nächstes Abenteuer wartet schon."
      :page="backlog.page.value"
      :pending="backlog.loading.value"
      :failed="backlog.failed.value"
      status="backlog"
      :busy="busy"
      :saving="backlog.pending.value"
      @retry="backlog.refresh()"
      @complete="complete(backlog, $event.gameId)"
    />
  </section>
</template>
