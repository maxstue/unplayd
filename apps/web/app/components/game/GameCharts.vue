<script setup lang="ts">
import { chartIds, chartLabels, chartSubtitle, type GameCharts } from "#shared/catalog";
import { chartRetry } from "~/composables/useChart";
/** What is going on in games beyond the own library; stays away while there is nothing to show. */
const { data, error, refresh } = useLazyFetch<GameCharts>("/api/games/charts", { server: false });
const sections = computed(() =>
  chartIds.flatMap((id) => {
    const games = data.value?.[id];
    return games?.length ? [{ id, title: chartLabels[id].title, games }] : [];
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
  <section v-for="section in sections" :key="section.id" :aria-labelledby="`${section.id}-title`">
    <div class="mb-2 flex min-h-11 items-center justify-between gap-4">
      <h2 :id="`${section.id}-title`" class="text-lg">{{ section.title }}</h2>
      <NuxtLink
        :to="`/charts/${section.id}`"
        :aria-label="`Mehr anzeigen: ${section.title}`"
        class="button button-ghost more-link flex-none"
        >Mehr anzeigen<AppIcon name="forward"
      /></NuxtLink>
    </div>
    <!-- One row everywhere; narrow screens swipe it, with the next cover peeking in. -->
    <ul
      class="grid grid-cols-6 gap-6 max-tablet:-mx-6 max-tablet:flex max-tablet:snap-x max-tablet:scroll-px-6 max-tablet:gap-4 max-tablet:overflow-x-auto max-tablet:px-6 max-tablet:py-1.5 max-phone:-mx-4 max-phone:scroll-px-4 max-phone:px-4"
    >
      <li
        v-for="{ game, releasedAt } in section.games"
        :key="game.id"
        class="min-w-0 max-tablet:w-[clamp(6rem,26vw,9rem)] max-tablet:flex-none max-tablet:snap-start"
      >
        <GameCard
          :game="game"
          return-to="/dashboard"
          :subtitle="chartSubtitle(section.id, releasedAt)"
        />
      </li>
    </ul>
  </section>
  <output v-if="!data && !error" class="sr-only">Spiele-Neuigkeiten werden geladen …</output>
</template>
