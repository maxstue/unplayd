<script setup lang="ts">
/**
 * Background of every page, exactly one each: the cover of the page's game, blurred and faded out
 * downwards. Lists use their first game. Pages without a cover get a soft glow in the brand color.
 * A game page shows a sharp picture of the game instead, once that has loaded.
 */
const props = defineProps<{
  src?: string | null;
  /** Wide picture of the game. The page leaves `--backdrop-gap` free, where it shows brightest. */
  backdrop?: string | null;
  /** The page does not know its cover yet; the previous one stays meanwhile. */
  loading?: boolean;
}>();
const cover = ref<string | null>();
watchEffect(() => {
  if (!props.loading) {
    cover.value = props.src ?? null;
  }
});
// Fades in once; a page the user comes back to still has its background.
const kept = ref(false);
onDeactivated(() => {
  kept.value = true;
});
const picture = useTemplateRef<HTMLImageElement>("picture");
const pictureLoaded = ref(false);
function checkPicture() {
  pictureLoaded.value = !!picture.value?.complete && picture.value.naturalWidth > 0;
}
// A picture in the server's HTML may have loaded before this component could listen.
onMounted(checkPicture);
</script>

<template>
  <div
    class="pointer-events-none absolute inset-x-0 top-0 -z-10 [view-transition-name:stage]"
    aria-hidden="true"
    data-stage
  >
    <div
      class="relative h-160 max-h-[150vw] overflow-hidden mask-[linear-gradient(#000,#000c_35%,#0005_68%,transparent)] transition-opacity duration-500"
      :class="{ 'opacity-0': pictureLoaded }"
    >
      <!-- Blurring a quarter-size image and scaling it up looks the same and costs far less. -->
      <Transition
        leave-active-class="absolute inset-0 transition-opacity duration-500"
        leave-to-class="opacity-0"
      >
        <img
          v-if="cover"
          :key="cover"
          :src="cover"
          alt=""
          class="size-1/4 origin-top-left scale-400 object-cover opacity-(--stage-opacity) blur-[18px] brightness-(--stage-brightness) saturate-135"
          :class="{ 'transition-opacity duration-500 starting:opacity-0': !kept }"
          referrerpolicy="no-referrer"
        />
        <div
          v-else-if="cover === null"
          class="size-full bg-[radial-gradient(60%_90%_at_72%_0,color-mix(in_srgb,var(--brand)_42%,transparent),transparent)]"
        />
      </Transition>
    </div>
    <img
      v-if="backdrop"
      ref="picture"
      :src="backdrop"
      alt=""
      class="backdrop absolute inset-x-0 top-0 w-full object-cover object-[50%_25%] transition-opacity duration-500"
      :class="{ 'opacity-0': !pictureLoaded }"
      referrerpolicy="no-referrer"
      @load="checkPicture()"
    />
  </div>
</template>
