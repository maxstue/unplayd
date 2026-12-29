<script setup lang="ts">
/** A dialog that a page opens for a task of its own. Its content starts anew each time it opens. */
defineProps<{ title: string; subtitle?: string }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const id = useId();
const opened = ref(false);
// Selecting text may end outside of the dialog, which is no click on the backdrop.
const pressedBackdrop = ref(false);
async function open() {
  opened.value = true;
  await nextTick();
  if (!dialog.value?.open) {
    dialog.value?.showModal();
  }
}
const close = () => dialog.value?.close();
// Going back in the browser also leaves the dialog.
onDeactivated(close);
defineExpose({ open, close });
</script>

<template>
  <!-- The close event comes late, when the dialog may already be open again. -->
  <dialog
    ref="dialog"
    class="dialog"
    :aria-labelledby="`${id}-title`"
    @close="opened = !!dialog?.open"
    @keydown.esc.prevent="close()"
    @pointerdown="pressedBackdrop = $event.target === dialog"
    @click="pressedBackdrop && $event.target === dialog && close()"
  >
    <div v-if="opened" class="dialog-content">
      <h2 :id="`${id}-title`" class="mr-6">{{ title }}</h2>
      <p v-if="subtitle" class="mt-1 text-compact wrap-anywhere text-muted-foreground">
        {{ subtitle }}
      </p>
      <slot :close="close" />
      <!-- Comes last, so that a dialog opens with the focus on its first field. -->
      <button
        type="button"
        class="absolute top-[0.35rem] right-[0.35rem] min-h-9 w-9 bg-transparent p-2 text-muted-foreground"
        aria-label="Schließen"
        @click="close()"
      >
        <AppIcon name="close" class="size-5" />
      </button>
    </div>
  </dialog>
</template>
