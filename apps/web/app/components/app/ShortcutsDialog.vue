<script setup lang="ts">
import { useSuspendCharacterKeys } from "@tanstack/vue-hotkeys";
import type { Command } from "~/utils/commands";
/** Lists the hotkeys of the open page and turns the ones without Ctrl or Cmd on and off. */
defineProps<{ groups: { name: string; commands: Command[] }[] }>();
const storageKey = "unplayd:single-key-shortcuts";
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
// The labels of the keys depend on the browser's platform, so the server renders none.
const opened = ref(false);
function open() {
  opened.value = true;
  dialog.value?.showModal();
}
defineExpose({ open });
const suspended = useSuspendCharacterKeys();
onMounted(() => {
  try {
    suspended.value = localStorage.getItem(storageKey) === "off";
  } catch {
    // Storage can be blocked; the setting then lasts until the page is reloaded.
  }
});
function setSingleKeys(on: boolean) {
  suspended.value = !on;
  try {
    localStorage.setItem(storageKey, on ? "on" : "off");
  } catch {
    // Blocked storage: the setting still applies until the page is reloaded.
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog outline-none"
    aria-labelledby="shortcuts-title"
    @close="opened = false"
    @keydown.esc.prevent="dialog?.close()"
    @click="$event.target === dialog && dialog?.close()"
  >
    <div v-if="opened" class="dialog-content">
      <h2 id="shortcuts-title">Tastenkürzel</h2>
      <section v-for="group in groups" :key="group.name" class="mt-5">
        <h3 class="text-xs text-muted-foreground">{{ group.name }}</h3>
        <ul>
          <li
            v-for="command in group.commands"
            :key="command.id"
            class="flex min-h-8 items-center justify-between gap-4 text-sm"
          >
            {{ command.label }}<HotkeyLabel v-if="command.hotkey" :hotkey="command.hotkey" />
          </li>
        </ul>
      </section>
      <label class="mt-5 mb-0 flex min-h-11 items-center gap-3 border-t pt-4 text-foreground">
        <input
          type="checkbox"
          class="size-5 min-h-0 flex-none accent-brand"
          :checked="!suspended"
          @change="setSingleKeys(($event.target as HTMLInputElement).checked)"
        />
        Kürzel ohne Strg oder Cmd verwenden
      </label>
      <div class="dialog-actions mt-5">
        <button type="button" class="button-secondary" @click="dialog?.close()">Schließen</button>
      </div>
    </div>
  </dialog>
</template>
