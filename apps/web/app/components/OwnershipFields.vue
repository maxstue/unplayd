<script setup lang="ts">
import type { components } from "#shared/generated/api";
import { ownershipLabels, type Ownership } from "#shared/library";
type Platform = components["schemas"]["Platform"];
defineProps<{
  ownership: Ownership;
  /** The selected platform's ID, or `null` for none. */
  platformId: string | null;
  platforms: Platform[];
  disabled?: boolean;
}>();
const emit = defineEmits<{
  "update:ownership": [value: Ownership];
  "update:platformId": [value: string | null];
}>();
</script>

<template>
  <div>
    <label for="ownership">Besitz</label>
    <select
      id="ownership"
      :value="ownership"
      :disabled="disabled"
      @change="emit('update:ownership', ($event.target as HTMLSelectElement).value as Ownership)"
    >
      <option v-for="(label, value) in ownershipLabels" :key="value" :value="value">
        {{ label }}
      </option>
    </select>
  </div>
  <div>
    <label for="platform">Plattform</label>
    <select
      id="platform"
      :value="platformId ?? ''"
      :disabled="disabled"
      @change="emit('update:platformId', ($event.target as HTMLSelectElement).value || null)"
    >
      <option value="">Ohne Plattform</option>
      <option v-for="platform in platforms" :key="platform.id" :value="platform.id">
        {{ platform.name }}
      </option>
    </select>
  </div>
</template>
