<script setup lang="ts">
/** The two views of the diary; both keep the chosen year. */
const route = useRoute();
const tabs = [
  { path: "/diary", label: "Einträge" },
  { path: "/diary/stats", label: "Statistik" },
];
</script>

<template>
  <nav aria-label="Tagebuch" class="page-tabs flex gap-6">
    <NuxtLink
      v-for="tab in tabs"
      :key="tab.path"
      :to="{ path: tab.path, query: { year: route.query.year } }"
      class="page-tab"
      :aria-current="route.path === tab.path ? 'page' : undefined"
      >{{ tab.label }}</NuxtLink
    >
  </nav>
</template>
