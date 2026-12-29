<script setup lang="ts">
/** Opens a list to everyone with its link and closes it again; `share` resolves to whether that worked. */
const props = defineProps<{
  name: string;
  shareId: string | null;
  share: (shared: boolean) => Promise<boolean>;
}>();
const dialog = useTemplateRef<{ open: () => Promise<void> }>("dialog");
const id = useId();
const saving = ref(false);
const failed = ref(false);
const copied = ref(false);
const canShare = ref(false);
const link = computed(() =>
  props.shareId ? new URL(`/shared/${props.shareId}`, window.location.origin).href : "",
);
function open() {
  failed.value = false;
  copied.value = false;
  canShare.value = typeof navigator.share === "function";
  return dialog.value?.open();
}
defineExpose({ open });
async function change(shared: boolean) {
  failed.value = false;
  copied.value = false;
  saving.value = true;
  failed.value = !(await props.share(shared));
  saving.value = false;
}
const field = useTemplateRef<HTMLInputElement>("field");
async function copy() {
  try {
    await navigator.clipboard.writeText(link.value);
    copied.value = true;
  } catch {
    // Without access to the clipboard the user can still copy the selected link.
    field.value?.select();
  }
}
// Closing the system's share sheet rejects, which is no error.
const send = () => navigator.share({ title: props.name, url: link.value }).catch(() => {});
</script>

<template>
  <FormDialog ref="dialog" title="Liste teilen" :subtitle="name">
    <p class="mt-4 text-sm/relaxed text-muted-foreground">
      Wer den Link hat, kann die Liste auch ohne Konto ansehen: Name, Beschreibung, Spiele und deine
      Notizen dazu. Deine Bibliothek, dein Tagebuch und deine Bewertungen bleiben privat.
    </p>
    <template v-if="shareId">
      <label class="mt-5 font-medium" :for="`${id}-link`">Link</label>
      <input
        :id="`${id}-link`"
        ref="field"
        :value="link"
        readonly
        class="text-sm text-ellipsis"
        @focus="field?.select()"
      />
      <div class="mt-3 flex flex-wrap gap-3">
        <button type="button" class="inline-flex items-center gap-2" autofocus @click="copy()">
          <AppIcon :name="copied ? 'check' : 'link'" />{{ copied ? "Kopiert" : "Link kopieren" }}
        </button>
        <button v-if="canShare" type="button" class="button-secondary" @click="send()">
          Senden …
        </button>
      </div>
      <output class="sr-only">{{ copied ? "Link kopiert." : "" }}</output>
      <div class="mt-6 border-t pt-4">
        <button
          type="button"
          class="button-ghost -ml-4 text-destructive"
          :disabled="saving"
          @click="change(false)"
        >
          Nicht mehr teilen
        </button>
        <p class="text-compact text-muted-foreground">
          Der Link führt dann ins Leere. Teilst du die Liste später wieder, bekommt sie einen neuen.
        </p>
      </div>
    </template>
    <div v-else class="dialog-actions mt-6">
      <button
        type="button"
        class="inline-flex items-center justify-center gap-2"
        autofocus
        :disabled="saving"
        @click="change(true)"
      >
        <AppIcon name="link" />Link erstellen
      </button>
    </div>
    <p v-if="failed" role="alert" class="mt-4 text-sm text-destructive">
      Das konnte nicht gespeichert werden. Bitte versuche es erneut.
    </p>
  </FormDialog>
</template>
