<script setup lang="ts">
import type { ComponentPublicInstance } from "vue";
import {
  libraryFilters,
  ownershipLabels,
  platformLabel,
  type LibraryEntryView,
  type LibraryPageView,
  type LibraryPlatforms,
  type NextGameView,
} from "#shared/library";
import type { GameDetailView } from "#shared/catalog";
import { inWords } from "#shared/dates";
import { waiting } from "#shared/timeline";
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
  const drawn = await $fetch<NextGameView>("/api/library/next-game", { query, signal, retry: 0 });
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
} = useLazyFetch<LibraryPlatforms>("/api/library/platforms", browserLoad);
// The page's first shelf of the backlog, longest waiting first. Decorative, so it may be missing.
const { data: backlog, refresh: refreshBacklog } = useLazyFetch<LibraryPageView>("/api/library", {
  ...browserLoad,
  query: computed(() => ({
    status: "backlog",
    sort: "oldest",
    playable: "true",
    limit: 24,
    platformId: platformId.value,
  })),
});
const backlogShelf = useTemplateRef<HTMLElement>("backlogShelf");
let shelfLeft = 0;
onBeforeRouteLeave(() => {
  shelfLeft = backlogShelf.value?.scrollLeft ?? 0;
});
useReturn(async () => {
  if (backlogShelf.value) {
    backlogShelf.value.scrollLeft = shelfLeft;
  }
  void refreshPlatforms();
  void refreshBacklog();
  const drawn = entry.value;
  if (!drawn) {
    return;
  }
  const detail = await $fetch<GameDetailView>(`/api/games/${drawn.gameId}`).catch(() => null);
  if (detail && entry.value === drawn) {
    const { game, libraryEntry } = detail;
    // Its page may have changed it; a game that is no longer up for playing makes room for the die.
    entry.value =
      libraryEntry && ["backlog", "playing", "completed"].includes(libraryEntry.status)
        ? { ...libraryEntry, game }
        : undefined;
  }
});
// The entrance of a drawn game plays once, not again on return.
const seen = ref<LibraryEntryView | null>();
onDeactivated(() => {
  seen.value = entry.value;
});
// What was finished while the drawn game waited.
const { events: since } = useTimeline(
  computed(() => (entry.value ? { from: entry.value.createdAt } : null)),
  useTimelineApi(),
);
const waitingText = computed(() => {
  if (!entry.value) {
    return "";
  }
  const finished = new Set(
    since.value?.filter(({ kind }) => kind === "completed").map(({ game }) => game.id),
  );
  finished.delete(entry.value.gameId);
  const others = finished.size === 1 ? "ein anderes" : `${inWords(finished.size)} andere`;
  return [
    waiting(new Date(entry.value.createdAt), new Date()),
    finished.size && `Seitdem hast du ${others} geschafft.`,
  ]
    .filter(Boolean)
    .join(" ");
});
const emptyState = computed(() =>
  platformId.value
    ? {
        title: "Kein Spiel zum Würfeln auf dieser Plattform",
        hint: "Wähle eine andere Plattform oder würfle mit allen Plattformen.",
      }
    : {
        title: "Kein Spiel zum Würfeln",
        hint: "Der Würfel nimmt Spiele aus deinem Backlog, die du besitzt oder im Abo hast. Die Wunschliste zählt nicht.",
      },
);
const rollingText = "Der Würfel rollt …";
const onlyCandidateText = "Das ist das einzige passende Spiel in deinem Backlog.";
const startedText = "Viel Spaß! Das Spiel steht jetzt auf „Läuft“.";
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
useCommands(() =>
  starting.value || completing.value
    ? []
    : [
        {
          id: "draw",
          label: entry.value ? "Nochmal würfeln" : "Würfeln",
          group: "Auf dieser Seite",
          hotkey: "W",
          run: draw,
        },
      ],
);
const addedMonth = (createdAt: string) =>
  new Date(createdAt).toLocaleDateString("de", { month: "short", year: "numeric" });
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
  void refreshBacklog();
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
  <section>
    <PageBackground :src="entry?.game.coverUrl" />
    <div class="mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <h1>Was spielst du als Nächstes?</h1>
      <div class="basis-60 max-phone:basis-full">
        <label class="sr-only" for="next-game-platform">Plattform</label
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
      class="grid content-center overflow-x-clip py-8 max-phablet:py-4"
      :class="[
        entry
          ? 'min-h-108 grid-cols-[auto_minmax(0,1fr)] items-center gap-10 text-start [--die-size:6.5rem] max-stage:min-h-0 max-stage:grid-cols-1 max-stage:content-start max-stage:gap-5 max-stage:[--die-size:3rem]'
          : 'min-h-108 justify-items-center gap-6 text-center [--die-size:8rem] max-phablet:min-h-68 max-phablet:gap-3',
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
          class="min-w-44 rounded-lg border px-5 py-3 text-md"
          :class="
            entry === undefined
              ? 'border-transparent bg-primary text-primary-foreground'
              : 'border-border-strong text-foreground can-hover:group-[:hover:enabled]/dice:border-foreground'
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
          {{
            drawing
              ? rollingText
              : "Der Würfel sucht ein Spiel aus deinem Backlog aus, ohne die Wunschliste. Nichts ändert sich, bis du startest."
          }}
        </p>

        <div v-if="entry === null">
          <h2>{{ emptyState.title }}</h2>
          <p class="mt-2 mb-5 leading-relaxed text-muted-foreground">{{ emptyState.hint }}</p>
          <button v-if="platformId" type="button" @click="showAllPlatforms()">
            Alle Plattformen
          </button>
          <NuxtLink v-else to="/dashboard" class="button inline-block">Spiele entdecken</NuxtLink>
        </div>

        <article
          v-else-if="entry"
          :key="entry.gameId"
          class="relative grid grid-cols-[minmax(9rem,15rem)_minmax(0,1fr)] items-center gap-[clamp(1.125rem,3vw,2.5rem)] aria-busy:opacity-45 motion-safe:transition-opacity motion-safe:duration-200 max-phablet:grid-cols-[6.5rem_minmax(0,1fr)] max-phablet:items-start max-phablet:gap-4"
          data-game
          :class="{ 'motion-safe:animate-reveal-game': entry.gameId !== seen?.gameId }"
          :aria-busy="drawing || starting || completing"
          aria-labelledby="next-game-title"
        >
          <span
            v-if="started && !(entry.gameId === seen?.gameId && seen.status === 'playing')"
            class="pointer-events-none absolute top-[45%] left-1/2 hidden motion-safe:block"
            aria-hidden="true"
          >
            <span
              v-for="piece in 14"
              :key="piece"
              class="absolute size-2 rotate-[calc(var(--piece)*1turn/14)] animate-confetti rounded-[0.1rem] bg-brand opacity-0 even:[--reach:8rem] even:[animation-duration:0.7s] nth-[3n]:rounded-full nth-[3n]:bg-confetti-gold nth-[3n+1]:bg-confetti-pink"
              :style="{ '--piece': piece }"
            />
          </span>
          <GameCover
            :src="entry.game.coverUrl"
            :title="entry.game.title"
            variant="hero"
            :travels="entry.gameId"
          />
          <div class="*:not-first:mt-3">
            <p class="text-sm text-stage-foreground">
              {{ completed ? "Abgeschlossen" : started ? "Jetzt aktiv" : "Der Würfel sagt" }}
            </p>
            <h2
              id="next-game-title"
              class="text-[clamp(1.75rem,5vw,3.75rem)] leading-none tracking-tighter wrap-anywhere"
            >
              {{ entry.game.title }}
            </h2>
            <p class="text-note/snug font-medium">{{ waitingText }}</p>
            <p class="text-stage-foreground">
              {{ ownershipLabels[entry.ownership] }} · {{ platformLabel(entry) }}
            </p>
            <p v-if="!entry.game.isActive" class="pb-3 text-xs/normal text-muted-foreground">
              Im Katalog nicht mehr verfügbar.
            </p>
            <p v-if="onlyCandidate" class="notice">{{ onlyCandidateText }}</p>
            <p v-if="completed" class="font-semibold">{{ completedText }}</p>
            <p v-else-if="started" class="font-semibold">{{ startedText }}</p>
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
                  >Zur Übersicht</NuxtLink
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
    <section v-if="backlog?.items.length" class="mt-10" aria-labelledby="backlog-title">
      <div class="flex items-center justify-between gap-4">
        <h2 id="backlog-title">So lange warten sie</h2>
        <NuxtLink
          :to="{ path: '/library', query: { status: 'backlog', platformId } }"
          class="button button-ghost more-link"
          >Backlog<AppIcon name="forward"
        /></NuxtLink>
      </div>
      <p class="mb-4 text-stage-foreground">
        Links wartet am längsten. Die Chance ist für alle gleich.
      </p>
      <ul ref="backlogShelf" class="relative -mx-4 -mt-1.5 flex overflow-x-auto px-4 pt-1.5 pb-2">
        <li v-for="item in backlog.items" :key="item.gameId" class="w-26 flex-none max-phone:w-22">
          <NuxtLink
            :to="{ path: `/games/${item.gameId}`, query: { returnTo: route.fullPath } }"
            class="group/cover block text-center text-compact text-stage-foreground no-underline"
          >
            <span class="shelf block"
              ><GameCover
                :src="item.game.coverUrl"
                :title="item.game.title"
                variant="shelf"
                :travels="item.gameId"
                class="transition-transform duration-250 can-hover:group-hover/cover:-translate-y-1"
            /></span>
            <span class="sr-only">{{ item.game.title }}, hinzugefügt </span>
            <time class="mt-1.5 block" :datetime="item.createdAt">{{
              addedMonth(item.createdAt)
            }}</time>
          </NuxtLink>
        </li>
      </ul>
    </section>
  </section>
</template>
