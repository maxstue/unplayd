<script setup lang="ts">
/** Counts along an ordered scale, such as ratings or months, as columns on a shelf. */
const props = defineProps<{
  /** `name` is what a screen reader says for the column; the short label is only visible. */
  columns: { label: string; name: string; count: number }[];
}>();
const largest = computed(() => Math.max(...props.columns.map(({ count }) => count), 1));
</script>

<template>
  <ol
    class="grid text-center text-sm"
    :style="{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }"
  >
    <li v-for="{ label, name, count } in columns" :key="label">
      <span class="sr-only">{{ name }}: {{ count }}</span>
      <div aria-hidden="true">
        <div class="flex h-40 flex-col justify-end border-b-3 border-shelf px-[12%]">
          <span v-if="count" class="pb-1 font-strong">{{ count }}</span>
          <div
            v-if="count"
            class="rounded-t-xs bg-brand"
            :style="{ height: `${(count / largest) * 80}%` }"
          />
        </div>
        <span class="block pt-1.5 text-stage-foreground max-phone:text-xs">{{ label }}</span>
      </div>
    </li>
  </ol>
</template>
