<script setup lang="ts">
import { chartIds, chartLabels, chartSubtitle, type GameCharts } from "#shared/catalog";
import { chartRetry } from "~/composables/useChart";
/** What is going on in games beyond the own library; stays away while there is nothing to show. */
const { data, error, refresh } = useLazyFetch<GameCharts>("/api/games/charts", browserLoad);
const sections = computed(() =>
  chartIds.flatMap((id) => {
    const games = data.value?.[id];
    return games?.length
      ? [
          {
            id,
            title: chartLabels[id].title,
            games: games.map(({ game, releasedAt }) => ({
              game,
              subtitle: chartSubtitle(id, releasedAt),
            })),
          },
        ]
      : [];
  }),
);
// A refresh stores one list after the other, so ask again until it is through.
let attempts = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
watch(data, (charts) => {
  if (charts?.refreshPending && attempts < chartRetry.attempts) {
    attempts++;
    timer = setTimeout(() => void refresh(), chartRetry.delayMs);
  }
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <GameRow
    v-for="section in sections"
    :key="section.id"
    :title="section.title"
    :to="`/charts/${section.id}`"
    :games="section.games"
  />
  <output v-if="!data && !error" class="sr-only">Spiele-Neuigkeiten werden geladen …</output>
</template>
