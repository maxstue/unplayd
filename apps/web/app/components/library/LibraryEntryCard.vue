<script setup lang="ts">
import {
  platformLabel,
  statusLabels,
  type LibraryEntryView,
  type PlayStatus,
} from "#shared/library";
const props = defineProps<{
  entry: LibraryEntryView;
  disabled?: boolean;
  saving?: boolean;
  returnTo: string;
  /** What the current order is about, such as how long the game has been waiting. */
  meta?: string;
}>();
const accent = useCoverAccent(() => props.entry.game.coverUrl);
const emit = defineEmits<{ status: [status: PlayStatus]; favorite: []; remove: [] }>();
const statusSelect = useTemplateRef<HTMLSelectElement>("statusSelect");
// The optimistic change removes the quick action, so focus moves to the status it changed once
// the card accepts input again.
const focusStatus = ref(false);
function complete() {
  focusStatus.value = true;
  emit("status", "completed");
}
watch(
  () => props.disabled,
  async (disabled) => {
    if (disabled || !focusStatus.value) {
      return;
    }
    focusStatus.value = false;
    await nextTick();
    if (!document.activeElement || document.activeElement === document.body) {
      statusSelect.value?.focus();
    }
  },
  { flush: "post" },
);
</script>

<template>
  <article v-bind="accent" class="group/card @container relative min-w-0" :aria-busy="!!saving">
    <NuxtLink
      :to="{ path: `/games/${entry.gameId}`, query: { returnTo } }"
      class="block text-inherit no-underline"
      ><div class="shelf">
        <GameCover
          :src="entry.game.coverUrl"
          :title="entry.game.title"
          variant="shelf"
          :travels="entry.gameId"
          class="transition-transform duration-250 can-hover:group-hover/card:-translate-y-1.5"
        >
          <output
            v-if="saving"
            class="absolute inset-x-2 bottom-2 rounded-sm bg-background p-1.5 text-center text-xs"
            >Wird aktualisiert …</output
          >
        </GameCover>
      </div>
      <h3 class="mt-2.5 px-2 leading-snug wrap-anywhere">{{ entry.game.title }}</h3></NuxtLink
    >
    <FavoriteButton
      class="cover-action top-3.5 left-3.5 disabled:cursor-wait disabled:opacity-100"
      :class="{ 'can-hover:group-[:not(:hover,:focus-within)]/card:opacity-0': !entry.favorite }"
      :active="entry.favorite"
      :title="entry.game.title"
      :disabled="disabled"
      @toggle="emit('favorite')"
    />
    <button
      type="button"
      class="cover-action top-3.5 right-3.5 hover:text-destructive disabled:cursor-wait disabled:opacity-100 can-hover:group-[:not(:hover,:focus-within)]/card:opacity-0"
      :aria-label="`${entry.game.title} entfernen`"
      :disabled="disabled"
      @click="emit('remove')"
    >
      <AppIcon name="trash" class="size-4.25" />
    </button>
    <!-- The card's width sets the 3:4 cover height, so the action sits on the cover's bottom edge.
         "Wird aktualisiert" covers the same edge while a change is saved. -->
    <CompleteButton
      v-if="entry.status !== 'completed'"
      class="cover-action top-[calc(0.125rem+(100cqw-1rem)*4/3)] left-3.5 w-auto -translate-y-full py-1.5 pr-2.5 pl-2 text-xs group-aria-busy/card:invisible disabled:cursor-wait disabled:opacity-100 max-phone:hidden can-hover:group-[:not(:hover,:focus-within)]/card:opacity-0"
      :title="entry.game.title"
      label="Abschließen"
      :disabled="disabled"
      @complete="complete()"
    />
    <p v-if="meta" class="px-2 text-sm text-muted-foreground">{{ meta }}</p>
    <p class="truncate px-2 text-sm text-muted-foreground">{{ platformLabel(entry) }}</p>
    <p v-if="!entry.game.isActive" class="px-2 text-sm text-muted-foreground">
      Im Katalog nicht mehr verfügbar
    </p>
    <label class="sr-only" :for="`status-${entry.gameId}`"
      >Spielstatus <span class="sr-only">für {{ entry.game.title }}</span></label
    >
    <select
      :id="`status-${entry.gameId}`"
      ref="statusSelect"
      class="ml-2 field-sizing-content w-auto max-w-[calc(100%-1rem)] cursor-pointer truncate border-0 bg-transparent p-0 text-sm text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground disabled:cursor-wait disabled:opacity-100"
      :value="entry.status"
      :disabled="disabled"
      @change="emit('status', ($event.target as HTMLSelectElement).value as PlayStatus)"
    >
      <option v-for="(label, value) in statusLabels" :key="value" :value="value">
        {{ label }}
      </option>
    </select>
  </article>
</template>
