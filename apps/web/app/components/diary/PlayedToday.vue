<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
import { eventNoteMaxLength } from "#shared/timeline";
/** Logs an evening for one of the running games; `log` resolves to whether it was saved. */
const props = defineProps<{
  entries: LibraryEntryView[];
  disabled?: boolean;
  log: (gameId: string, note: string | null) => Promise<boolean>;
}>();
const chosen = ref<string>();
const selected = computed(
  () => props.entries.find(({ gameId }) => gameId === chosen.value) ?? props.entries[0],
);
const accent = useCoverAccent(() => selected.value?.game.coverUrl);
const note = ref("");
const tooLong = computed(() => [...note.value.trim()].length > eventNoteMaxLength);
const id = useId();
async function save() {
  if (!selected.value || tooLong.value || props.disabled) {
    return;
  }
  if (await props.log(selected.value.gameId, note.value.trim() || null)) {
    note.value = "";
  }
}
</script>

<template>
  <form v-if="selected" v-bind="accent" :aria-labelledby="`${id}-title`" @submit.prevent="save()">
    <h2 :id="`${id}-title`" class="mb-3">Heute gespielt?</h2>
    <div class="flex items-start gap-6 max-phone:flex-col max-phone:gap-4">
      <fieldset v-if="entries.length > 1" class="flex flex-wrap items-end gap-2.5 pt-1">
        <legend class="sr-only">Spiel</legend>
        <label
          v-for="entry in entries"
          :key="entry.gameId"
          class="mb-0 w-15 cursor-pointer rounded-xs opacity-45 transition duration-250 hover:opacity-80 has-checked:-translate-y-1 has-checked:opacity-100 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
        >
          <input
            class="sr-only"
            type="radio"
            :name="`${id}-game`"
            :value="entry.gameId"
            :checked="entry.gameId === selected.gameId"
            :disabled="disabled"
            @change="chosen = entry.gameId"
          />
          <span class="sr-only">{{ entry.game.title }}</span>
          <GameCover
            :src="entry.game.coverUrl"
            :title="entry.game.title"
            variant="row"
            aria-hidden="true"
          />
        </label>
      </fieldset>
      <div class="w-full max-w-3xl">
        <label class="sr-only" :for="`${id}-note`">Ein Satz zu {{ selected.game.title }}</label>
        <textarea
          :id="`${id}-note`"
          v-model="note"
          class="block field-sizing-content min-h-0 resize-none rounded-none border-0 border-b-2 border-border-strong bg-transparent px-0 pt-0 pb-2 text-note/snug font-medium outline-none placeholder:text-stage-foreground focus:border-game"
          rows="1"
          placeholder="Wie weit bist du gekommen?"
          :aria-invalid="tooLong"
          :aria-describedby="`${id}-hint`"
          :disabled="disabled"
        />
        <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="submit" :disabled="disabled || tooLong">Eintragen</button>
          <p
            :id="`${id}-hint`"
            class="text-sm"
            :class="tooLong ? 'text-destructive' : 'text-stage-foreground'"
          >
            {{
              tooLong
                ? `Höchstens ${eventNoteMaxLength} Zeichen.`
                : "Ein Satz reicht. Keiner geht auch."
            }}
          </p>
        </div>
      </div>
    </div>
  </form>
</template>
