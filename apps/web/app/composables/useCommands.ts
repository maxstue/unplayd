import { useHotkeys } from "@tanstack/vue-hotkeys";
import { computed, onMounted, onUnmounted, type ComputedRef } from "vue";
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
  const commands = computed(list);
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
