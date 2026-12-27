<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
/** Named amounts of games as horizontal bars, relative to the largest one. */
const props = defineProps<{
  items: { label: string; count: number; to?: RouteLocationRaw }[];
}>();
const largest = computed(() => Math.max(...props.items.map(({ count }) => count), 1));
</script>

<template>
  <ul class="grid gap-3.5">
    <li v-for="{ label, count, to } in items" :key="label">
      <div class="mb-1.5 flex items-baseline justify-between gap-4">
        <NuxtLink v-if="to" :to="to" class="text-foreground no-underline hover:underline">{{
          label
        }}</NuxtLink>
        <span v-else>{{ label }}</span>
        <strong class="font-strong">{{ count }}</strong>
      </div>
      <div class="h-2 rounded-xs bg-foreground/10" aria-hidden="true">
        <div
          v-if="count"
          class="h-full min-w-1 rounded-xs bg-brand"
          :style="{ width: `${(count / largest) * 100}%` }"
        />
      </div>
    </li>
  </ul>
</template>
