<script setup lang="ts">
import type {
  LibraryEntryView,
  LibraryOverview,
  LibraryPageView,
  PlayStatus,
} from "#shared/library";
import { addDays, ago, daysBetween, duration } from "#shared/dates";
import { isEvening, latestByGame } from "#shared/timeline";
/** The start of the signed-in app: running and paused games and what happened lately. */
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
        $fetch<LibraryPageView>("/api/library", { query: { ...query, limit: 24 }, signal }),
      status: saveStatus,
      favorite: (id, favorite) =>
        $fetch(`/api/library/${id}`, { method: "PATCH", body: { favorite } }),
      remove: (id) => $fetch<null>(`/api/library/${id}`, { method: "DELETE" }),
    },
    enabled,
    notify,
  );
}
const { data: overview, refresh: refreshOverview } =
  useLazyFetch<LibraryOverview>("/api/library/overview");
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
const first = computed(() => running.value[0]);
const firstNote = computed(() => first.value && latestNotes.value[first.value.gameId]?.note);
/** When a game was last touched, or nothing while no event is recorded. */
function lastPlayed(entry: LibraryEntryView, prefix: string) {
  return latest.value[entry.gameId] ? `${prefix} ${ago(lastTime(entry), now.value)}` : "";
}
const lastYear = computed(() => {
  const sameDay = addDays(now.value, -365);
  return events.value.find(
    (event) => isEvening(event) && Math.abs(daysBetween(new Date(event.occurredAt), sameDay)) <= 7,
  );
});
const loading = computed(() => playing.loading.value || paused.loading.value);
const failed = computed(() => playing.failed.value || paused.failed.value);
function retry() {
  void playing.refresh();
  void paused.refresh();
}
const heading = useTemplateRef<HTMLHeadingElement>("heading");
async function change(list: typeof playing, entry: LibraryEntryView, status: PlayStatus) {
  if (!(await list.mutate(entry.gameId, { status }))) {
    return;
  }
  void refreshOverview();
  await Promise.all([(list === playing ? paused : playing).refresh(), timeline.refresh()]);
  await nextTick();
  // The game has moved and its buttons with it, so focus returns to the top.
  if (!document.activeElement || document.activeElement === document.body) {
    heading.value?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <div class="grid gap-12 *:min-w-0">
    <PageBackground :loading="loading" :src="(first ?? resting[0])?.game.coverUrl" />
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
      <!-- What is running and the question about it belong together, side by side where it fits. -->
      <div v-if="first" class="grid items-start gap-x-14 gap-y-10 *:min-w-0 stage:grid-cols-2">
        <header
          class="grid grid-cols-[clamp(min(5.5rem,28vw),12vw,8.5rem)_minmax(0,1fr)] items-center gap-x-[clamp(1rem,2.6vw,2rem)] gap-y-4"
        >
          <NuxtLink
            :to="{ path: `/games/${first.gameId}`, query: { returnTo: '/dashboard' } }"
            class="transition-transform duration-250 tablet:row-span-2 can-hover:hover:-translate-y-1"
            :aria-label="`${first.game.title} öffnen`"
            ><GameCover
              :src="first.game.coverUrl"
              :title="first.game.title"
              variant="hero"
              :travels="first.gameId"
          /></NuxtLink>
          <div class="tablet:self-end">
            <p v-if="firstNote || latest[first.gameId]" class="mb-2.5 text-stage-foreground">
              {{
                firstNote
                  ? `${first.game.title}, ${lastPlayed(first, "zuletzt")}`
                  : lastPlayed(first, "Zuletzt")
              }}
            </p>
            <h1 ref="heading" class="text-heading wrap-anywhere focus:outline-none" tabindex="-1">
              {{ firstNote ?? first.game.title }}
            </h1>
          </div>
          <div class="flex flex-wrap gap-2 max-tablet:col-span-full tablet:self-start">
            <CompleteButton
              class="button-secondary"
              :title="first.game.title"
              label="Abschließen"
              :disabled="busy"
              @complete="change(playing, first, 'completed')"
            />
            <button
              type="button"
              class="button-ghost"
              :disabled="busy"
              :aria-label="`${first.game.title} pausieren`"
              @click="change(playing, first, 'paused')"
            >
              Pausieren
            </button>
          </div>
        </header>
        <PlayedToday :entries="running" :disabled="busy" :log="timeline.log" />
      </div>
      <header v-else class="grid justify-items-start gap-5 tablet:pt-10">
        <h1
          ref="heading"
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

      <!-- Someone without games gets only the way to the first one. -->
      <section v-if="overview?.total !== 0" aria-labelledby="recent-title">
        <div class="mb-3 flex items-center justify-between gap-4">
          <h2 id="recent-title">Letzte Wochen</h2>
          <NuxtLink to="/diary" class="button button-ghost more-link"
            >Tagebuch<AppIcon name="forward"
          /></NuxtLink>
        </div>
        <div v-if="timeline.failed.value" role="alert" class="text-muted-foreground">
          <p>Die letzten Wochen konnten nicht geladen werden.</p>
          <button type="button" class="button-secondary mt-3" @click="timeline.refresh()">
            Erneut versuchen
          </button>
        </div>
        <RecentDays v-else :events="events" :now="now" />
      </section>

      <section v-if="overview?.total !== 0" aria-labelledby="collection-title">
        <div class="mb-3 flex items-center justify-between gap-4">
          <h2 id="collection-title">Deine Sammlung</h2>
          <NuxtLink to="/diary/stats" class="button button-ghost more-link"
            >Statistik<AppIcon name="forward"
          /></NuxtLink>
        </div>
        <CollectionCounts :overview="overview" />
      </section>

      <div
        v-if="running.length > 1 || resting.length"
        class="grid items-start gap-x-14 gap-y-10 *:min-w-0 stage:auto-cols-fr stage:grid-flow-col"
      >
        <section v-if="running.length > 1" aria-labelledby="running-title">
          <h2 id="running-title" class="mb-3">Läuft auch</h2>
          <ul>
            <LibraryEntryRow
              v-for="entry in running.slice(1)"
              :key="entry.gameId"
              :entry="entry"
              :meta="lastPlayed(entry, 'Zuletzt') || 'Spiele ich gerade'"
              :note="latestNotes[entry.gameId]?.note"
              return-to="/dashboard"
            >
              <CompleteButton
                class="button-secondary"
                :title="entry.game.title"
                label="Abschließen"
                :disabled="busy"
                @complete="change(playing, entry, 'completed')"
              />
            </LibraryEntryRow>
          </ul>
        </section>

        <section v-if="resting.length" aria-labelledby="paused-title">
          <h2 id="paused-title" class="mb-3">Liegt gerade</h2>
          <ul>
            <LibraryEntryRow
              v-for="entry in resting"
              :key="entry.gameId"
              :entry="entry"
              :meta="
                entry.statusChangedAt
                  ? `Liegt seit ${duration(new Date(entry.statusChangedAt), now, true)}`
                  : 'Pausiert'
              "
              :note="latestNotes[entry.gameId]?.note"
              return-to="/dashboard"
            >
              <button
                type="button"
                class="button-secondary"
                :disabled="busy"
                :aria-label="`${entry.game.title} weiterspielen`"
                @click="change(paused, entry, 'playing')"
              >
                Weiterspielen
              </button>
            </LibraryEntryRow>
          </ul>
        </section>
      </div>

      <section v-if="lastYear" aria-labelledby="last-year-title">
        <h2 id="last-year-title" class="mb-3">Vor einem Jahr um diese Zeit</h2>
        <ul>
          <TimelineEvent
            :event="lastYear"
            return-to="/dashboard"
            @remove="timeline.remove(lastYear)"
          />
        </ul>
      </section>
    </template>
  </div>
</template>
