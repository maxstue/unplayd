<script setup lang="ts">
import { chartLabels, type ChartId, type GameCharts } from "#shared/catalog";
import { releaseDay } from "#shared/dates";
/** What is going on in games beyond the own library; stays away while there is nothing to show. */
const { data, status, refresh } = useLazyFetch<GameCharts>("/api/games/charts", { server: false });
const sections = computed(() =>
  (Object.keys(chartLabels) as ChartId[]).flatMap((id) => {
    const games = data.value?.[id];
    return games?.length ? [{ id, title: chartLabels[id].title, games }] : [];
  }),
);
// The very first load may outlast the request, so ask again a few times.
const waiting = computed(() => !!data.value?.refreshPending && !sections.value.length);
let attempts = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
watch(data, () => {
  if (waiting.value && attempts < 3) {
    attempts++;
    timer = setTimeout(() => void refresh(), 4000);
  }
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <section v-for="section in sections" :key="section.id" :aria-labelledby="`${section.id}-title`">
    <div class="mb-2 flex min-h-11 items-center justify-between gap-4">
      <h2 :id="`${section.id}-title`">{{ section.title }}</h2>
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
          :subtitle="section.id !== 'played' && releasedAt ? releaseDay(releasedAt) : undefined"
        />
      </li>
    </ul>
  </section>
  <output v-if="!sections.length && status === 'pending'" class="sr-only"
    >Spiele-Neuigkeiten werden geladen …</output
  >
</template>
