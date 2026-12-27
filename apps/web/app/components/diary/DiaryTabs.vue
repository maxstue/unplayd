<script setup lang="ts">
/** The two views of looking back; both keep the chosen year. */
const route = useRoute();
const tabs = [
  { path: "/diary", label: "Tagebuch" },
  { path: "/diary/stats", label: "Statistik" },
];
</script>

<template>
  <nav aria-label="Rückblick" class="flex gap-6">
    <NuxtLink
      v-for="tab in tabs"
      :key="tab.path"
      :to="{ path: tab.path, query: { year: route.query.year } }"
      class="flex min-h-12 items-center border-b-3 border-transparent text-xl font-strong tracking-[-0.035em] text-muted-foreground no-underline hover:text-foreground aria-[current=page]:border-brand aria-[current=page]:text-foreground max-phone:text-lg"
      :aria-current="route.path === tab.path ? 'page' : undefined"
      >{{ tab.label }}</NuxtLink
    >
  </nav>
</template>
