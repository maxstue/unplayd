<script setup lang="ts">
import { countPlayedDays, type LibraryEventView } from "#shared/timeline";
/**
 * A year as a shelf: finished games stand in their month, the number below counts the days played. A month
 * with entries leads to its section of the diary.
 */
const props = defineProps<{ year: number; events: LibraryEventView[]; now: Date }>();
const route = useRoute();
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
      days: countPlayedDays(events),
      filled: events.length > 0,
      name: date.toLocaleDateString("de", { month: "short" }).replace(".", ""),
      current: props.year === props.now.getFullYear() && month === props.now.getMonth(),
    };
  }),
);
</script>

<template>
  <nav aria-label="Monate">
    <div class="grid min-h-30 grid-cols-12 max-tablet:min-h-21">
      <ShelfColumn
        v-for="{ month, games, days, filled, name, current } in months"
        :key="month"
        :games="games"
        :current="current"
        class="max-tablet:text-xs"
      >
        <NuxtLink
          v-if="filled"
          :to="{ query: route.query, hash: `#month-${month}` }"
          class="group/month block min-h-11 text-stage-foreground no-underline"
          ><strong
            class="block font-strong text-foreground underline-offset-3 group-hover/month:underline"
            >{{ name.slice(0, 3) }}</strong
          >
          <template v-if="days"
            >{{ days
            }}<span class="sr-only"> {{ days === 1 ? "Tag" : "Tage" }} gespielt</span></template
          ></NuxtLink
        >
        <span v-else class="block min-h-11">{{ name.slice(0, 3) }}</span>
      </ShelfColumn>
    </div>
    <p class="mt-2 text-sm text-stage-foreground">Cover: geschafft. Zahl: gespielte Tage.</p>
  </nav>
</template>
