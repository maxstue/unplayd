<script setup lang="ts">
const enabled = Boolean(useRuntimeConfig().public.posthogKey);
const { consent, save } = useConsent();
const defaults = { diagnostics: false, statistics: false };
const choice = computed(() => consent.value ?? defaults);
</script>

<template>
  <section v-if="enabled" aria-labelledby="privacy-settings" class="py-6 text-sm">
    <h2 id="privacy-settings" class="text-base">Datenschutzeinstellungen</h2>
    <p class="mt-1 mb-4 text-compact/relaxed text-muted-foreground">
      Entscheide, was dieser Browser an PostHog in der EU sendet. Änderungen gelten sofort und nur
      in diesem Browser.
    </p>
    <ConsentOptions
      :diagnostics="choice.diagnostics"
      :statistics="choice.statistics"
      @update:diagnostics="save({ ...choice, diagnostics: $event })"
      @update:statistics="save({ ...choice, statistics: $event })"
    />
    <button v-if="!consent" type="button" class="button-secondary mt-4" @click="save(defaults)">
      Nur notwendige
    </button>
  </section>
</template>
