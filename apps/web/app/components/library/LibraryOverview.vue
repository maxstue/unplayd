<script setup lang="ts">
import { clearLeavingItem, freezeLeavingItem } from "~/utils/item-motion";
import {
  withStatus,
  type GameStatus,
  type LibraryEntryView,
  type LibraryOverview,
  type LibraryPageView,
} from "#shared/library";
import { addDays, ago, dayKey, daysBetween, duration } from "#shared/dates";
import { isPlayed, latestByGame } from "#shared/timeline";
/** The start of the signed-in app: running and paused games and what is new in games. */
const notify = useNotify();
const saveStatus = useSaveStatus();
// Start after hydration, as in the library: dates depend on the browser's time zone.
const enabled = ref(false);
const now = ref(new Date());
onMounted(() => {
  now.value = new Date();
  enabled.value = true;
});
function section(status: "playing" | "paused") {
  return useLibrary(
    computed(() => ({ status })),
    {
      list: (query, signal) =>
        $fetch<LibraryPageView>("/api/library", {
          query: { ...query, limit: 24 },
          signal,
          retry: 0,
        }),
      status: saveStatus,
      favorite: (id, favorite) =>
        $fetch(`/api/library/${id}`, { method: "PATCH", body: { favorite } }),
      remove: (id) => $fetch<null>(`/api/library/${id}`, { method: "DELETE" }),
    },
    enabled,
    notify,
  );
}
const {
  data: overview,
  error: overviewError,
  refresh: refreshOverview,
} = useLazyFetch<LibraryOverview>("/api/library/overview", browserLoad);
const playing = section("playing");
const paused = section("paused");
// One year and a week back, so the same days last year are included.
const timeline = useTimeline(
  computed(() => (enabled.value ? { from: addDays(now.value, -372).toISOString() } : null)),
  useTimelineApi(),
  notify,
);
const busy = computed(
  () =>
    Boolean(moving.value) ||
    timeline.saving.value ||
    [playing, paused].some(({ pending, refreshing }) => pending.value || refreshing.value),
);
const events = computed(() => timeline.events.value ?? []);
const latest = computed(() => latestByGame(events.value));
const latestNotes = computed(() => latestByGame(events.value.filter(({ note }) => note)));
const lastTime = (entry: LibraryEntryView) =>
  new Date(latest.value[entry.gameId]?.occurredAt ?? entry.statusChangedAt ?? entry.createdAt);
const byLastTime = (entries: LibraryEntryView[] = []) =>
  entries.toSorted((a, b) => lastTime(b).getTime() - lastTime(a).getTime());
const running = computed(() => byLastTime(playing.page.value?.items));
const resting = computed(() => byLastTime(paused.page.value?.items));
// The game played last is in front. All others are only listed, so every game appears once.
// A game whose status changes stays in front until that is saved and the lists are up to date.
const moving = ref<LibraryEntryView>();
const current = computed(() => moving.value ?? running.value[0]);
const others = computed(() =>
  [...running.value, ...resting.value].filter(({ gameId }) => gameId !== current.value?.gameId),
);
const maxOthers = 4;
// Running games come first, so the library opens where the first one left out is.
const firstHidden = computed(() => others.value[maxOthers]);
const isPaused = (entry: LibraryEntryView) => entry.status === "paused";
const note = computed(() => current.value && latestNotes.value[current.value.gameId]?.note);
/** Where a game stands: since when it is paused or when it was last played. */
function standing(entry: LibraryEntryView) {
  if (isPaused(entry)) {
    return entry.statusChangedAt
      ? `Pausiert seit ${duration(new Date(entry.statusChangedAt), now.value, true)}`
      : "Pausiert";
  }
  return latest.value[entry.gameId] ? `Zuletzt ${ago(lastTime(entry), now.value)}` : "Läuft";
}
const lastYear = computed(() => {
  const sameDay = addDays(now.value, -365);
  return events.value.find(
    (event) => isPlayed(event) && Math.abs(daysBetween(new Date(event.occurredAt), sameDay)) <= 7,
  );
});
// The timeline decides which game is in front, so it must not arrive after the games.
const loading = computed(
  () =>
    playing.loading.value ||
    paused.loading.value ||
    // Decides what an empty overview suggests.
    (!overview.value && !overviewError.value) ||
    (!timeline.events.value && !timeline.failed.value),
);
useReturn(() => {
  const today = new Date();
  if (dayKey(today) !== dayKey(now.value)) {
    now.value = today;
  }
  void Promise.all([playing.refresh(), paused.refresh(), timeline.refresh(), refreshOverview()]);
});
const failed = computed(() => playing.failed.value || paused.failed.value);
function retry() {
  void playing.refresh();
  void paused.refresh();
}
const games = useTemplateRef<HTMLElement>("games");
async function changeStatus(entry: LibraryEntryView, status: GameStatus) {
  moving.value = { ...withStatus(entry, status), statusChangedAt: new Date().toISOString() };
  try {
    if (!(await playing.mutate(entry.gameId, { status }))) {
      return;
    }
    await Promise.all([paused.refresh(), timeline.refresh()]);
  } finally {
    moving.value = undefined;
  }
  await nextTick();
  // The game has moved and its buttons with it, so focus returns to the top.
  const active = document.activeElement;
  if (!active || active === document.body || active.closest("[inert]")) {
    games.value?.querySelector<HTMLElement>("h1:not([inert] h1)")?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <div ref="games" class="grid gap-12 *:min-w-0">
    <PageBackground :loading="loading" :src="(current ?? resting[0])?.game.coverUrl" />
    <template v-if="loading">
      <h1 class="sr-only">Übersicht</h1>
      <output class="state-message">Spiele werden geladen …</output>
    </template>
    <div v-else-if="failed" role="alert" class="state-message">
      <h1 class="mb-3 text-foreground">Übersicht nicht verfügbar</h1>
      <p>Deine Spiele konnten nicht geladen werden.</p>
      <button type="button" class="mt-4" @click="retry()">Erneut versuchen</button>
    </div>
    <template v-else>
      <TransitionGroup
        tag="div"
        name="list-item"
        class="relative grid items-start gap-x-14 gap-y-10 *:min-w-0"
        :class="{ 'stage:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]': others.length }"
        @before-leave="freezeLeavingItem"
        @after-leave="clearLeavingItem"
        @leave-cancelled="clearLeavingItem"
      >
        <section
          v-if="current"
          :key="current.gameId"
          aria-label="Aktuelles Spiel"
          class="grid grid-cols-[clamp(min(5.5rem,28vw),14vw,11rem)_minmax(0,1fr)] items-center gap-x-[clamp(1rem,2.6vw,2rem)] gap-y-6"
        >
          <NuxtLink
            :to="{ path: `/games/${current.gameId}`, query: { returnTo: '/dashboard' } }"
            class="transition-transform duration-250 can-hover:hover:-translate-y-1"
            :aria-label="`${current.game.title} öffnen`"
            ><GameCover
              :src="current.game.coverUrl"
              :title="current.game.title"
              variant="hero"
              :travels="current.gameId"
          /></NuxtLink>
          <div>
            <h1 class="text-heading wrap-anywhere focus:outline-none" tabindex="-1">
              {{ current.game.title }}
            </h1>
            <p class="mt-2 text-stage-foreground">{{ standing(current) }}</p>
            <p v-if="note" class="mt-3 line-clamp-3 leading-snug wrap-anywhere">„{{ note }}“</p>
          </div>
          <!-- Status, favorite and diary as on the game's page; everything else stays there. -->
          <div class="col-span-full flex flex-wrap items-center gap-3">
            <StatusPicker
              :status="current.status"
              :disabled="busy"
              @change="changeStatus(current, $event)"
            />
            <FavoriteButton
              class="button-secondary inline-flex items-center gap-2"
              :active="current.favorite"
              :title="current.game.title"
              label="Favorit"
              :disabled="busy"
              @toggle="playing.mutate(current.gameId, { favorite: !current.favorite })"
            />
            <LogPlayed :entry="current" :disabled="busy" :log="timeline.log" />
          </div>
        </section>
        <header v-else key="no-current-game" class="grid justify-items-start gap-5 tablet:pt-10">
          <h1
            class="text-title leading-[0.94] tracking-[-0.055em] focus:outline-none"
            tabindex="-1"
          >
            Gerade läuft nichts.
          </h1>
          <p class="text-lg text-stage-foreground">
            {{
              overview?.total === 0
                ? "Such oben dein erstes Spiel und füge es hinzu."
                : "Lass den Würfel ran oder nimm wieder auf, was noch liegt."
            }}
          </p>
          <NuxtLink
            v-if="overview?.total !== 0"
            to="/next-game"
            class="button inline-flex items-center gap-2"
            ><AppIcon name="die" />Nächstes Spiel würfeln</NuxtLink
          >
        </header>

        <section v-if="others.length" key="other-games" aria-labelledby="others-title">
          <div class="mb-2 flex min-h-11 items-center justify-between gap-4">
            <h2 id="others-title" class="text-lg">
              {{ current ? "Auch angefangen" : "Pausiert" }}
            </h2>
            <NuxtLink
              v-if="firstHidden"
              :to="{ path: '/library', query: { status: firstHidden.status } }"
              class="button button-ghost more-link flex-none"
              >{{ isPaused(firstHidden) ? "Alle pausierten" : "Alle laufenden"
              }}<AppIcon name="forward"
            /></NuxtLink>
          </div>
          <TransitionGroup
            tag="ul"
            name="list-item"
            class="relative"
            @before-leave="freezeLeavingItem"
            @after-leave="clearLeavingItem"
            @leave-cancelled="clearLeavingItem"
          >
            <LibraryEntryRow
              v-for="entry in others.slice(0, maxOthers)"
              :key="entry.gameId"
              :entry="entry"
              :meta="standing(entry)"
              return-to="/dashboard"
            />
          </TransitionGroup>
        </section>
      </TransitionGroup>

      <div v-if="timeline.failed.value" role="alert" class="text-stage-foreground">
        <p>Dein Tagebuch konnte nicht geladen werden. Die Angaben oben sind unvollständig.</p>
        <button type="button" class="button-secondary mt-3" @click="timeline.refresh()">
          Erneut versuchen
        </button>
      </div>
      <TransitionGroup
        tag="div"
        name="list-item"
        class="relative empty:hidden"
        @before-leave="freezeLeavingItem"
        @after-leave="clearLeavingItem"
        @leave-cancelled="clearLeavingItem"
      >
        <section v-if="lastYear" :key="lastYear.id" aria-labelledby="last-year-title">
          <h2 id="last-year-title" class="mb-3 text-lg">Vor einem Jahr um diese Zeit</h2>
          <ul>
            <TimelineEvent
              :event="lastYear"
              return-to="/dashboard"
              @remove="timeline.remove(lastYear)"
            />
          </ul>
        </section>
      </TransitionGroup>
    </template>
    <WishlistRow />
    <GameCharts />
  </div>
</template>
