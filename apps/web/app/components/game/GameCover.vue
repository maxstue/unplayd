<script setup lang="ts">
type Variant = "card" | "row" | "shelf" | "hero" | "dialog";
const props = withDefaults(
  defineProps<{
    src: string | null;
    title: string;
    variant?: Variant;
    /** Lets the cover travel between pages; the game's ID. */
    travels?: string;
  }>(),
  { variant: "card", travels: undefined },
);
const frames: Record<Variant, string> = {
  card: "rounded-xs",
  row: "rounded-xs",
  // Stands on a shelf line.
  shelf: "rounded-t-xs",
  hero: "rounded-xs shadow-cover",
  dialog: "rounded-xs",
};
const fallbacks: Record<Variant, string> = {
  card: "p-4",
  row: "p-1 text-[0.6rem]",
  shelf: "p-1 text-2xs",
  hero: "p-4 text-lg",
  dialog: "p-[0.3rem] text-[0.65rem]",
};
const root = useTemplateRef<HTMLElement>("root");
const openedGame = useOpenedGame();
// A page may show a game twice, and a name used twice cancels the whole view transition. So among
// the covers inside links only the one opened last has its name, on the way there and back.
const cover = useId();
const linked = ref(true);
const named = computed(() => !linked.value || openedGame.value?.cover === cover);
onMounted(() => {
  const link = root.value?.closest("a");
  linked.value = !!link;
  link?.addEventListener("click", ({ metaKey, ctrlKey, shiftKey, altKey }) => {
    // With a modifier key the game opens in a new tab or window and this page stays.
    if (props.travels && !(metaKey || ctrlKey || shiftKey || altKey)) {
      openedGame.value = { id: props.travels, title: props.title, coverUrl: props.src, cover };
    }
  });
});
const failed = ref(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
</script>

<template>
  <div
    ref="root"
    class="relative aspect-3/4 w-full overflow-hidden bg-muted after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-foreground/12"
    :class="frames[variant]"
    :style="travels && named && { viewTransitionName: `cover-${travels}` }"
  >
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
