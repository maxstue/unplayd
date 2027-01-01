<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
import { dayKey } from "#shared/dates";
import { eventNoteMaxLength } from "#shared/timeline";
/** Logs a day a running game was played, today unless another is picked; `log` resolves to whether it was saved. */
const props = defineProps<{
  entry: LibraryEntryView;
  disabled?: boolean;
  log: (gameId: string, note: string | null, occurredAt?: string) => Promise<boolean>;
}>();
const notes = useDiaryNotes();
const note = computed({
  get: () => notes.value[props.entry.gameId] ?? "",
  set: (text) => (notes.value[props.entry.gameId] = text),
});
const tooLong = computed(() => [...note.value.trim()].length > eventNoteMaxLength);
// The day by the user's clock, set when the dialog opens.
const today = ref("");
const day = ref("");
const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const submit = useTemplateRef<HTMLButtonElement>("submit");
const failed = ref(false);
// Selecting text may end outside of the dialog, which is no click on the backdrop.
const pressedBackdrop = ref(false);
function open() {
  failed.value = false;
  today.value = dayKey(new Date());
  day.value = today.value;
  dialog.value?.showModal();
}
// Going back in the browser also leaves the dialog.
onDeactivated(() => dialog.value?.close());
async function save() {
  if (tooLong.value || props.disabled) {
    return;
  }
  // Cleared first, so a second failure is announced again.
  failed.value = false;
  // Today gets the current time. Another day has none, and noon keeps it that day.
  const occurredAt =
    day.value === dayKey(new Date()) ? undefined : new Date(`${day.value}T12:00`).toISOString();
  if (!(await props.log(props.entry.gameId, note.value.trim() || null, occurredAt))) {
    failed.value = true;
    await nextTick();
    submit.value?.focus();
    return;
  }
  note.value = "";
  // The button is enabled again by then, so the closing dialog can give the focus back to it.
  await nextTick();
  dialog.value?.close();
}
</script>

<template>
  <div>
    <button
      type="button"
      class="button-secondary inline-flex items-center gap-2"
      :disabled="disabled"
      @click="open()"
    >
      <AppIcon name="diary" />Ins Tagebuch eintragen
    </button>
    <!-- Closing it keeps an unsaved note for the next time it opens. -->
    <dialog
      ref="dialog"
      class="dialog"
      data-action-dialog
      :aria-labelledby="`${id}-title`"
      @keydown.esc.prevent="dialog?.close()"
      @pointerdown="pressedBackdrop = $event.target === dialog"
      @click="pressedBackdrop && $event.target === dialog && dialog?.close()"
    >
      <form class="dialog-content" @submit.prevent="save()">
        <div class="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-4">
          <GameCover :src="entry.game.coverUrl" :title="entry.game.title" variant="dialog" />
          <div>
            <h2 :id="`${id}-title`">Ins Tagebuch eintragen</h2>
            <p class="mt-1 text-compact wrap-anywhere text-muted-foreground">
              {{ entry.game.title }}
            </p>
          </div>
        </div>
        <div class="mt-6">
          <label class="font-medium" :for="`${id}-day`">Gespielt am</label>
          <input
            :id="`${id}-day`"
            v-model="day"
            type="date"
            class="block"
            min="2000-01-01"
            :max="today"
            required
            :disabled="disabled"
          />
        </div>
        <div class="mt-4">
          <label class="font-medium" :for="`${id}-note`"
            >Notiz <span class="font-normal text-muted-foreground">(optional)</span></label
          >
          <textarea
            :id="`${id}-note`"
            v-model="note"
            class="block field-sizing-content resize-none leading-snug"
            rows="2"
            placeholder="Wie weit bist du gekommen?"
            :aria-invalid="tooLong"
            :aria-describedby="tooLong ? `${id}-error` : undefined"
            :disabled="disabled"
          />
          <p v-if="tooLong" :id="`${id}-error`" class="mt-2 text-sm text-destructive">
            Höchstens {{ eventNoteMaxLength }} Zeichen.
          </p>
        </div>
        <p v-if="failed" role="alert" class="mt-4 text-sm text-destructive">
          Der Eintrag konnte nicht gespeichert werden. Bitte versuche es erneut.
        </p>
        <div class="dialog-actions mt-6">
          <button type="button" class="button-secondary" @click="dialog?.close()">Abbrechen</button>
          <button ref="submit" type="submit" autofocus :disabled="disabled || tooLong">
            Eintragen
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
