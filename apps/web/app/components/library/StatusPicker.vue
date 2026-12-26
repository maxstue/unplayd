<script setup lang="ts">
import { statusLabels, type PlayStatus } from "#shared/library";
// Buttons instead of radios: arrow keys must not write every status they pass.
const props = defineProps<{ status: PlayStatus; disabled?: boolean }>();
const emit = defineEmits<{ change: [status: PlayStatus] }>();
function select(status: PlayStatus) {
  if (!props.disabled && status !== props.status) {
    emit("change", status);
  }
}
</script>

<template>
  <div
    class="segments max-phone:grid max-phone:grid-cols-2"
    role="group"
    aria-label="Spielstatus"
    :aria-busy="disabled"
  >
    <button
      v-for="(label, value) in statusLabels"
      :key="value"
      type="button"
      class="max-phone:first:col-span-2"
      :aria-pressed="status === value"
      :aria-disabled="disabled"
      @click="select(value)"
    >
      {{ label }}
    </button>
  </div>
</template>
