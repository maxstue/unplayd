<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
const props = defineProps<{ entry: LibraryEntryView | null }>();
const emit = defineEmits<{ cancel: []; confirm: [id: string] }>();
const dialog = ref<HTMLDialogElement | null>(null);
watch(
  () => props.entry,
  async (entry) => {
    await nextTick();
    if (entry && !dialog.value?.open) {
      dialog.value?.showModal();
    } else if (!entry && dialog.value?.open) {
      dialog.value.close();
    }
  },
  { flush: "post" },
);
function confirm() {
  if (!props.entry) {
    return;
  }
  const id = props.entry.gameId;
  dialog.value?.close();
  emit("confirm", id);
}
function cancel() {
  dialog.value?.close();
  emit("cancel");
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    aria-labelledby="remove-game-title"
    aria-describedby="remove-game-description"
    @cancel.prevent="cancel()"
    @keydown.esc.prevent="cancel()"
    @click="$event.target === dialog && cancel()"
  >
    <div v-if="entry" class="dialog-content">
      <button
        type="button"
        class="absolute top-[0.35rem] right-[0.35rem] min-h-9 w-9 bg-transparent p-2 text-muted-foreground"
        aria-label="Schließen"
        @click="cancel()"
      >
        <svg
          class="size-5 flex-none"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          aria-hidden="true"
        >
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
      <div
        class="grid grid-cols-[72px_minmax(0,1fr)] items-start gap-4 max-phone:grid-cols-[56px_minmax(0,1fr)] max-phone:gap-3"
      >
        <GameCover :src="entry.game.coverUrl" :title="entry.game.title" variant="dialog" />
        <div>
          <h2 id="remove-game-title" class="mt-[0.2rem] mb-[0.65rem]">Spiel entfernen?</h2>
          <p id="remove-game-description" class="text-compact leading-[1.7] text-muted-foreground">
            „{{ entry.game.title }}“ wird aus deiner Bibliothek entfernt. Persönliche Daten zu
            diesem Spiel werden ebenfalls gelöscht.
          </p>
        </div>
      </div>
      <div class="dialog-actions mt-6">
        <button type="button" class="button-secondary" autofocus @click="cancel()">Abbrechen</button
        ><button type="button" class="button-danger" @click="confirm()">Spiel entfernen</button>
      </div>
    </div>
  </dialog>
</template>
