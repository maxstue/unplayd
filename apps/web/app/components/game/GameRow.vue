<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
/** The first games of a list on the overview, with the way to all of them. */
defineProps<{
  title: string;
  /** The page with the whole list. */
  to: string;
  games: { game: GameCardModel; subtitle?: string }[];
}>();
const titleId = useId();
</script>

<template>
  <section :aria-labelledby="titleId">
    <div class="mb-2 flex min-h-11 items-center justify-between gap-4">
      <h2 :id="titleId" class="text-lg">{{ title }}</h2>
      <NuxtLink
        :to="to"
        :aria-label="`Mehr anzeigen: ${title}`"
        class="button button-ghost more-link flex-none"
        >Mehr anzeigen<AppIcon name="forward"
      /></NuxtLink>
    </div>
    <!-- One row everywhere; narrow screens swipe it, with the next cover peeking in. -->
    <ul
      class="grid grid-cols-6 gap-6 max-tablet:-mx-6 max-tablet:flex max-tablet:snap-x max-tablet:scroll-px-6 max-tablet:gap-4 max-tablet:overflow-x-auto max-tablet:px-6 max-tablet:py-1.5 max-phone:-mx-4 max-phone:scroll-px-4 max-phone:px-4"
    >
      <li
        v-for="{ game, subtitle } in games"
        :key="game.id"
        class="min-w-0 max-tablet:w-[clamp(6rem,26vw,9rem)] max-tablet:flex-none max-tablet:snap-start"
      >
        <GameCard :game="game" return-to="/dashboard" :subtitle="subtitle" />
      </li>
    </ul>
  </section>
</template>
