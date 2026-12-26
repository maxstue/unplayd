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
        hint: "Wähle eine andere Plattform oder würfle mit allen Plattformen. Spiele auf der Wunschliste zählen nicht mit.",
      }
    : {
        title: "Kein Spiel zum Würfeln",
        hint: "Der Würfel zieht Backlog-Spiele, die du besitzt oder im Abo hast. Spiele auf der Wunschliste zählen nicht mit.",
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
  <section data-dense>
    <div
      class="mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-6 max-phablet:mb-5 max-phablet:gap-5"
    >
      <div>
        <h1>Was spielst du als Nächstes?</h1>
        <p class="mt-[0.6rem] leading-relaxed text-muted-foreground">
          Lass den Würfel entscheiden. Dein Status ändert sich erst, wenn du startest.
        </p>
      </div>
      <div class="basis-72 max-phablet:basis-full">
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
      <button type="button" class="button-link" @click="refreshPlatforms()">Erneut laden</button>
    </div>

    <output class="sr-only" aria-live="polite">{{ announcement }}</output>
    <!-- Without a game the die has the stage to itself; a drawn game moves in next to it, and below
         it where space is tight. The clip contains the confetti sideways only, so the die may still
         hop over the upper edge. -->
    <div
      class="grid content-center overflow-x-clip rounded-3xl border bg-card px-6 py-8 max-phablet:p-4"
      :class="[
        entry
          ? 'min-h-108 grid-cols-[auto_minmax(0,1fr)] items-center gap-8 bg-[radial-gradient(circle_at_8rem_50%,var(--glow),transparent_22rem)] text-start [--die-size:6.5rem] max-stage:min-h-0 max-stage:grid-cols-1 max-stage:content-start max-stage:gap-5 max-stage:bg-[radial-gradient(circle_at_4rem_3rem,var(--glow),transparent_14rem)] max-stage:[--die-size:3rem]'
          : 'min-h-108 justify-items-center gap-6 bg-[radial-gradient(circle_at_50%_35%,var(--glow),transparent_60%)] text-center [--die-size:8rem] max-phablet:min-h-68 max-phablet:gap-3',
        // Leaves room for the way out of an empty backlog.
        entry === null && 'max-phablet:[--die-size:4rem]',
        entry === undefined && 'max-phablet:[--die-size:6.5rem]',
      ]"
    >
      <button
        ref="drawButton"
        type="button"
        class="group/dice grid w-60 touch-manipulation justify-items-center gap-12 rounded-3xl bg-transparent px-4 pt-8 pb-4 text-foreground select-none"
        :class="
          entry
            ? 'max-stage:w-full max-stage:grid-cols-[auto_minmax(0,1fr)] max-stage:items-center max-stage:gap-8 max-stage:pt-2 max-stage:pr-0 max-stage:pl-3'
            : 'max-phablet:gap-9 max-phablet:p-4'
        "
        :disabled="starting || completing"
        @click="draw()"
      >
        <GameDie
          class="motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-[:active:enabled]/dice:scale-92 can-hover:motion-safe:group-[:hover:enabled:not(:active)]/dice:-translate-y-1 can-hover:motion-safe:group-[:hover:enabled:not(:active)]/dice:-rotate-6"
          :rolling="drawing"
          :roll-ms="rollMs"
          :inviting="!entry"
        />
        <!-- Once there is a result, its own action leads and rolling again steps back. -->
        <span
          class="min-w-44 rounded-[2rem] border px-5 py-[0.8rem] text-md"
          :class="
            entry === undefined
              ? 'border-transparent bg-primary text-primary-foreground'
              : 'bg-background text-foreground can-hover:group-[:hover:enabled]/dice:border-primary'
          "
        >
          {{ entry ? "Nochmal würfeln" : "Würfeln" }}
        </span>
      </button>

      <div>
        <p
          v-if="failed"
          role="alert"
          class="max-w-104 leading-relaxed text-destructive"
          :class="{ 'mb-4': entry }"
        >
          Es konnte gerade kein Spiel gewürfelt werden. Versuch es einfach noch einmal.
        </p>
        <p v-else-if="entry === undefined" class="max-w-104 leading-relaxed text-muted-foreground">
          {{ drawing ? rollingText : "Würfle, so oft du willst." }}
        </p>

        <div v-if="entry === null">
          <h2>{{ emptyState.title }}</h2>
          <p class="mt-2 mb-5 leading-relaxed text-muted-foreground">{{ emptyState.hint }}</p>
          <button v-if="platformId" type="button" @click="showAllPlatforms()">
            Alle Plattformen
          </button>
          <NuxtLink v-else to="/" class="button inline-block">Spiele entdecken</NuxtLink>
        </div>

        <article
          v-else-if="entry"
          :key="entry.gameId"
          class="relative grid max-w-184 grid-cols-[minmax(9rem,13rem)_minmax(0,1fr)] items-center gap-7 aria-busy:opacity-45 motion-safe:animate-reveal-game motion-safe:transition-opacity motion-safe:duration-200 max-phablet:grid-cols-[6.5rem_minmax(0,1fr)] max-phablet:items-start max-phablet:gap-4"
          :aria-busy="drawing || starting || completing"
          aria-labelledby="next-game-title"
        >
          <span
            v-if="started"
            class="pointer-events-none absolute top-[45%] left-1/2 hidden motion-safe:block"
            aria-hidden="true"
          >
            <span
              v-for="piece in 14"
              :key="piece"
              class="absolute size-2 rotate-[calc(var(--piece)*1turn/14)] animate-confetti rounded-[0.1rem] bg-primary opacity-0 even:[--reach:8rem] even:[animation-duration:0.7s] nth-[3n]:rounded-full nth-[3n]:bg-confetti-gold nth-[3n+1]:bg-confetti-pink"
              :style="{ '--piece': piece }"
            />
          </span>
          <GameCover :src="entry.game.coverUrl" :title="entry.game.title" />
          <div class="*:not-first:mt-3">
            <p class="text-xs font-strong tracking-[0.08em] text-primary uppercase">
              {{ completed ? "Abgeschlossen" : started ? "Jetzt aktiv" : "Der Würfel sagt" }}
            </p>
            <h2 id="next-game-title" class="text-[clamp(1.4rem,2.5vw,1.75rem)] tracking-[-0.03em]">
              {{ entry.game.title }}
            </h2>
            <p class="text-muted-foreground">
              {{ ownershipLabels[entry.ownership] }} · {{ platformLabel(entry) }}
            </p>
            <p v-if="!entry.game.isActive" class="pb-3 text-xs/normal text-muted-foreground">
              Im Katalog nicht mehr verfügbar.
            </p>
            <p v-if="onlyCandidate" class="notice">{{ onlyCandidateText }}</p>
            <p v-if="completed" class="font-semibold text-primary">{{ completedText }}</p>
            <p v-else-if="started" class="font-semibold text-primary">{{ startedText }}</p>
            <p v-if="startError" role="alert" class="text-destructive">{{ startError }}</p>
            <div class="flex flex-wrap gap-3 pt-2 max-phablet:*:flex-1">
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
                  class="button-secondary"
                  :disabled="completing || drawing"
                  @complete="completeGame()"
                />
              </template>
              <NuxtLink
                :to="{
                  path: `/games/${entry.gameId}`,
                  query: { returnTo: route.fullPath },
                }"
                class="button button-secondary"
                >Spieldetails</NuxtLink
              >
            </div>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>
