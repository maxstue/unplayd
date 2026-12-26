<script setup lang="ts">
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ stay: []; leave: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
watch(
  () => props.open,
  (open) => (open ? dialog.value?.showModal() : dialog.value?.close()),
  { flush: "post" },
);
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    aria-labelledby="unsaved-note-title"
    aria-describedby="unsaved-note-description"
    @cancel.prevent="emit('stay')"
    @keydown.esc.prevent="emit('stay')"
    @click="$event.target === dialog && emit('stay')"
  >
    <div class="dialog-content">
      <h2 id="unsaved-note-title" class="mb-[0.65rem]">Notiz nicht gespeichert</h2>
      <p id="unsaved-note-description" class="text-compact leading-[1.7] text-muted-foreground">
        Wenn du die Seite verlässt, gehen deine Änderungen an der Notiz verloren.
      </p>
      <div class="dialog-actions mt-6">
        <button type="button" class="button-secondary" autofocus @click="emit('stay')">
          Weiter bearbeiten
        </button>
        <button type="button" class="button-danger" @click="emit('leave')">Verwerfen</button>
      </div>
    </div>
  </dialog>
</template>
