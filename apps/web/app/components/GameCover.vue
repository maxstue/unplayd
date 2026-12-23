<script setup lang="ts">
type Variant = "card" | "row" | "tile" | "dialog";
const props = withDefaults(
  defineProps<{ src: string | null; title: string; variant?: Variant }>(),
  { variant: "card" },
);
const frames: Record<Variant, string> = {
  // The whole card keeps its hover state, including while over its action buttons.
  card: "w-full rounded-lg border group-hover/card:outline-2 group-hover/card:outline-offset-2 group-hover/card:outline-primary",
  row: "w-[54px] flex-none rounded-[0.3rem] border",
  tile: "w-full",
  dialog: "w-full rounded-lg border",
};
const fallbacks: Record<Variant, string> = {
  card: "p-4",
  row: "p-1 text-[0.6rem]",
  tile: "p-4",
  dialog: "p-[0.3rem] text-[0.65rem]",
};
const failed = ref(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
</script>

<template>
  <div class="relative aspect-3/4 overflow-hidden bg-card" :class="frames[variant]">
    <img
      v-if="src && !failed"
      :src="src"
      alt=""
      class="size-full object-cover"
      loading="lazy"
      width="264"
      height="352"
      referrerpolicy="no-referrer"
      @error="failed = true"
    />
    <span
      v-else
      class="grid h-full place-content-center text-center font-semibold text-muted-foreground"
      :class="fallbacks[variant]"
      aria-hidden="true"
      >{{ title }}</span
    >
    <slot />
  </div>
</template>
