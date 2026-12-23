<script setup lang="ts">
import type { ComponentPublicInstance } from "vue";
import {
  libraryFilters,
  ownershipLabels,
  platformLabel,
  type LibraryPlatforms,
  type NextGameView,
} from "#shared/library";
import type { NextGameTransport } from "~/composables/useNextGame";
definePageMeta({ middleware: "auth" });
useHead({ title: "Nächstes Spiel · Unplayd" });
const route = useRoute();
const router = useRouter();
const platformId = computed(() => libraryFilters(route.query).platformId);
const { track } = useAnalytics();
const saveStatus = useSaveStatus();
/** How long the die rolls, and so the shortest time a draw takes. */
const rollMs = 700;
/** Resolves when the die has landed; immediately when the user prefers reduced motion. */
function dieLanded() {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return still ? undefined : new Promise((resolve) => setTimeout(resolve, rollMs));
}
async function fetchNextGame(...[query, signal]: Parameters<NextGameTransport["draw"]>) {
  const drawn = await $fetch<NextGameView>("/api/library/next-game", { query, signal });
  track("next_game_used", { found: !!drawn.entry });
  return drawn;
}
const {
  entry,
  drawing,
  failed,
  onlyCandidate,
  starting,
  started,
  completing,
  completed,
  startError,
  draw,
  start,
  complete,
} = useNextGame(platformId, {
  draw: async (query, signal) => {
    // A failed request rejects right away instead of waiting for the die.
    const [drawn] = await Promise.all([fetchNextGame(query, signal), dieLanded()]);
    return drawn;
  },
  start: (id) => saveStatus(id, "playing"),
  complete: (id) => saveStatus(id, "completed"),
});
const {
  data: platforms,
  error: platformsError,
  refresh: refreshPlatforms,
} = useLazyFetch<LibraryPlatforms>("/api/library/platforms");
const emptyState = computed(() =>
  platformId.value
    ? {
        title: "Kein Backlog-Spiel für diese Plattform",
        hint: "Wähle eine andere Plattform oder würfle mit allen Plattformen.",
      }
    : {
        title: "Dein Backlog ist leer",
        hint: "Füge Spiele mit dem Status „Backlog“ hinzu, damit hier etwas auf dich wartet.",
      },
);
const rollingText = "Der Würfel rollt …";
const onlyCandidateText = "Das ist das einzige passende Spiel in deinem Backlog.";
const startedText = "Viel Spaß! Das Spiel steht jetzt auf „Spiele ich gerade“.";
const completedText = "Geschafft! Das Spiel ist jetzt abgeschlossen.";
const announcement = computed(() => {
  if (drawing.value) {
    return rollingText;
  }
  // The error itself is announced by its alert; repeating the previous draw would contradict it.
  if (failed.value || entry.value === undefined) {
    return "";
  }
  if (!entry.value) {
    return `${emptyState.value.title}.`;
  }
  const title = `„${entry.value.game.title}“`;
  if (completed.value) {
    return `${title}: ${completedText}`;
  }
  if (started.value) {
    return `${title}: ${startedText}`;
  }
  return onlyCandidate.value ? `${title}: ${onlyCandidateText}` : `${title} gewürfelt.`;
});
function selectPlatform(value: string) {
  return router.replace({ path: "/next-game", query: { platformId: value || undefined } });
}
// These actions remove the clicked button, so focus moves on instead of falling back to <body>.
const drawButton = useTemplateRef<HTMLButtonElement>("drawButton");
const startButton = useTemplateRef<HTMLButtonElement>("startButton");
const dashboardLink = useTemplateRef<ComponentPublicInstance>("dashboardLink");
function showAllPlatforms() {
  drawButton.value?.focus();
  return selectPlatform("");
}
async function completeGame() {
  await complete();
  await nextTick();
  if (!document.activeElement || document.activeElement === document.body) {
    (dashboardLink.value?.$el as HTMLElement | undefined)?.focus();
  }
}
async function startGame() {
  await start();
  await nextTick();
  if (!document.activeElement || document.activeElement === document.body) {
    (started.value
      ? (dashboardLink.value?.$el as HTMLElement | undefined)
      : startButton.value
    )?.focus();
  }
}
</script>

<template>
  <section class="next-game-view">
    <div class="next-game-header">
      <div class="page-intro">
        <h1>Was spielst du als Nächstes?</h1>
        <p>Lass den Würfel entscheiden. Dein Status ändert sich erst, wenn du startest.</p>
      </div>
      <div class="next-game-platform">
        <label for="next-game-platform">Plattform</label
        ><select
          id="next-game-platform"
          :value="platformId ?? ''"
          :disabled="starting || completing"
          @change="selectPlatform(($event.target as HTMLSelectElement).value)"
        >
          <option value="">Alle Plattformen</option>
          <option
            v-if="platformId && !platforms?.items.some((p) => p.id === platformId)"
            :value="platformId"
          >
            Ausgewählte Plattform
          </option>
          <option v-for="platform in platforms?.items" :key="platform.id" :value="platform.id">
            {{ platform.name }}
          </option>
        </select>
      </div>
    </div>
    <div v-if="platformsError" role="alert" class="notice">
      Plattformauswahl konnte nicht geladen werden.
      <button type="button" class="text-button" @click="refreshPlatforms()">Erneut laden</button>
    </div>

    <output class="visually-hidden" aria-live="polite">{{ announcement }}</output>
    <div class="next-game-stage" :class="{ 'has-game': entry }">
      <button
        ref="drawButton"
        type="button"
        class="dice-button"
        :disabled="starting || completing"
        @click="draw()"
      >
        <GameDie :rolling="drawing" :roll-ms="rollMs" />
        <!-- Once there is a result, its own action leads and rolling again steps back. -->
        <span class="dice-label" :class="{ quiet: entry !== undefined }">
          {{ entry ? "Nochmal würfeln" : "Würfeln" }}
        </span>
      </button>

      <div class="next-game-result">
        <p v-if="failed" role="alert" class="next-game-hint">
          Es konnte gerade kein Spiel gewürfelt werden. Versuch es einfach noch einmal.
        </p>
        <p v-else-if="entry === undefined" class="next-game-hint">
          {{ drawing ? rollingText : "Würfle, so oft du willst." }}
        </p>

        <div v-if="entry === null" class="next-game-empty">
          <h2>{{ emptyState.title }}</h2>
          <p>{{ emptyState.hint }}</p>
          <button v-if="platformId" type="button" @click="showAllPlatforms()">
            Alle Plattformen
          </button>
          <NuxtLink v-else to="/" class="button">Spiele entdecken</NuxtLink>
        </div>

        <article
          v-else-if="entry"
          :key="entry.gameId"
          class="next-game-card"
          :aria-busy="drawing || starting || completing"
          aria-labelledby="next-game-title"
        >
          <span v-if="started" class="next-game-confetti" aria-hidden="true">
            <span v-for="piece in 14" :key="piece" :style="{ '--piece': piece }" />
          </span>
          <GameCover :src="entry.game.coverUrl" :title="entry.game.title" />
          <div class="next-game-info">
            <p class="next-game-eyebrow">
              {{ completed ? "Abgeschlossen" : started ? "Jetzt aktiv" : "Der Würfel sagt" }}
            </p>
            <h2 id="next-game-title">{{ entry.game.title }}</h2>
            <p class="muted">{{ ownershipLabels[entry.ownership] }} · {{ platformLabel(entry) }}</p>
            <p v-if="!entry.game.isActive" class="catalog-note">Im Katalog nicht mehr verfügbar.</p>
            <p v-if="onlyCandidate" class="notice">{{ onlyCandidateText }}</p>
            <p v-if="completed" class="next-game-success">{{ completedText }}</p>
            <p v-else-if="started" class="next-game-success">{{ startedText }}</p>
            <p v-if="startError" role="alert" class="error-message">{{ startError }}</p>
            <div class="next-game-actions">
              <button
                v-if="!started && !completed"
                ref="startButton"
                type="button"
                :disabled="starting || drawing"
                @click="startGame()"
              >
                {{ starting ? "Wird gestartet …" : "Jetzt spielen" }}
              </button>
              <template v-else>
                <NuxtLink ref="dashboardLink" to="/dashboard" class="button"
                  >Zum Dashboard</NuxtLink
                >
                <CompleteButton
                  v-if="started"
                  :title="entry.game.title"
                  label="Abschließen"
                  class="secondary"
                  :disabled="completing || drawing"
                  @complete="completeGame()"
                />
              </template>
              <NuxtLink
                :to="{
                  path: `/games/${entry.gameId}`,
                  query: { returnTo: route.fullPath },
                }"
                class="button secondary"
                >Spieldetails</NuxtLink
              >
            </div>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>
