<script setup lang="ts">
import { clearLeavingItem, freezeLeavingItem } from "~/utils/item-motion";
import type { LibraryEntryView } from "#shared/library";
import { capitalize, daysBetween, duration } from "#shared/dates";
import {
  countPlayedDays,
  playedDays,
  isPlayed,
  waiting,
  type LibraryEventView,
} from "#shared/timeline";
/** The story of one library game, from the day it was added to its latest event. */
const props = defineProps<{ entry: LibraryEntryView; events: LibraryEventView[]; now: Date }>();
const emit = defineEmits<{ remove: [event: LibraryEventView] }>();
const added = computed(() => new Date(props.entry.createdAt));
/** Pauses shorter than this are part of playing and not worth a line. */
const noticeableDays = 21;
/**
 * Each event with the noticeable time that passed until the next one, or until now. `null` is the
 * day the game was added; days logged afterwards may lie before it.
 */
const steps = computed(() => {
  const moments = [
    ...props.events.map((event) => ({ event, at: new Date(event.occurredAt) })),
    { event: null, at: added.value },
  ].toSorted((a, b) => b.at.getTime() - a.at.getTime());
  const unplayed = props.entry.ownership === "wishlist" ? "auf der Wunschliste" : "im Backlog";
  const waits = ["backlog", "paused"].includes(props.entry.status);
  return moments.flatMap(({ event, at: from }, index) => {
    const until = moments[index - 1]?.at ?? (waits ? props.now : undefined);
    const gap = until && daysBetween(from, until) >= noticeableDays;
    const inBacklog = !event || event.kind === "backlog";
    const key = event?.id ?? "added";
    const moment = { key, event, gap: "" };
    if (!gap) {
      return [moment];
    }
    return [
      {
        key: `gap-${key}`,
        event: null,
        gap: `${capitalize(duration(from, until))} ${inBacklog ? unplayed : "Pause"}${index ? "" : ", bis heute"}`,
      },
      moment,
    ];
  });
});
const count = computed(() => countPlayedDays(props.events));
const summary = computed(() => {
  if (props.entry.status === "backlog" && !count.value) {
    return waiting(added.value, props.now);
  }
  const first = props.events.findLast(isPlayed);
  const last = props.events.find(isPlayed);
  if (!first || !last) {
    return "";
  }
  const [from, to] = [new Date(first.occurredAt), new Date(last.occurredAt)];
  const span = daysBetween(from, to) < noticeableDays ? "" : `in ${duration(from, to, true)} `;
  return `${capitalize(span + playedDays(count.value))}.`;
});
</script>

<template>
  <section aria-labelledby="timeline-title">
    <h2 id="timeline-title">Verlauf</h2>
    <p v-if="summary" class="mt-1 mb-3 text-muted-foreground">{{ summary }}</p>
    <TransitionGroup
      tag="ol"
      name="list-item"
      class="relative"
      @before-leave="freezeLeavingItem"
      @after-leave="clearLeavingItem"
      @leave-cancelled="clearLeavingItem"
    >
      <template v-for="{ event, gap, key } in steps" :key="key">
        <li
          v-if="gap"
          class="ml-4 border-l-2 border-dashed border-border-strong py-5 pl-[clamp(3.75rem,6vw,5.75rem)] text-sm text-muted-foreground"
        >
          {{ gap }}
        </li>
        <TimelineEvent
          v-else-if="event"
          :event="event"
          within-game
          @remove="emit('remove', event)"
        />
        <li
          v-else
          class="hairline grid grid-cols-[clamp(4rem,7vw,5.25rem)_minmax(0,1fr)] gap-x-[clamp(0.75rem,2vw,1.5rem)] py-4"
        >
          <time :datetime="entry.createdAt" class="leading-none">
            <span class="block text-heading font-strong tracking-tighter">{{
              added.getDate()
            }}</span>
            <span class="text-sm text-muted-foreground">{{
              added.toLocaleDateString("de", { month: "short", year: "numeric" })
            }}</span>
          </time>
          <p class="font-strong">Hinzugefügt</p>
        </li>
      </template>
    </TransitionGroup>
  </section>
</template>
