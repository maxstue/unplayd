<script setup lang="ts">
import {
  platformLabel,
  type LibraryEntryView,
  type LibraryPageView,
  type PlayStatus,
} from "#shared/library";
defineProps<{
  title: string;
  subtitle?: string;
  page: LibraryPageView | null | undefined;
  pending: boolean;
  failed: boolean;
  status: PlayStatus;
  compact?: boolean;
  /** Disables quick actions, e.g. while another change is saved. */
  busy?: boolean;
  /** The game whose change is being saved. */
  saving?: string | null;
}>();
const emit = defineEmits<{ retry: []; complete: [entry: LibraryEntryView] }>();
const heading = useTemplateRef<HTMLHeadingElement>("heading");
async function complete(entry: LibraryEntryView) {
  emit("complete", entry);
  // The optimistic change removes the quick action, so focus returns to the section.
  await nextTick();
  if (!document.activeElement || document.activeElement === document.body) {
    heading.value?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <section class="dashboard-panel" :aria-labelledby="`section-${status}`">
    <div class="section-heading">
      <div>
        <h2 :id="`section-${status}`" ref="heading" tabindex="-1">{{ title }}</h2>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>
      <NuxtLink :to="{ path: '/library', query: { status } }"
        >{{ compact ? "Alle aktiven Spiele" : "Backlog öffnen" }}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          aria-hidden="true"
        >
          <path d="M4 12h15m-6-6 6 6-6 6" /></svg
      ></NuxtLink>
    </div>
    <output v-if="pending" class="panel-state">Spiele werden geladen …</output>
    <div v-else-if="failed" class="panel-state" role="alert">
      <p>Diese Spiele konnten nicht geladen werden.</p>
      <button type="button" class="secondary" @click="emit('retry')">Erneut versuchen</button>
    </div>
    <template v-else-if="page">
      <p v-if="page.catalogUnavailable" class="catalog-note">
        Katalog nicht erreichbar. Gespeicherte Spieldaten werden angezeigt.
      </p>
      <div v-if="!page.items.length" class="panel-state">
        <h3>{{ compact ? "Bereit für die nächste Runde?" : "Platz für neue Entdeckungen" }}</h3>
        <p>
          {{
            compact
              ? "Wähle ein Spiel aus deinem Backlog und setze seinen Status auf „Spiele ich gerade“."
              : "Füge ein Spiel hinzu, das du als Nächstes spielen möchtest."
          }}
        </p>
        <NuxtLink
          :to="compact ? { path: '/library', query: { status: 'backlog' } } : '/'"
          class="button secondary"
          >{{ compact ? "Zum Backlog" : "Spiele entdecken" }}</NuxtLink
        >
      </div>
      <ul v-else :class="compact ? 'playing-list' : 'backlog-grid'" :aria-busy="busy">
        <li
          v-for="entry in page.items"
          :key="entry.gameId"
          class="quick-host"
          :aria-busy="saving === entry.gameId"
        >
          <NuxtLink
            :to="{ path: `/games/${entry.gameId}`, query: { returnTo: '/dashboard' } }"
            :class="compact ? 'playing-row' : 'game-link'"
            ><GameCover :src="entry.display.coverUrl" :title="entry.display.title" />
            <div class="playing-info">
              <h3>{{ entry.display.title }}</h3>
              <p>{{ platformLabel(entry) }}</p>
            </div>
            <template v-if="compact"
              ><span class="play-status"><span aria-hidden="true" /> Gerade aktiv</span
              ><span class="playing-open"
                >Spieldetails
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  aria-hidden="true"
                >
                  <path d="M4 12h15m-6-6 6 6-6 6" /></svg></span></template
          ></NuxtLink>
          <CompleteButton
            v-if="entry.status !== 'completed'"
            :title="entry.display.title"
            :disabled="busy"
            @complete="complete(entry)"
          />
        </li>
      </ul>
    </template>
  </section>
</template>
