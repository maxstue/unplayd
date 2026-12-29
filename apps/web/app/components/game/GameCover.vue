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
const { game: travelling, covers } = useTravellingCover();
// The cover on a game's own page is never inside a link and always has the name. Elsewhere only the
// cover the game was opened from has it, and only while that game opens or closes.
const id = useId();
const linked = ref(true);
const named = computed(
  () =>
    !linked.value ||
    (!!props.travels && travelling.value === props.travels && covers.value[props.travels] === id),
);
onMounted(() => {
  // `data-game` surrounds a cover and all links that open its game.
  const area = root.value?.closest<HTMLElement>("[data-game]") ?? root.value?.closest("a");
  linked.value = !!area;
  area?.addEventListener("click", ({ target, metaKey, ctrlKey, shiftKey, altKey }) => {
    const { travels } = props;
    const link = (target as Element).closest("a")?.getAttribute("href");
    // With a modifier key the game opens in a new tab or window and this page stays.
    if (
      travels &&
      link?.startsWith(`/games/${travels}`) &&
      !(metaKey || ctrlKey || shiftKey || altKey)
    ) {
      covers.value[travels] = id;
      openedGame.value = { id: travels, title: props.title, coverUrl: props.src };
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
