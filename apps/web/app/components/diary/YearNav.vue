<script setup lang="ts">
/** Links to the year before and after the shown one, on the same page. */
const props = defineProps<{ year: number; thisYear: number }>();
const route = useRoute();
const yearLink = (value: number) => ({
  path: route.path,
  query: { year: value === props.thisYear ? undefined : value },
});
</script>

<template>
  <div class="flex">
    <NuxtLink
      :to="yearLink(year - 1)"
      class="button button-ghost inline-flex items-center gap-1 px-2.5 text-stage-foreground"
      :aria-label="`Jahr ${year - 1}`"
      ><AppIcon name="back" />{{ year - 1 }}</NuxtLink
    >
    <NuxtLink
      v-if="year < thisYear"
      :to="yearLink(year + 1)"
      class="button button-ghost inline-flex items-center gap-1 px-2.5 text-stage-foreground"
      :aria-label="`Jahr ${year + 1}`"
      >{{ year + 1 }}<AppIcon name="forward"
    /></NuxtLink>
  </div>
</template>
