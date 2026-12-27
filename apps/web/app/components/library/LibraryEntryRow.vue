<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
/** One game as a line that puts it in front when pressed. */
defineProps<{ entry: LibraryEntryView; meta: string; disabled?: boolean }>();
const emit = defineEmits<{ select: [] }>();
</script>

<template>
  <li class="hairline py-1.5">
    <button
      type="button"
      class="group/row flex w-full items-center gap-4 border-0 bg-transparent px-0 py-1.5 text-left leading-snug text-foreground hover:opacity-100"
      :disabled="disabled"
      @click="emit('select')"
    >
      <span class="w-11 flex-none"
        ><GameCover :src="entry.game.coverUrl" :title="entry.game.title" variant="row"
      /></span>
      <span class="grid min-w-0 flex-1 gap-1">
        <strong
          class="text-base font-strong wrap-anywhere underline-offset-3 group-hover/row:underline"
          >{{ entry.game.title }}</strong
        >
        <span class="font-normal text-stage-foreground">{{ meta }}</span>
      </span>
      <AppIcon name="forward" class="text-stage-foreground" />
    </button>
  </li>
</template>
