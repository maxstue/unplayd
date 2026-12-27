<script setup lang="ts">
import { countEvenings, type LibraryEventView } from "#shared/timeline";
/** A year as a shelf: finished games stand in their month, the number below counts evenings. */
const props = defineProps<{ year: number; events: LibraryEventView[]; now: Date }>();
const months = computed(() =>
  Array.from({ length: 12 }, (_, month) => {
    const events = props.events.filter(
      ({ occurredAt }) => new Date(occurredAt).getMonth() === month,
    );
    const finished = events.filter(({ kind }) => kind === "completed").map(({ game }) => game);
    const date = new Date(props.year, month, 1);
    return {
      month,
      games: [...new Map(finished.map((game) => [game.id, game])).values()],
      evenings: countEvenings(events),
      name: date.toLocaleDateString("de", { month: "short" }).replace(".", ""),
      current: props.year === props.now.getFullYear() && month === props.now.getMonth(),
    };
  }),
);
</script>

<template>
  <div aria-hidden="true">
    <div class="grid min-h-30 grid-cols-12 max-tablet:min-h-21">
      <ShelfColumn
        v-for="{ month, games, evenings, name, current } in months"
        :key="month"
        :games="games"
        :current="current"
        class="max-tablet:text-xs"
      >
        <strong class="block font-strong text-foreground">{{ name.slice(0, 3) }}</strong
        >{{ evenings || "\u00a0" }}
      </ShelfColumn>
    </div>
    <p class="mt-2 text-sm text-stage-foreground">Cover: geschafft. Zahl: Abende.</p>
  </div>
</template>
