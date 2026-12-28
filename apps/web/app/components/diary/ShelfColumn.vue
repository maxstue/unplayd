<script setup lang="ts">
import type { LibraryEventView } from "#shared/timeline";
/** One step in time on a shelf: the games of that day or month above their label. */
defineProps<{ games: LibraryEventView["game"][]; current?: boolean }>();
</script>

<template>
  <div class="flex min-w-0 flex-col text-center text-compact text-stage-foreground">
    <div
      aria-hidden="true"
      class="flex flex-1 flex-col justify-end gap-1 border-b-3 border-shelf px-[clamp(1px,0.3vw,6px)]"
    >
      <GameCover
        v-for="game in games"
        :key="game.id"
        :src="game.coverUrl"
        :title="game.title"
        variant="shelf"
      />
      <span
        v-if="current && !games.length"
        class="block aspect-3/4 rounded-t-xs border-[1.5px] border-b-0 border-dashed border-brand"
      />
    </div>
    <span class="min-h-6.5 pt-1.5 leading-snug"><slot /></span>
  </div>
</template>
