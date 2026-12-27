<script setup lang="ts">
import { addDays, dayKey } from "#shared/dates";
import { isEvening, type LibraryEventView } from "#shared/timeline";
/** The last four weeks as a shelf, two on phones; decorative next to the diary itself. */
const props = defineProps<{ events: LibraryEventView[]; now: Date }>();
const days = computed(() =>
  Array.from({ length: 28 }, (_, index) => {
    const date = addDays(props.now, index - 27);
    const events = props.events.filter(
      (event) => isEvening(event) && dayKey(new Date(event.occurredAt)) === dayKey(date),
    );
    const games = [...new Map(events.map(({ game }) => [game.id, game])).values()];
    return { date, games, today: index === 27 };
  }),
);
</script>

<template>
  <div class="grid min-h-18 grid-cols-28 max-tablet:grid-cols-14" aria-hidden="true">
    <!-- "heute" needs the room below yesterday too. -->
    <ShelfColumn
      v-for="(day, index) in days"
      :key="index"
      :games="day.games"
      :current="day.today"
      :class="index < 14 && 'max-tablet:hidden'"
    >
      <strong v-if="day.today" class="flex justify-end font-strong text-foreground">heute</strong>
      <template v-else-if="index < 26 && (day.games.length || day.date.getDay() === 1)"
        >{{ day.date.getDate() }}.</template
      >
    </ShelfColumn>
  </div>
</template>
