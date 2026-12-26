<script setup lang="ts">
/**
 * Background of a page about one game: its cover, blurred and faded out downwards. Without a cover
 * a soft glow takes its place. Sits behind the header, so a page shows at most one.
 */
defineProps<{ src?: string | null }>();
</script>

<template>
  <div
    class="pointer-events-none absolute inset-x-0 top-0 -z-10 h-160 max-h-[150vw] overflow-hidden mask-[linear-gradient(#000,#000c_35%,#0005_68%,transparent)] [view-transition-name:stage]"
    aria-hidden="true"
  >
    <!-- Blurring a quarter-size image and scaling it up looks the same and costs far less. -->
    <img
      v-if="src"
      :src="src"
      alt=""
      class="size-1/4 origin-top-left scale-400 object-cover opacity-(--stage-opacity) blur-[18px] brightness-(--stage-brightness) saturate-135"
      referrerpolicy="no-referrer"
    />
    <div
      v-else
      class="size-full bg-[radial-gradient(60%_90%_at_72%_0,color-mix(in_srgb,var(--brand)_26%,transparent),transparent)]"
    />
  </div>
</template>
