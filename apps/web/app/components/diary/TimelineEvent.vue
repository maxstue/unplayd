<script setup lang="ts">
import { ratingWords } from "#shared/library";
import { eventLabels, type LibraryEventView } from "#shared/timeline";
/** One event. A finished game gets room in the diary; on its own page the game is not repeated. */
const props = defineProps<{ event: LibraryEventView; withinGame?: boolean; returnTo?: string }>();
const emit = defineEmits<{ remove: [] }>();
const asking = ref(false);
const row = useTemplateRef<HTMLLIElement>("row");
const large = computed(() => !props.withinGame && props.event.kind === "completed");
const date = computed(() => new Date(props.event.occurredAt));
const rating = computed(() =>
  props.event.kind === "completed" && props.event.rating
    ? `${props.event.rating}, ${ratingWords[props.event.rating]}`
    : "",
);
function remove() {
  asking.value = false;
  // The entry disappears and its button with it.
  const item = row.value;
  const siblings = Array.from(item?.parentElement?.children ?? []);
  const index = item ? siblings.indexOf(item) : -1;
  const neighbors = [...siblings.slice(index + 1), ...siblings.slice(0, index).reverse()];
  const next = neighbors
    .filter((element) => !element.hasAttribute("inert"))
    .map((element) => element.querySelector<HTMLElement>("[data-remove-event]"))
    .find(Boolean);
  (next ?? document.getElementById("main-content"))?.focus({ preventScroll: true });
  emit("remove");
}
const dayName = computed(() =>
  date.value.toLocaleDateString(
    "de",
    props.withinGame ? { month: "short", year: "numeric" } : { weekday: "short" },
  ),
);
</script>

<template>
  <li
    ref="row"
    :data-game="withinGame ? undefined : ''"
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
        class="group/cover flex-none"
        :class="large ? 'w-[clamp(6rem,14vw,10.5rem)]' : 'w-13'"
        tabindex="-1"
        aria-hidden="true"
        ><GameCover
          :src="event.game.coverUrl"
          :title="event.game.title"
          :variant="large ? 'hero' : 'row'"
          :travels="event.game.id"
          class="transition-transform duration-250 can-hover:group-hover/cover:-translate-y-1"
      /></NuxtLink>
      <div class="min-w-0" :class="large && 'self-center'">
        <p class="flex flex-wrap items-baseline gap-x-2 gap-y-1.5 leading-snug">
          <NuxtLink
            v-if="!withinGame"
            :to="{ path: `/games/${event.game.id}`, query: { returnTo } }"
            class="-my-2.5 min-w-0 py-2.5 font-strong wrap-anywhere text-foreground no-underline hover:underline"
            :class="large && 'w-full text-heading leading-none tracking-[-0.045em]'"
            >{{ event.game.title }}</NuxtLink
          >
          <span :class="withinGame ? 'font-strong' : 'text-muted-foreground'">{{
            eventLabels[event.kind]
          }}</span>
          <span
            v-if="rating"
            class="rounded-sm bg-brand-fill px-2 py-0.5 text-sm font-strong text-brand-fill-foreground"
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
      data-remove-event
      type="button"
      class="button-ghost absolute top-2 right-0 grid min-w-11 place-items-center p-0 text-muted-foreground can-hover:group-[:not(:hover,:focus-within)]/event:opacity-0"
      :aria-label="`Eintrag löschen: ${event.game.title}, ${eventLabels[event.kind]}, ${date.toLocaleDateString('de')}`"
      @click="asking = true"
    >
      <AppIcon name="trash" />
    </button>
    <Transition name="dialog-motion">
      <RemoveDialog
        v-if="asking"
        animated
        :game="event.game"
        heading="Eintrag löschen?"
        action="Eintrag löschen"
        @cancel="asking = false"
        @confirm="remove()"
        >„{{ eventLabels[event.kind] }}“ vom
        {{ date.toLocaleDateString("de", { day: "numeric", month: "long", year: "numeric" }) }} wird
        endgültig aus deinem Tagebuch gelöscht. Das Spiel bleibt in deiner Bibliothek.</RemoveDialog
      >
    </Transition>
  </li>
</template>
