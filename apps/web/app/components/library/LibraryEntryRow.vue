<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
/** One game as a line that opens its page. */
defineProps<{ entry: LibraryEntryView; meta: string; returnTo: string }>();
</script>

<template>
  <li class="hairline py-1.5">
    <NuxtLink
      :to="{ path: `/games/${entry.gameId}`, query: { returnTo } }"
      class="group/row flex items-center gap-4 py-1.5 leading-snug text-foreground no-underline"
    >
      <span class="w-11 flex-none"
        ><GameCover
          :src="entry.game.coverUrl"
          :title="entry.game.title"
          variant="row"
          :travels="entry.gameId"
          class="transition-transform duration-250 can-hover:group-hover/row:-translate-y-1"
      /></span>
      <span class="grid min-w-0 flex-1 gap-1">
        <strong
          class="text-base font-medium wrap-anywhere underline-offset-3 group-hover/row:underline"
          >{{ entry.game.title }}</strong
        >
        <span class="font-normal text-stage-foreground">{{ meta }}</span>
      </span>
      <AppIcon name="forward" class="text-stage-foreground" />
    </NuxtLink>
  </li>
</template>
