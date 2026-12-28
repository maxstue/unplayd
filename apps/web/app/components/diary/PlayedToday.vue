<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
import { eventNoteMaxLength } from "#shared/timeline";
/** Logs an evening for a running game; `log` resolves to whether it was saved. */
const props = defineProps<{
  entry: LibraryEntryView;
  disabled?: boolean;
  log: (gameId: string, note: string | null) => Promise<boolean>;
}>();
const notes = useDiaryNotes();
const note = computed({
  get: () => notes.value[props.entry.gameId] ?? "",
  set: (text) => (notes.value[props.entry.gameId] = text),
});
const tooLong = computed(() => [...note.value.trim()].length > eventNoteMaxLength);
const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const field = useTemplateRef<HTMLTextAreaElement>("field");
const submit = useTemplateRef<HTMLButtonElement>("submit");
const withNote = ref(Boolean(note.value));
const failed = ref(false);
// Selecting text may end outside of the dialog, which is no click on the backdrop.
const pressedBackdrop = ref(false);
function open() {
  failed.value = false;
  dialog.value?.showModal();
}
async function addNote() {
  withNote.value = true;
  await nextTick();
  field.value?.focus();
}
async function save() {
  if (tooLong.value || props.disabled) {
    return;
  }
  // Cleared first, so a second failure is announced again.
  failed.value = false;
  if (!(await props.log(props.entry.gameId, note.value.trim() || null))) {
    failed.value = true;
    await nextTick();
    submit.value?.focus();
    return;
  }
  note.value = "";
  withNote.value = false;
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
      <AppIcon name="diary" />Heute gespielt
    </button>
    <!-- Closing it keeps an unsaved note for the next time it opens. -->
    <dialog
      ref="dialog"
      class="dialog"
      :aria-labelledby="`${id}-title`"
      @keydown.esc.prevent="dialog?.close()"
      @pointerdown="pressedBackdrop = $event.target === dialog"
      @click="pressedBackdrop && $event.target === dialog && dialog?.close()"
    >
      <form class="dialog-content" @submit.prevent="save()">
        <div class="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-4">
          <GameCover :src="entry.game.coverUrl" :title="entry.game.title" variant="dialog" />
          <div>
            <h2 :id="`${id}-title`">Heute gespielt</h2>
            <p class="mt-1 text-compact wrap-anywhere text-muted-foreground">
              {{ entry.game.title }}
            </p>
          </div>
        </div>
        <button
          v-if="!withNote"
          type="button"
          class="button-secondary mt-6"
          :disabled="disabled"
          @click="addNote()"
        >
          Notiz hinzufügen
        </button>
        <!-- Unfolds from where the button was. -->
        <div
          v-else
          class="mt-6 motion-safe:transition-[clip-path,opacity] motion-safe:duration-250 motion-safe:ease-out motion-safe:[clip-path:inset(-0.5rem)] motion-safe:starting:opacity-0 motion-safe:starting:[clip-path:inset(0_60%_50%_0)]"
        >
          <label class="font-medium" :for="`${id}-note`">Wie weit bist du gekommen?</label>
          <textarea
            :id="`${id}-note`"
            ref="field"
            v-model="note"
            class="block field-sizing-content resize-none leading-snug"
            rows="2"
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
            Ins Tagebuch eintragen
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
