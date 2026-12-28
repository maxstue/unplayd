<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
import { eventNoteMaxLength } from "#shared/timeline";
/** Logs an evening for a running game; `log` resolves to whether it was saved. */
const props = defineProps<{
  entry: LibraryEntryView;
  disabled?: boolean;
  log: (gameId: string, note: string | null) => Promise<boolean>;
}>();
const note = ref("");
const tooLong = computed(() => [...note.value.trim()].length > eventNoteMaxLength);
const id = useId();
// The sentence is optional, so its field only takes up room once somebody wants to log an evening.
const open = ref(false);
const field = useTemplateRef<HTMLTextAreaElement>("field");
const opener = useTemplateRef<HTMLButtonElement>("opener");
async function show() {
  open.value = true;
  await nextTick();
  field.value?.focus();
}
async function close() {
  note.value = "";
  open.value = false;
  await nextTick();
  opener.value?.focus();
}
async function save() {
  if (tooLong.value || props.disabled) {
    return;
  }
  if (await props.log(props.entry.gameId, note.value.trim() || null)) {
    await close();
  }
}
</script>

<template>
  <button
    v-if="!open"
    ref="opener"
    type="button"
    class="button-secondary inline-flex items-center gap-2 justify-self-start"
    :disabled="disabled"
    @click="show()"
  >
    <AppIcon name="diary" />Heute gespielt
  </button>
  <!-- Unfolds from where the button was. -->
  <form
    v-else
    class="w-full max-w-3xl motion-safe:transition-[clip-path,opacity] motion-safe:duration-250 motion-safe:ease-out motion-safe:[clip-path:inset(-0.5rem)] motion-safe:starting:opacity-0 motion-safe:starting:[clip-path:inset(0_75%_50%_0)]"
    @submit.prevent="save()"
    @keydown.esc="close()"
  >
    <label class="font-medium text-foreground" :for="`${id}-note`"
      >Wie weit bist du heute gekommen?
      <span class="font-normal text-stage-foreground">(freiwillig)</span></label
    >
    <textarea
      :id="`${id}-note`"
      ref="field"
      v-model="note"
      class="block field-sizing-content resize-none leading-snug"
      rows="1"
      :aria-invalid="tooLong"
      :aria-describedby="tooLong ? `${id}-error` : undefined"
      :disabled="disabled"
    />
    <p v-if="tooLong" :id="`${id}-error`" class="mt-2 text-sm text-destructive">
      Höchstens {{ eventNoteMaxLength }} Zeichen.
    </p>
    <div class="mt-3 flex flex-wrap gap-2">
      <button type="submit" :disabled="disabled || tooLong">Ins Tagebuch eintragen</button>
      <button type="button" class="button-ghost" :disabled="disabled" @click="close()">
        Abbrechen
      </button>
    </div>
  </form>
</template>
