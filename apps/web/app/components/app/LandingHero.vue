<script setup lang="ts">
/** The public start page: what Unplayd is for, with a die to try. */
const rollMs = 700;
const rolling = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
function roll() {
  clearTimeout(timer);
  rolling.value = true;
  timer = setTimeout(() => {
    rolling.value = false;
  }, rollMs);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div>
    <PageBackground />
    <div
      class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-12 py-[clamp(2rem,9vh,7rem)] max-tablet:grid-cols-1 max-tablet:gap-10"
    >
      <div class="grid justify-items-start gap-6">
        <h1 id="discover-title" class="text-display leading-[0.88] tracking-[-0.065em]">
          Du hast da noch was offen.
        </h1>
        <p class="max-w-120 text-note/snug text-stage-foreground">
          Unplayd merkt sich, was in deinem Regal wartet, würfelt das nächste Spiel aus und hält
          fest, was du gespielt hast.
        </p>
        <div class="flex flex-wrap gap-3">
          <NuxtLink class="button" to="/sign-up">Konto erstellen</NuxtLink>
          <NuxtLink class="button button-secondary" to="/sign-in">Anmelden</NuxtLink>
        </div>
      </div>
      <button
        type="button"
        class="justify-self-center bg-transparent p-10 [--die-size:clamp(7rem,17vw,12rem)] max-tablet:p-6"
        aria-label="Würfel ausprobieren"
        @click="roll()"
      >
        <GameDie :rolling="rolling" :roll-ms="rollMs" inviting />
      </button>
    </div>
  </div>
</template>
