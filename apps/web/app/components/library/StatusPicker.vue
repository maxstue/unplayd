<script setup lang="ts">
import { statusLabels, type GameStatus } from "#shared/library";
// Buttons instead of radios: arrow keys must not write every status they pass.
// Without a status, none is pressed yet: the game is not in the library.
const props = defineProps<{ status?: GameStatus; disabled?: boolean }>();
const emit = defineEmits<{ change: [status: GameStatus] }>();
function select(status: GameStatus) {
  if (!props.disabled && status !== props.status) {
    emit("change", status);
  }
}
</script>

<template>
  <fieldset
    class="segments max-phone:grid max-phone:w-full max-phone:grid-cols-3 max-phone:*:px-1"
    aria-label="Spielstatus"
    :aria-busy="disabled"
  >
    <button
      v-for="(label, value) in statusLabels"
      :key="value"
      type="button"
      :aria-pressed="status === value"
      :aria-disabled="disabled"
      @click="select(value)"
    >
      {{ label }}
    </button>
  </fieldset>
</template>
