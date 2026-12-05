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
    class="complete-action"
    :class="{ 'with-label': !!label }"
    :aria-label="`${title} abschließen`"
    :title="label ? undefined : 'Abschließen'"
    :disabled="disabled"
    @click="emit('complete')"
  >
    <svg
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
