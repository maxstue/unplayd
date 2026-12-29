import { useHotkeys } from "@tanstack/vue-hotkeys";
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  type ComputedRef,
} from "vue";
import type { Command } from "../utils/commands";

export type CommandRegistry = Map<symbol, ComputedRef<Command[]>>;

/**
 * Offers commands in the command menu and through their hotkeys while the component is mounted.
 *
 * @param list - Returns the commands that are possible right now; reactive.
 */
export function useCommands(list: () => Command[]) {
  const registry = useNuxtApp().$commands;
  const key = Symbol("commands");
  // A kept page is still mounted while another one shows.
  const shown = ref(true);
  onActivated(() => {
    shown.value = true;
  });
  onDeactivated(() => {
    shown.value = false;
  });
  const commands = computed(() => (shown.value ? list() : []));
  onMounted(() => registry.set(key, commands));
  onUnmounted(() => registry.delete(key));
  useHotkeys(() =>
    commands.value.map(({ hotkey, run }) => ({
      hotkey,
      callback: (event) => {
        // An open dialog owns the keyboard, and a held key must not repeat a change.
        if (!event.repeat && !document.querySelector("dialog[open]")) {
          run();
        }
      },
    })),
  );
}
