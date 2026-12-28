<script setup lang="ts">
/**
 * Decorative die. It turns to its next face whenever `rolling` starts and hops until it ends;
 * `inviting` lets it wiggle once while it waits for the first roll.
 */
const props = defineProps<{ rolling: boolean; rollMs: number; inviting?: boolean }>();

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
  <span
    class="die"
    :class="{ rolling, inviting }"
    :style="{ '--roll-ms': `${rollMs}ms` }"
    aria-hidden="true"
  >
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

<!-- Plain CSS: the 3D cube needs selectors and custom properties that utilities would only obscure. -->
<style scoped>
/* The parent sets --die-size. */
.die {
  position: relative;
  display: block;
  width: var(--die-size);
  height: var(--die-size);
  perspective: 40rem;
}
/* The shadow stays on the ground while the cube hops. */
.die::before {
  content: "";
  position: absolute;
  inset: auto 0 -22%;
  height: 22%;
  border-radius: 50%;
  background: var(--die-shadow);
  filter: blur(0.5rem);
  opacity: 0.45;
}
.die-cube,
.die-face {
  position: absolute;
  inset: 0;
}
/* The outer tilt keeps three faces visible whichever number is in front. */
.die-cube {
  transform-style: preserve-3d;
  transform: rotateX(-22deg) rotateY(-28deg) rotateX(var(--cube-x)) rotateY(var(--cube-y));
}
.die-face {
  display: grid;
  grid-template: repeat(3, 1fr) / repeat(3, 1fr);
  place-items: center;
  padding: 14%;
  border: 1px solid var(--die-edge);
  border-radius: 10%;
  background: linear-gradient(135deg, var(--die-shine), var(--brand-fill));
  backface-visibility: hidden;
  transform: rotateX(var(--face-x)) rotateY(var(--face-y)) translateZ(calc(var(--die-size) / 2));
}
.die-pip {
  width: 62%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--brand-fill-foreground);
}
/* Pips fill the corners first: top left, bottom right, top right, bottom left, then the sides. */
.die-pip:nth-child(1) {
  grid-area: 1 / 1;
}
.die-pip:nth-child(2) {
  grid-area: 3 / 3;
}
.die-pip:nth-child(3) {
  grid-area: 1 / 3;
}
.die-pip:nth-child(4) {
  grid-area: 3 / 1;
}
.die-pip:nth-child(5) {
  grid-area: 2 / 1;
}
.die-pip:nth-child(6) {
  grid-area: 2 / 3;
}
/* Odd numbers have their last pip in the center. */
.die-pip:last-child:nth-child(odd) {
  grid-area: 2 / 2;
}
@media (prefers-reduced-motion: no-preference) {
  /* The curve overshoots slightly, so the die wobbles into place. */
  .die-cube {
    transition: transform var(--roll-ms) cubic-bezier(0.3, 0.6, 0.35, 1.06);
  }
  /* One short wiggle invites the first roll. */
  .die.inviting:not(.rolling) .die-cube {
    animation: die-invite 0.6s 1.2s ease-in-out;
  }
  .die.rolling .die-cube {
    animation: die-hop var(--roll-ms) ease-in-out infinite;
  }
  .die.rolling::before {
    animation: die-shadow var(--roll-ms) ease-in-out infinite;
  }
}
/* `translate` and `scale` leave the cube's `transform` to the roll. */
@keyframes die-hop {
  40% {
    translate: 0 -35%;
    scale: 1.06;
  }
}
@keyframes die-shadow {
  40% {
    opacity: 0.2;
    scale: 0.65;
  }
}
@keyframes die-invite {
  25% {
    rotate: -8deg;
  }
  50% {
    rotate: 7deg;
  }
  75% {
    rotate: -4deg;
  }
}
</style>
