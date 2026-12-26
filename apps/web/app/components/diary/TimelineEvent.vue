<script setup lang="ts">
import { eventLabels, ratingWords, type LibraryEventView } from "#shared/timeline";
/** One event. A finished game gets room in the diary; on its own page the game is not repeated. */
const props = defineProps<{ event: LibraryEventView; withinGame?: boolean; returnTo?: string }>();
const accent = useCoverAccent(() => props.event.game.coverUrl);
const emit = defineEmits<{ remove: [] }>();
// Deleting cannot be undone, so the first click only asks.
const asking = ref(false);
const large = computed(() => !props.withinGame && props.event.kind === "completed");
const date = computed(() => new Date(props.event.occurredAt));
const rating = computed(() =>
  props.event.kind === "completed" && props.event.rating
    ? `${props.event.rating}, ${ratingWords[props.event.rating]}`
    : "",
);
const dayName = computed(() =>
  date.value.toLocaleDateString(
    "de",
    props.withinGame ? { month: "short", year: "numeric" } : { weekday: "short" },
  ),
);
</script>

<template>
  <li
    v-bind="accent"
    class="group/event hairline relative grid gap-x-[clamp(0.75rem,2vw,1.5rem)] py-4"
    :class="[
      withinGame
        ? 'grid-cols-[clamp(4rem,7vw,5.25rem)_minmax(0,1fr)]'
        : 'grid-cols-[clamp(3rem,7vw,5.25rem)_minmax(0,1fr)]',
      large && 'py-8',
    ]"
  >
    <time :datetime="event.occurredAt" class="leading-none">
      <span class="block text-heading font-strong tracking-tighter">{{ date.getDate() }}</span>
      <span class="text-sm text-muted-foreground">{{ dayName }}</span>
    </time>
    <div class="flex min-w-0 items-start gap-[clamp(0.75rem,2vw,1.5rem)] pr-11">
      <NuxtLink
        v-if="!withinGame"
        :to="{ path: `/games/${event.game.id}`, query: { returnTo } }"
        class="flex-none"
        :class="large ? 'w-[clamp(6rem,14vw,10.5rem)]' : 'w-13'"
        tabindex="-1"
        aria-hidden="true"
        ><GameCover
          :src="event.game.coverUrl"
          :title="event.game.title"
          :variant="large ? 'hero' : 'row'"
      /></NuxtLink>
      <div class="min-w-0" :class="large && 'self-center'">
        <p class="flex flex-wrap items-baseline gap-x-2 gap-y-1.5 leading-snug">
          <NuxtLink
            v-if="!withinGame"
            :to="{ path: `/games/${event.game.id}`, query: { returnTo } }"
            class="font-strong text-foreground no-underline hover:underline"
            :class="large && 'w-full text-heading leading-none tracking-[-0.045em]'"
            >{{ event.game.title }}</NuxtLink
          >
          <span :class="withinGame ? 'font-strong' : 'text-muted-foreground'">{{
            eventLabels[event.kind]
          }}</span>
          <span
            v-if="rating"
            class="rounded-sm bg-game-fill px-2 py-0.5 text-sm font-strong text-game-fill-foreground"
            >{{ rating }}</span
          >
        </p>
        <p
          v-if="event.note"
          class="mt-1.5 max-w-prose leading-snug wrap-anywhere whitespace-pre-line"
          :class="large ? 'text-note font-medium' : 'text-lg'"
        >
          {{ event.note }}
        </p>
      </div>
    </div>
    <button
      type="button"
      class="absolute top-2 right-0 grid min-w-11 place-items-center can-hover:group-[:not(:hover,:focus-within)]/event:opacity-0"
      :class="asking ? 'button-danger' : 'button-ghost p-0 text-muted-foreground'"
      :aria-label="`Eintrag ${asking ? 'wirklich ' : ''}löschen: ${event.game.title}, ${eventLabels[event.kind]}, ${date.toLocaleDateString('de')}`"
      @click="asking ? emit('remove') : (asking = true)"
      @blur="asking = false"
    >
      <template v-if="asking">Wirklich löschen?</template>
      <AppIcon v-else name="trash" />
    </button>
  </li>
</template>
