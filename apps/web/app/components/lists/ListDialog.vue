<script setup lang="ts">
import { listDescriptionMaxLength, listNameMaxLength, type GameListDraft } from "#shared/lists";
/** Creates a list or changes its texts; `save` resolves to whether that worked. */
const props = defineProps<{
  list?: GameListDraft;
  save: (draft: GameListDraft) => Promise<boolean>;
}>();
const dialog = useTemplateRef<{ open: () => Promise<void>; close: () => void }>("dialog");
const id = useId();
const name = ref("");
const description = ref("");
const ranked = ref(false);
const saving = ref(false);
const failed = ref(false);
function open() {
  name.value = props.list?.name ?? "";
  description.value = props.list?.description ?? "";
  ranked.value = props.list?.ranked ?? false;
  failed.value = false;
  return dialog.value?.open();
}
defineExpose({ open });
async function submit() {
  if (saving.value || !name.value.trim()) {
    return;
  }
  failed.value = false;
  saving.value = true;
  const saved = await props.save({
    name: name.value.trim(),
    description: description.value.trim() || null,
    ranked: ranked.value,
  });
  saving.value = false;
  if (saved) {
    dialog.value?.close();
  } else {
    failed.value = true;
  }
}
</script>

<template>
  <FormDialog ref="dialog" v-slot="{ close }" :title="list ? 'Liste bearbeiten' : 'Neue Liste'">
    <form class="mt-6 grid gap-4" @submit.prevent="submit()">
      <div>
        <label class="font-medium" :for="`${id}-name`">Name</label>
        <input
          :id="`${id}-name`"
          v-model="name"
          autofocus
          required
          :maxlength="listNameMaxLength"
          placeholder="Meine Top 10"
          autocomplete="off"
        />
      </div>
      <div>
        <label class="font-medium" :for="`${id}-description`"
          >Beschreibung <span class="font-normal text-muted-foreground">(optional)</span></label
        >
        <textarea
          :id="`${id}-description`"
          v-model="description"
          class="block field-sizing-content max-h-60 resize-none leading-snug"
          rows="2"
          :maxlength="listDescriptionMaxLength"
        />
      </div>
      <label class="mb-0 flex min-h-11 cursor-pointer items-center gap-3 text-foreground">
        <input v-model="ranked" type="checkbox" class="size-5 min-h-0 flex-none accent-brand" />
        <span>Als Rangliste mit Platznummern zeigen</span>
      </label>
      <p v-if="failed" role="alert" class="text-sm text-destructive">
        Die Liste konnte nicht gespeichert werden. Bitte versuche es erneut.
      </p>
      <div class="dialog-actions mt-2">
        <button type="button" class="button-secondary" @click="close()">Abbrechen</button>
        <button type="submit" :disabled="saving || !name.trim()">
          {{ list ? "Speichern" : "Liste anlegen" }}
        </button>
      </div>
    </form>
  </FormDialog>
</template>
