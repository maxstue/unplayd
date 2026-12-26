<script setup lang="ts">
/**
 * Background of a page: a cover, blurred and faded out downwards, whose color becomes the page's
 * accent. Pages without one certain game use the first cover they show. Without any cover a soft
 * glow takes its place. Sits behind the header, so a page shows at most one.
 */
const props = defineProps<{
  src?: string | null;
  /** While the page does not know its cover yet, the previous one keeps the accent. */
  loading?: boolean;
}>();
const pageCover = usePageCover();
const owner = useId();
const shown = ref(props.loading ? null : props.src);
if (import.meta.client && pageCover.value) {
  // Take over from the leaving page, so the accent does not fall back in between.
  pageCover.value = { ...pageCover.value, owner };
}
onMounted(() => {
  watch(
    () => [props.src, props.loading] as const,
    ([src, loading]) => {
      if (loading) {
        return;
      }
      shown.value = src;
      pageCover.value = src ? { owner, src } : null;
    },
    { immediate: true },
  );
});
onBeforeUnmount(() => {
  if (pageCover.value?.owner === owner) {
    pageCover.value = null;
  }
});
</script>

<template>
  <div
    class="pointer-events-none absolute inset-x-0 top-0 -z-10 h-160 max-h-[150vw] overflow-hidden mask-[linear-gradient(#000,#000c_35%,#0005_68%,transparent)] [view-transition-name:stage]"
    aria-hidden="true"
  >
    <!-- Blurring a quarter-size image and scaling it up looks the same and costs far less. -->
    <img
      v-if="shown"
      :src="shown"
      alt=""
      class="size-1/4 origin-top-left scale-400 object-cover opacity-(--stage-opacity) blur-[18px] brightness-(--stage-brightness) saturate-135"
      referrerpolicy="no-referrer"
    />
    <div
      v-else-if="!loading"
      class="size-full bg-[radial-gradient(60%_90%_at_72%_0,color-mix(in_srgb,var(--game)_26%,transparent),transparent)]"
    />
  </div>
</template>
