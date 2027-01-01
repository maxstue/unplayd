<script setup lang="ts">
const diagnostics = defineModel<boolean>("diagnostics", { required: true });
const statistics = defineModel<boolean>("statistics", { required: true });
</script>
<template>
  <div class="divide-y divide-border border-y border-border">
    <label class="flex cursor-pointer items-center justify-between gap-4 py-3">
      <span
        ><strong>Fehlerdiagnose</strong
        ><span class="block text-muted-foreground"
          >Browserfehler, betroffene Seite und technische Details</span
        ></span
      >
      <input v-model="diagnostics" type="checkbox" class="size-5 shrink-0 accent-brand" />
    </label>
    <label class="flex cursor-pointer items-center justify-between gap-4 py-3">
      <span
        ><strong>Nutzungsstatistik</strong
        ><span class="block text-muted-foreground"
          >Seitenaufrufe und genutzte Funktionen</span
        ></span
      >
      <input v-model="statistics" type="checkbox" class="size-5 shrink-0 accent-brand" />
    </label>
  </div>
</template>
