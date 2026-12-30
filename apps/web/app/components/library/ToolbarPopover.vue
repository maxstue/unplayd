<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui";
/** A toolbar button that opens a small window with settings of the list; on phones only its icon shows. */
defineProps<{
  label: string;
  icon: "filter" | "display";
  /** How many settings differ from the default. */
  count?: number;
}>();
const open = ref(false);
// The page is kept, so going back in the browser has to close the window.
onDeactivated(() => {
  open.value = false;
});
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger
      class="button-secondary relative inline-flex min-w-11 items-center justify-center gap-2 aria-expanded:bg-accent max-phone:px-0"
    >
      <AppIcon :name="icon" /><span class="max-phone:sr-only">{{ label }}</span>
      <span
        v-if="count"
        class="grid size-5 place-items-center rounded-full bg-foreground text-xs text-background max-phone:absolute max-phone:-top-1.5 max-phone:-right-1.5"
        >{{ count }}</span
      >
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="8"
        :collision-padding="16"
        :aria-label="label"
        data-toolbar-popover
        class="z-40 grid w-72 max-w-[calc(100vw-2rem)] gap-4 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-popover outline-none"
        @open-auto-focus.prevent="($event.target as HTMLElement).focus()"
      >
        <slot />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
