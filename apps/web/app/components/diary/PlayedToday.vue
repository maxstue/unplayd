<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
import { eventNoteMaxLength } from "#shared/timeline";
/** Logs an evening for a running game; `log` resolves to whether it was saved. */
const props = defineProps<{
  entry: LibraryEntryView;
  disabled?: boolean;
  log: (gameId: string, note: string | null) => Promise<boolean>;
}>();
const note = defineModel<string>("note", { default: "" });
const tooLong = computed(() => [...note.value.trim()].length > eventNoteMaxLength);
const id = useId();
async function save() {
  if (tooLong.value || props.disabled) {
    return;
  }
  if (await props.log(props.entry.gameId, note.value.trim() || null)) {
    note.value = "";
  }
}
</script>

<template>
  <form aria-label="Heute gespielt?" class="w-full max-w-3xl" @submit.prevent="save()">
    <slot name="heading" />
    <label class="sr-only" :for="`${id}-note`">Ein Satz zu {{ entry.game.title }}</label>
    <textarea
      :id="`${id}-note`"
      v-model="note"
      class="block field-sizing-content min-h-0 resize-none rounded-none border-0 border-b-2 border-border-strong bg-transparent px-0 pt-0 pb-2 text-note/snug font-medium outline-none placeholder:text-stage-foreground focus:border-brand"
      rows="1"
      placeholder="Wie weit bist du heute gekommen?"
      :aria-invalid="tooLong"
      :aria-describedby="`${id}-hint`"
      :disabled="disabled"
    />
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <button type="submit" :disabled="disabled || tooLong">Eintragen</button>
      <!-- More to do with the same game. -->
      <slot />
      <p
        :id="`${id}-hint`"
        class="basis-full text-sm"
        :class="tooLong ? 'text-destructive' : 'text-stage-foreground'"
      >
        {{
          tooLong
            ? `Höchstens ${eventNoteMaxLength} Zeichen.`
            : "Ein Satz reicht. Keiner geht auch."
        }}
      </p>
    </div>
  </form>
</template>
