<script setup lang="ts">
import {
  countOf,
  libraryTabs,
  tabOf,
  type LibraryFilters,
  type LibraryOverview,
  type LibraryTab,
} from "#shared/library";
/** The parts of the library: its games by status, and the user's own lists. */
const props = defineProps<{
  /** The filters of the listed games; without them the own lists are open. */
  filters?: LibraryFilters;
  overview?: LibraryOverview | null;
}>();
/** Tabs keep the order by title and the filters they share but start at the first page. */
const tabs = computed(() => {
  const { query, platformId, favorite, sort, status: current } = props.filters ?? {};
  const shared = { query, platformId, favorite, sort: sort === "title" ? sort : undefined };
  const statuses = [undefined, ...(Object.keys(libraryTabs) as LibraryTab[])].map((status) => ({
    label: status ? libraryTabs[status] : "Alle",
    count: status ? countOf(props.overview, status) : props.overview?.total,
    current: !!props.filters && (current && tabOf(current)) === status,
    to: { path: "/library", query: { ...shared, status } },
  }));
  return [
    ...statuses,
    { label: "Listen", count: undefined, current: !props.filters, to: { path: "/lists" } },
  ];
});
</script>

<template>
  <nav
    aria-label="Bereiche der Bibliothek"
    class="page-tabs flex flex-wrap gap-x-6 max-phone:justify-between max-phone:gap-x-1"
  >
    <NuxtLink
      v-for="item in tabs"
      :key="item.label"
      :to="item.to"
      class="page-tab max-phone:text-[min(1rem,3.9vw)]"
      :aria-current="item.current ? 'page' : undefined"
      >{{ item.label }}
      <span
        v-if="item.count !== undefined"
        class="text-sm font-normal tracking-normal max-phone:sr-only"
        >{{ item.count }}</span
      ></NuxtLink
    >
  </nav>
</template>
