<script setup lang="ts">
import { gameCount, type GameListSummary } from "#shared/lists";
/** One of the user's lists with its first covers on a shelf. */
const props = defineProps<{ list: GameListSummary }>();
const meta = computed(() =>
  [
    gameCount(props.list.games),
    props.list.completed ? `${props.list.completed} abgeschlossen` : "",
    props.list.shareId ? "Geteilt" : "",
  ]
    .filter(Boolean)
    .join(" · "),
);
</script>

<template>
  <NuxtLink :to="`/lists/${list.id}`" class="group/card block text-inherit no-underline">
    <div class="shelf grid grid-cols-5 items-end gap-2">
      <GameCover
        v-for="cover in list.coverUrls"
        :key="cover"
        :src="cover"
        title=""
        variant="shelf"
        class="transition-transform duration-250 can-hover:group-hover/card:-translate-y-1.5"
      />
      <!-- Keeps the height of a shelf with covers. -->
      <span
        v-if="!list.coverUrls.length"
        class="grid aspect-3/4 place-items-center rounded-t-xs bg-foreground/8 text-stage-foreground"
        ><AppIcon name="list"
      /></span>
    </div>
    <h2
      class="mt-3 px-2 text-lg wrap-anywhere underline-offset-3 can-hover:group-hover/card:underline"
    >
      {{ list.name }}
    </h2>
    <p class="mt-0.5 px-2 text-sm text-stage-foreground">{{ meta }}</p>
  </NuxtLink>
</template>
