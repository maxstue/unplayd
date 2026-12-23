<script setup lang="ts">
import {
  ownershipLabels,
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
}>();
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
  <article class="group/card @container relative min-w-0" :aria-busy="!!saving">
    <FavoriteButton
      class="cover-action top-[0.4rem] left-[0.4rem] disabled:cursor-wait disabled:opacity-100"
      :active="entry.favorite"
      :title="entry.game.title"
      :disabled="disabled"
      @toggle="emit('favorite')"
    />
    <button
      type="button"
      class="cover-action top-[0.4rem] right-[0.4rem] hover:text-destructive disabled:cursor-wait disabled:opacity-100 max-phone:min-h-10 max-phone:w-10"
      :aria-label="`${entry.game.title} entfernen`"
      :disabled="disabled"
      @click="emit('remove')"
    >
      <svg
        class="size-[17px] flex-none"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
      </svg>
    </button>
    <NuxtLink
      :to="{ path: `/games/${entry.gameId}`, query: { returnTo } }"
      class="mt-[0.6rem] block text-inherit no-underline"
      ><GameCover :src="entry.game.coverUrl" :title="entry.game.title">
        <output
          v-if="saving"
          class="absolute inset-x-[0.4rem] bottom-[0.4rem] rounded-sm border bg-background p-[0.35rem] text-center text-2xs text-primary"
          >Wird aktualisiert …</output
        >
      </GameCover>
      <h3 class="mt-[0.65rem] text-compact wrap-anywhere group-hover/card:text-primary">
        {{ entry.game.title }}
      </h3></NuxtLink
    >
    <!-- The card's width sets the 3:4 cover height, so the action sits on the cover's bottom edge.
         "Wird aktualisiert" covers the same edge while a change is saved. -->
    <CompleteButton
      v-if="entry.status !== 'completed'"
      class="cover-action top-[calc(0.6rem+100cqw*4/3-0.4rem)] left-[0.4rem] w-auto transform-[translateY(-100%)] py-[0.35rem] pr-[0.65rem] pl-2 text-xs group-aria-busy/card:invisible enabled:hover:text-primary enabled:hover:filter-none disabled:cursor-wait disabled:opacity-100 can-hover:group-[:not(:hover,:focus-within)]/card:opacity-0"
      :title="entry.game.title"
      label="Abschließen"
      :disabled="disabled"
      @complete="complete()"
    />
    <p class="game-meta text-2xs">
      {{ ownershipLabels[entry.ownership] }} · {{ platformLabel(entry) }}
    </p>
    <p v-if="!entry.game.isActive" class="game-meta text-2xs">Im Katalog nicht mehr verfügbar</p>
    <label class="sr-only" :for="`status-${entry.gameId}`"
      >Spielstatus <span class="sr-only">für {{ entry.game.title }}</span></label
    >
    <div class="relative mt-[0.6rem]">
      <select
        :id="`status-${entry.gameId}`"
        ref="statusSelect"
        class="min-h-[38px] appearance-none py-[0.45rem] pr-[1.8rem] pl-2 text-xs disabled:cursor-wait disabled:text-foreground disabled:opacity-100 disabled:[-webkit-text-fill-color:var(--foreground)]"
        :value="entry.status"
        :disabled="disabled"
        @change="emit('status', ($event.target as HTMLSelectElement).value as PlayStatus)"
      >
        <option v-for="(label, value) in statusLabels" :key="value" :value="value">
          {{ label }}
        </option>
      </select>
      <svg
        class="pointer-events-none absolute top-1/2 right-2 size-4 transform-[translateY(-50%)] text-muted-foreground"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="m7 10 5 5 5-5" />
      </svg>
    </div>
  </article>
</template>
