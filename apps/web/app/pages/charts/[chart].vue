<script setup lang="ts">
import { chartLabels, isChartId, type ChartId, type GameChartPage } from "#shared/catalog";
import { releaseDay } from "#shared/dates";
import type { LoadedChart } from "~/composables/useChart";
definePageMeta({
  middleware: "auth",
  key: (route) => route.path,
  validate: (route) => isChartId(route.params.chart),
});
const chart = useRoute().params.chart as ChartId;
const { title, description } = chartLabels[chart];
useHead({ title: `${title} · Unplayd` });
const { items, loading, failed, complete, loadMore } = useChart(
  useState<LoadedChart | null>(`chart:${chart}`, () => null),
  (cursor, signal) =>
    $fetch<GameChartPage>(`/api/games/charts/${chart}`, {
      query: cursor ? { cursor } : {},
      signal,
      retry: 0,
    }),
);
const knownEntries = useKnownEntries();
// Loads the next games shortly before the end of the list comes into view.
const end = useTemplateRef<HTMLElement>("end");
let observer: IntersectionObserver | undefined;
onMounted(() => {
  if (!items.value.length) {
    void loadMore();
  }
  observer = new IntersectionObserver(
    ([entry]) => {
      if (entry?.isIntersecting && !failed.value) {
        void loadMore();
      }
    },
    { rootMargin: "600px" },
  );
});
// Observing anew reports the position again, so a list that is still short keeps loading.
watch(
  [end, items],
  () => {
    observer?.disconnect();
    if (end.value) {
      observer?.observe(end.value);
    }
  },
  { flush: "post" },
);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <section aria-labelledby="chart-title" :aria-busy="loading">
    <PageBackground :loading="loading && !items.length" :src="items[0]?.game.coverUrl" />
    <NuxtLink
      to="/dashboard"
      class="mb-4 inline-flex min-h-11 items-center text-sm text-stage-foreground"
      >Zurück zur Übersicht</NuxtLink
    >
    <div class="mb-8">
      <h1 id="chart-title" class="text-heading">{{ title }}</h1>
      <p class="mt-2 text-stage-foreground">{{ description }}</p>
    </div>
    <h2 v-if="items.length" class="sr-only">Spiele</h2>
    <ul v-if="items.length" class="game-grid">
      <!-- The id is where the way back from a game leads. -->
      <li
        v-for="{ game, releasedAt, libraryEntry } in items"
        :id="`game-${game.id}`"
        :key="game.id"
        class="scroll-mt-24"
      >
        <GameCard
          :game="game"
          :return-to="`/charts/${chart}#game-${game.id}`"
          :subtitle="chart !== 'played' && releasedAt ? releaseDay(releasedAt) : undefined"
          :in-library="knownEntries[game.id] ?? !!libraryEntry"
        />
      </li>
    </ul>
    <p v-else-if="complete" class="state-message">
      Gerade gibt es hier nichts zu zeigen. Schau später noch einmal vorbei.
    </p>
    <div v-if="!complete" ref="end" class="mt-8 flex min-h-11 flex-wrap items-center gap-4">
      <template v-if="failed">
        <p role="alert">
          {{
            items.length
              ? "Weitere Spiele konnten nicht geladen werden."
              : "Die Spiele konnten nicht geladen werden."
          }}
        </p>
        <button type="button" class="button-secondary" @click="loadMore()">Erneut laden</button>
      </template>
      <output v-else class="text-stage-foreground">Spiele werden geladen …</output>
    </div>
  </section>
</template>
