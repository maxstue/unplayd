<script setup lang="ts">
import type { LibraryEntryView } from "#shared/library";
defineProps<{ entry: LibraryEntryView | null }>();
const emit = defineEmits<{ cancel: []; confirm: [id: string] }>();
</script>

<template>
  <Transition name="dialog-motion">
    <RemoveDialog
      v-if="entry"
      animated
      :game="entry.game"
      heading="Spiel entfernen?"
      action="Spiel entfernen"
      @cancel="emit('cancel')"
      @confirm="emit('confirm', entry.gameId)"
      >„{{ entry.game.title }}“ wird aus deiner Bibliothek entfernt. Persönliche Daten zu diesem
      Spiel werden ebenfalls gelöscht.</RemoveDialog
    >
  </Transition>
</template>
