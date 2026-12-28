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
  <form class="w-full max-w-3xl" @submit.prevent="save()">
    <label class="font-medium text-foreground" :for="`${id}-note`">Heute gespielt?</label>
    <div class="flex items-start gap-2 max-phone:flex-col">
      <textarea
        :id="`${id}-note`"
        v-model="note"
        class="block field-sizing-content resize-none leading-snug placeholder:text-stage-foreground"
        rows="1"
        placeholder="Wie weit bist du gekommen? (freiwillig)"
        :aria-invalid="tooLong"
        :aria-describedby="tooLong ? `${id}-error` : undefined"
        :disabled="disabled"
      />
      <button type="submit" class="button-secondary flex-none" :disabled="disabled || tooLong">
        Ins Tagebuch eintragen
      </button>
    </div>
    <p v-if="tooLong" :id="`${id}-error`" class="mt-2 text-sm text-destructive">
      Höchstens {{ eventNoteMaxLength }} Zeichen.
    </p>
  </form>
</template>
