<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
/** One game as a line: what it is, when it was last played and where the user left off. */
defineProps<{ entry: LibraryEntryView; meta: string; note?: string | null; returnTo: string }>();
</script>

<template>
  <li class="hairline flex items-center justify-between gap-4 py-3">
    <NuxtLink
      :to="{ path: `/games/${entry.gameId}`, query: { returnTo } }"
      class="group/row flex min-w-0 flex-1 items-start gap-4 leading-snug text-foreground no-underline"
    >
      <span class="w-13 flex-none"
        ><GameCover
          :src="entry.game.coverUrl"
          :title="entry.game.title"
          variant="row"
          :travels="entry.gameId"
      /></span>
      <span class="grid min-w-0 gap-1">
        <strong class="font-strong wrap-anywhere underline-offset-3 group-hover/row:underline">{{
          entry.game.title
        }}</strong>
        <span class="text-sm text-muted-foreground">{{ meta }}</span>
        <span v-if="note" class="text-base wrap-anywhere">{{ note }}</span>
      </span>
    </NuxtLink>
    <slot />
  </li>
</template>
