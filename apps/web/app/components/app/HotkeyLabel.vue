<script setup lang="ts">
import { formatForDisplay, useSuspendCharacterKeys } from "@tanstack/vue-hotkeys";
import type { Command } from "~/utils/commands";
const props = defineProps<{ hotkey: NonNullable<Command["hotkey"]> }>();
// Single keys can be turned off; their labels then fade.
const suspended = useSuspendCharacterKeys();
const off = computed(() => suspended.value && !String(props.hotkey).includes("Mod"));
// The keys of every step, named as on a German keyboard.
const steps = computed(() =>
  [props.hotkey]
    .flat()
    .map((chord) => formatForDisplay(chord, { parts: true, keyLabels: { Control: "Strg" } })),
);
</script>

<template>
  <span class="flex flex-none items-center gap-1" :class="off && 'opacity-40'">
    <template v-for="(keys, step) in steps" :key="step">
      <span v-if="step" class="text-2xs text-muted-foreground">dann</span>
      <kbd
        v-for="key in keys"
        :key="key"
        class="grid h-5.5 min-w-5.5 place-items-center rounded-xs border border-border-strong px-1 font-sans text-2xs text-muted-foreground"
        >{{ key }}</kbd
      >
    </template>
  </span>
</template>
