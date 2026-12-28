<script setup lang="ts">
/**
 * Background of every page, exactly one each: the cover of the page's game, blurred and faded out
 * downwards. Lists use their first game. Pages without a cover get a soft glow in the brand color.
 */
const props = defineProps<{
  src?: string | null;
  /** The page does not know its cover yet; the previous one stays meanwhile. */
  loading?: boolean;
}>();
const cover = ref<string | null>();
watchEffect(() => {
  if (!props.loading) {
    cover.value = props.src ?? null;
  }
});
</script>

<template>
  <div
    class="pointer-events-none absolute inset-x-0 top-0 -z-10 h-160 max-h-[150vw] overflow-hidden mask-[linear-gradient(#000,#000c_35%,#0005_68%,transparent)] [view-transition-name:stage]"
    aria-hidden="true"
    :data-stage="loading ? 'loading' : 'ready'"
  >
    <!-- Blurring a quarter-size image and scaling it up looks the same and costs far less. -->
    <img
      v-if="cover"
      :key="cover"
      :src="cover"
      alt=""
      class="size-1/4 origin-top-left scale-400 object-cover opacity-(--stage-opacity) blur-[18px] brightness-(--stage-brightness) saturate-135 transition-opacity duration-500 starting:opacity-0"
      referrerpolicy="no-referrer"
    />
    <div
      v-else-if="cover === null"
      class="size-full bg-[radial-gradient(60%_90%_at_72%_0,color-mix(in_srgb,var(--brand)_42%,transparent),transparent)]"
    />
  </div>
</template>
