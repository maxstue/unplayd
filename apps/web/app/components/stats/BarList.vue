<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
import { NuxtLink } from "#components";
/** Named amounts of games as horizontal bars, relative to the largest one. */
const props = defineProps<{
  items: { label: string; count: number; to?: RouteLocationRaw }[];
}>();
const largest = computed(() => Math.max(...props.items.map(({ count }) => count), 1));
</script>

<template>
  <ul class="grid gap-1.5">
    <li v-for="{ label, count, to } in items" :key="label">
      <component
        :is="to ? NuxtLink : 'div'"
        :to="to"
        class="group/bar block py-1 text-foreground no-underline"
      >
        <span class="mb-1.5 flex items-baseline justify-between gap-4">
          <span class="underline-offset-3 group-[a:hover]/bar:underline">{{ label }}</span>
          <strong class="font-strong">{{ count }}</strong>
        </span>
        <span class="block h-2 rounded-xs bg-foreground/10" aria-hidden="true">
          <span
            v-if="count"
            class="block h-full min-w-1 rounded-xs bg-brand"
            :style="{ width: `${(count / largest) * 100}%` }"
          />
        </span>
      </component>
    </li>
  </ul>
</template>
