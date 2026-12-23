<script setup lang="ts">
/**
 * Marks a library game as completed. Cards reveal it on hover or keyboard focus; touch devices and
 * detail views always show it. `label` adds visible text to the icon; the accessible name always
 * names the game, so several buttons on one page stay distinguishable.
 */
defineProps<{ title: string; disabled?: boolean; label?: string }>();
const emit = defineEmits<{ complete: [] }>();
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center justify-center gap-[0.4rem] motion-safe:[transition:color_200ms_ease,opacity_150ms_ease]"
    :aria-label="`${title} abschließen`"
    :title="label ? undefined : 'Abschließen'"
    :disabled="disabled"
    @click="emit('complete')"
  >
    <svg
      class="size-[17px] flex-none"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12 4 4L19 6" />
    </svg>
    <span v-if="label">{{ label }}</span>
  </button>
</template>
