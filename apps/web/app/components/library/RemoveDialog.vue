<script setup lang="ts">
/**
 * Asks before something of a game is deleted; the text goes into the slot. It opens when rendered
 * and closes itself before it reports the answer, so focus is back where it was by then.
 */
defineProps<{
  game: { title: string; coverUrl: string | null };
  heading: string;
  action: string;
}>();
const emit = defineEmits<{ cancel: []; confirm: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const id = useId();
onMounted(() => dialog.value?.showModal());
function confirm() {
  dialog.value?.close();
  emit("confirm");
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
    :aria-labelledby="`${id}-title`"
    :aria-describedby="`${id}-description`"
    @cancel.prevent="cancel()"
    @keydown.esc.prevent="cancel()"
    @click="$event.target === dialog && cancel()"
  >
    <div class="dialog-content">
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
        <GameCover :src="game.coverUrl" :title="game.title" variant="dialog" />
        <div>
          <h2 :id="`${id}-title`" class="mt-[0.2rem] mb-[0.65rem]">{{ heading }}</h2>
          <p :id="`${id}-description`" class="text-compact leading-[1.7] text-muted-foreground">
            <slot />
          </p>
        </div>
      </div>
      <div class="dialog-actions mt-6">
        <button type="button" class="button-secondary" autofocus @click="cancel()">Abbrechen</button
        ><button type="button" class="button-danger" @click="confirm()">{{ action }}</button>
      </div>
    </div>
  </dialog>
</template>
