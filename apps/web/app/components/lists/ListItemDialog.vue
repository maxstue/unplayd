<script setup lang="ts">
import { listNoteMaxLength, type GameListItem, type GameListItemPatch } from "#shared/lists";
/** Changes the note and the place of a listed game; `save` resolves to whether that worked. */
const props = defineProps<{
  save: (item: GameListItem, patch: GameListItemPatch) => Promise<boolean>;
}>();
const dialog = useTemplateRef<{ open: () => Promise<void>; close: () => void }>("dialog");
const id = useId();
const item = ref<GameListItem>();
const note = ref("");
const position = ref(1);
const last = ref(1);
let before = 1;
const saving = ref(false);
const failed = ref(false);
/** Opens for a game at a position counted from 1 on a list with `count` games. */
function open(listed: GameListItem, at: number, count: number) {
  item.value = listed;
  note.value = listed.note ?? "";
  position.value = at;
  before = at;
  last.value = count;
  failed.value = false;
  return dialog.value?.open();
}
defineExpose({ open });
async function submit() {
  if (!item.value || saving.value) {
    return;
  }
  const text = note.value.trim() || null;
  const patch: GameListItemPatch = {
    ...(text === item.value.note ? {} : { note: text }),
    ...(position.value === before ? {} : { position: position.value }),
  };
  failed.value = false;
  saving.value = true;
  const saved = !Object.keys(patch).length || (await props.save(item.value, patch));
  saving.value = false;
  if (saved) {
    dialog.value?.close();
  } else {
    failed.value = true;
  }
}
</script>

<template>
  <FormDialog
    ref="dialog"
    v-slot="{ close }"
    title="Notiz und Position"
    :subtitle="item?.game.title"
  >
    <form class="mt-6 grid gap-4" @submit.prevent="submit()">
      <div>
        <label class="font-medium" :for="`${id}-note`">Notiz</label>
        <textarea
          :id="`${id}-note`"
          v-model="note"
          autofocus
          class="block field-sizing-content max-h-60 resize-none leading-snug"
          rows="2"
          :maxlength="listNoteMaxLength"
          placeholder="Warum steht das Spiel hier?"
        />
      </div>
      <div>
        <label class="font-medium" :for="`${id}-position`">Position</label>
        <input
          :id="`${id}-position`"
          v-model.number="position"
          type="number"
          inputmode="numeric"
          class="w-28"
          min="1"
          :max="last"
          required
        />
      </div>
      <p v-if="failed" role="alert" class="text-sm text-destructive">
        Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.
      </p>
      <div class="dialog-actions mt-2">
        <button type="button" class="button-secondary" @click="close()">Abbrechen</button>
        <button type="submit" :disabled="saving">Speichern</button>
      </div>
    </form>
  </FormDialog>
</template>
