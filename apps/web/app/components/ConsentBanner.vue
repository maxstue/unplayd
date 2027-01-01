<script setup lang="ts">
const { consent, save } = useConsent();
const editing = ref(false);
const diagnostics = ref(false);
const statistics = ref(false);
const route = useRoute();

function edit() {
  diagnostics.value = consent.value?.diagnostics ?? false;
  statistics.value = consent.value?.statistics ?? false;
  editing.value = true;
}
function choose(errors: boolean, usage: boolean) {
  save({ diagnostics: errors, statistics: usage });
  editing.value = false;
}
</script>

<template>
  <button type="button" class="hover:text-foreground" @click="edit">
    Datenschutzeinstellungen
  </button>
  <Teleport to="body">
    <aside
      v-if="editing || (!consent && route.path !== '/datenschutz')"
      aria-labelledby="consent-title"
      class="fixed inset-x-4 bottom-4 z-50 mx-auto max-h-[85dvh] max-w-lg overflow-auto rounded-2xl border border-border bg-card p-5 text-sm text-foreground shadow-popover tablet:right-6 tablet:bottom-6 tablet:left-auto"
    >
      <h2 id="consent-title" class="text-lg font-semibold">Deine Privatsphäre</h2>
      <p class="mt-2 leading-relaxed text-muted-foreground">
        Anmeldung und sicherer Betrieb sind immer aktiv. Du entscheidest, welche zusätzlichen Daten
        dein Browser an PostHog in der EU sendet.
      </p>
      <div class="my-4 divide-y divide-border border-y border-border">
        <label class="flex cursor-pointer items-center justify-between gap-4 py-3">
          <span
            ><strong>Fehlerdiagnose</strong
            ><span class="block text-muted-foreground"
              >Browserfehler, betroffene Seite und technische Details</span
            ></span
          >
          <input v-model="diagnostics" type="checkbox" class="size-5 shrink-0 accent-brand" />
        </label>
        <label class="flex cursor-pointer items-center justify-between gap-4 py-3">
          <span
            ><strong>Nutzungsstatistik</strong
            ><span class="block text-muted-foreground"
              >Seitenaufrufe und genutzte Funktionen</span
            ></span
          >
          <input v-model="statistics" type="checkbox" class="size-5 shrink-0 accent-brand" />
        </label>
      </div>
      <p class="mb-4 text-xs text-muted-foreground">
        Jederzeit unten in den Datenschutzeinstellungen änderbar.
        <NuxtLink class="underline underline-offset-2" to="/datenschutz" @click="editing = false"
          >Datenschutzerklärung</NuxtLink
        >
      </p>
      <div
        class="grid grid-cols-2 gap-2 [&_button]:rounded-lg [&_button]:border [&_button]:border-border [&_button]:px-2 [&_button]:py-3 [&_button:hover]:bg-accent"
      >
        <button type="button" @click="choose(false, false)">Nur notwendige</button>
        <button type="button" @click="choose(true, true)">Alle erlauben</button>
        <button
          type="button"
          class="col-span-2 font-medium"
          @click="choose(diagnostics, statistics)"
        >
          Auswahl speichern
        </button>
      </div>
    </aside>
  </Teleport>
</template>
