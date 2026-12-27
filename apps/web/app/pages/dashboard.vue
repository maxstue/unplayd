<script setup lang="ts">
definePageMeta({ middleware: "auth" });
const route = useRoute();
const query = computed(() =>
  typeof route.query.query === "string" ? route.query.query.trim() : "",
);
const searching = computed(() => query.value.length >= 2 && query.value.length <= 200);
useHead({ title: () => (searching.value ? "Suche · Unplayd" : "Übersicht · Unplayd") });
const results = useTemplateRef<{ retry: () => Promise<void> }>("results");
watch(useSearchAttempt(), () => results.value?.retry());
</script>

<template>
  <div>
    <GameSearchResults v-if="searching" ref="results" :query="query" />
    <LibraryOverview v-else />
  </div>
</template>
