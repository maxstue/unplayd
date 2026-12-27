<script setup lang="ts">
import { countEvenings, evenings as eveningsText, type LibraryEventView } from "#shared/timeline";
/**
 * A year as a shelf: finished games stand in their month, the number below counts evenings. A month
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
      evenings: countEvenings(events),
      filled: events.length > 0,
      fullName: date.toLocaleDateString("de", { month: "long" }),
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
        v-for="{ month, games, evenings, filled, name, fullName, current } in months"
        :key="month"
        :games="games"
        :current="current"
        class="max-tablet:text-xs"
      >
        <NuxtLink
          v-if="filled"
          :to="{ query: route.query, hash: `#month-${month}` }"
          :aria-label="evenings ? `${fullName}, ${eveningsText(evenings)}` : fullName"
          class="group/month block min-h-11 text-stage-foreground no-underline"
          ><strong
            class="block font-strong text-foreground underline-offset-3 group-hover/month:underline"
            >{{ name.slice(0, 3) }}</strong
          >{{ evenings || "" }}</NuxtLink
        >
        <span v-else class="block min-h-11">{{ name.slice(0, 3) }}</span>
      </ShelfColumn>
    </div>
    <p class="mt-2 text-sm text-stage-foreground">Cover: geschafft. Zahl: Abende.</p>
  </nav>
</template>
