<script setup lang="ts">
import type { LibraryOverview } from "#shared/library";
/** The collection in four numbers, each a way into that part of the library. */
const props = defineProps<{ overview?: LibraryOverview | null }>();
const counts = computed(() => [
  { label: "Spiele insgesamt", status: undefined, count: props.overview?.total },
  { label: "Spiele ich gerade", status: "playing", count: props.overview?.statuses.playing },
  { label: "Im Backlog", status: "backlog", count: props.overview?.statuses.backlog },
  { label: "Abgeschlossen", status: "completed", count: props.overview?.statuses.completed },
]);
</script>

<template>
  <ul class="grid grid-cols-4 gap-y-4 max-tablet:grid-cols-2">
    <li v-for="{ label, status, count } in counts" :key="label">
      <NuxtLink
        :to="{ path: '/library', query: { status } }"
        class="group/count flex flex-col-reverse text-foreground no-underline"
      >
        <span class="pt-2 text-sm text-stage-foreground group-hover/count:text-foreground">{{
          label
        }}</span>
        <strong
          class="border-b-3 border-shelf pb-1 text-heading leading-none font-strong tracking-[-0.045em] group-hover/count:border-brand"
          >{{ count ?? "–" }}</strong
        >
      </NuxtLink>
    </li>
  </ul>
</template>
