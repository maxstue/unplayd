import type { CommandRegistry } from "../composables/useCommands";

// One registry per app instance, so server-rendered requests never share commands.
export default defineNuxtPlugin(() => ({
  provide: { commands: shallowReactive<CommandRegistry>(new Map()) },
}));
