<script setup lang="ts">
import { ownershipLabels, type LibraryPlatforms, type Ownership } from "#shared/library";
/** How the user has a game, unless it is still wished for, and its platform; an empty `platformId` means none. */
const props = defineProps<{
  ownership: Ownership;
  platformId: string;
  platforms: LibraryPlatforms["items"];
  disabled?: boolean;
}>();
const emit = defineEmits<{ ownership: [value: Ownership]; platform: [id: string] }>();
const root = useTemplateRef<HTMLElement>("root");
// Saving disables the select that was just used, which drops its focus.
let used: HTMLElement | null = null;
watch(
  () => props.disabled,
  async (disabled) => {
    if (disabled) {
      const active = document.activeElement as HTMLElement | null;
      used = root.value?.contains(active) ? active : null;
      return;
    }
    await nextTick();
    if (!document.activeElement || document.activeElement === document.body) {
      used?.focus();
    }
    used = null;
  },
);
</script>

<template>
  <div ref="root" class="grid grid-cols-2 gap-4">
    <div v-if="ownership !== 'wishlist'">
      <label for="ownership">Besitz</label
      ><select
        id="ownership"
        :value="ownership"
        :disabled="disabled"
        @change="emit('ownership', ($event.target as HTMLSelectElement).value as Ownership)"
      >
        <option v-for="value in ['owned', 'subscription'] as const" :key="value" :value="value">
          {{ ownershipLabels[value] }}
        </option>
      </select>
    </div>
    <div>
      <label for="platform">Plattform</label
      ><select
        id="platform"
        :value="platformId"
        :disabled="disabled"
        @change="emit('platform', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">Ohne Plattform</option>
        <option v-for="platform in platforms" :key="platform.id" :value="platform.id">
          {{ platform.name }}
        </option>
      </select>
    </div>
  </div>
</template>
