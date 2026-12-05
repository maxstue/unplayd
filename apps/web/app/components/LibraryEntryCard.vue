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
  <article class="game-card library-card" :aria-busy="!!saving">
    <FavoriteButton
      :active="entry.favorite"
      :title="entry.display.title"
      :disabled="disabled"
      @toggle="emit('favorite')"
    />
    <button
      type="button"
      class="card-remove"
      :aria-label="`${entry.display.title} entfernen`"
      :disabled="disabled"
      @click="emit('remove')"
    >
      <svg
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
    <NuxtLink :to="{ path: `/games/${entry.gameId}`, query: { returnTo } }" class="game-link"
      ><GameCover :src="entry.display.coverUrl" :title="entry.display.title">
        <output v-if="saving" class="card-updating">Wird aktualisiert …</output>
      </GameCover>
      <h3>{{ entry.display.title }}</h3></NuxtLink
    >
    <CompleteButton
      v-if="entry.status !== 'completed'"
      :title="entry.display.title"
      label="Abschließen"
      :disabled="disabled"
      @complete="complete()"
    />
    <p class="muted">{{ ownershipLabels[entry.ownership] }} · {{ platformLabel(entry) }}</p>
    <p v-if="entry.catalogStatus !== 'available'" class="muted">
      {{
        entry.catalogStatus === "unavailable"
          ? "Gespeicherte Spieldaten"
          : "Im Katalog nicht mehr verfügbar"
      }}
    </p>
    <label class="visually-hidden" :for="`status-${entry.gameId}`"
      >Spielstatus <span class="visually-hidden">für {{ entry.display.title }}</span></label
    >
    <div class="library-status-control">
      <select
        :id="`status-${entry.gameId}`"
        ref="statusSelect"
        :value="entry.status"
        :disabled="disabled"
        @change="emit('status', ($event.target as HTMLSelectElement).value as PlayStatus)"
      >
        <option v-for="(label, value) in statusLabels" :key="value" :value="value">
          {{ label }}
        </option>
      </select>
      <svg
        class="select-chevron"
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
