<script setup lang="ts">
/** Decorative die. It turns to its next face whenever `rolling` starts and hops until it ends. */
const props = defineProps<{ rolling: boolean; rollMs: number }>();

/** Where each face sits on the cube, in degrees; listed in the order the die shows them. */
const faces = [
  { pips: 1, x: 0, y: 0 },
  { pips: 4, x: 0, y: -90 },
  { pips: 2, x: 90, y: 0 },
  { pips: 6, x: 0, y: 180 },
  { pips: 3, x: 0, y: 90 },
  { pips: 5, x: -90, y: 0 },
];

const rolls = ref(0);
watch(
  () => props.rolling,
  (rolling) => {
    if (rolling) {
      rolls.value++;
    }
  },
);
// Turning the cube against a face's position brings that face to the front. The extra full turn
// per roll keeps the die moving forward.
const cubeRotation = computed(() => {
  const face = faces[rolls.value % faces.length]!;
  const turns = rolls.value * 360;
  return { "--cube-x": `${turns - face.x}deg`, "--cube-y": `${turns - face.y}deg` };
});
</script>

<template>
  <span class="die" :class="{ rolling }" :style="{ '--roll-ms': `${rollMs}ms` }" aria-hidden="true">
    <span class="die-cube" :style="cubeRotation">
      <span
        v-for="face in faces"
        :key="face.pips"
        class="die-face"
        :style="{ '--face-x': `${face.x}deg`, '--face-y': `${face.y}deg` }"
      >
        <span v-for="pip in face.pips" :key="pip" class="die-pip" />
      </span>
    </span>
  </span>
</template>
