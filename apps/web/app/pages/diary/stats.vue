<script setup lang="ts">
import { capitalize, inWords } from "#shared/dates";
import {
  countOf,
  ownershipLabels,
  ratingWords,
  statusLabels,
  type LibraryOverview,
  type LibraryStats,
  type GameStatus,
} from "#shared/library";
import { countPlayedDays, playedDays, playedDaysBy, mostPlayed } from "#shared/timeline";
definePageMeta({ middleware: "auth", viewTransition: { types: tabChange } });
useHead({ title: "Statistik · Unplayd" });
const route = useRoute();
const {
  data: overview,
  error: overviewError,
  refresh: refreshOverview,
} = useLazyFetch<LibraryOverview>("/api/library/overview", browserLoad);
const {
  data: stats,
  error: statsError,
  refresh: refreshStats,
} = useLazyFetch<LibraryStats>("/api/library/stats", browserLoad);
const { events, failed, refresh, now, year, thisYear } = useYearTimeline();
function retry() {
  void refreshOverview();
  void refreshStats();
}
useReturn(retry);
// Wished games cannot be finished yet.
const playable = computed(() =>
  overview.value ? overview.value.total - overview.value.wishlist : 0,
);
const headline = computed(() => {
  const { statuses } = overview.value ?? {};
  const total = playable.value;
  const completed = statuses?.completed ?? 0;
  if (!total) {
    return "Noch nichts zu zählen.";
  }
  if (!completed) {
    return total === 1
      ? "Ein Spiel, noch offen."
      : `${capitalize(inWords(total))} Spiele, alle noch offen.`;
  }
  return total === 1
    ? "Ein Spiel, und das ist geschafft."
    : `${capitalize(inWords(completed))} von ${total} Spielen geschafft.`;
});
const statuses = computed(() =>
  (Object.keys(statusLabels) as GameStatus[]).map((status) => ({
    label: statusLabels[status],
    count: countOf(overview.value, status) ?? 0,
    to: { path: "/library", query: { status } },
  })),
);
const ownership = computed(() =>
  (["owned", "subscription"] as const).map((key) => ({
    label: ownershipLabels[key],
    count: stats.value?.ownership[key] ?? 0,
  })),
);
const platforms = computed(() =>
  (stats.value?.platforms ?? []).slice(0, 6).map(({ id, name, games }) => ({
    label: name,
    count: games,
    to: { path: "/library", query: { platformId: id } },
  })),
);
const ratings = computed(() =>
  (stats.value?.ratings ?? []).map((count, index) => ({
    label: String(index + 1),
    name: `${index + 1}, ${ratingWords[index + 1]}`,
    count,
  })),
);
const averageRating = computed(() => {
  const counts = stats.value?.ratings ?? [];
  const rated = counts.reduce((sum, count) => sum + count, 0);
  const average = counts.reduce((sum, count, index) => sum + count * (index + 1), 0) / rated;
  return rated
    ? `Im Schnitt ${average.toLocaleString("de", { maximumFractionDigits: 1 })}, also „${ratingWords[Math.round(average)]}“.`
    : "";
});
const yearSummary = computed(() => {
  const count = countPlayedDays(events.value ?? []);
  return count ? `${capitalize(playedDays(count))}.` : "";
});
const months = computed(() =>
  playedDaysBy(events.value ?? [], 12, (date) => date.getMonth()).map((count, month) => {
    const date = new Date(year.value, month, 1);
    return {
      label: date.toLocaleDateString("de", { month: "short" }).slice(0, 3),
      name: date.toLocaleDateString("de", { month: "long" }),
      count,
    };
  }),
);
const weekdays = computed(() =>
  playedDaysBy(events.value ?? [], 7, (date) => (date.getDay() + 6) % 7).map((count, day) => {
    // 1 January 2024 was a Monday.
    const date = new Date(2024, 0, 1 + day);
    return {
      label: date.toLocaleDateString("de", { weekday: "short" }),
      name: date.toLocaleDateString("de", { weekday: "long" }),
      count,
    };
  }),
);
const favorites = computed(() => mostPlayed(events.value ?? [], 5));
</script>

<template>
  <div>
    <PageBackground :loading="!events && !failed" :src="favorites[0]?.game.coverUrl" />
    <DiaryTabs />
    <div v-if="overviewError || statsError" role="alert" class="state-message">
      <h1 class="mb-3 text-foreground">Statistik nicht verfügbar</h1>
      <p>Deine Zahlen konnten nicht geladen werden.</p>
      <button type="button" class="mt-4" @click="retry()">Erneut versuchen</button>
    </div>
    <template v-else-if="!overview || !stats">
      <h1 class="sr-only">Statistik</h1>
      <output class="state-message">Statistik wird geladen …</output>
    </template>
    <template v-else>
      <h1 class="mt-8 text-heading">{{ headline }}</h1>
      <p v-if="!overview.total" class="mt-5 text-lg text-stage-foreground">
        Such auf der <NuxtLink to="/dashboard">Übersicht</NuxtLink> dein erstes Spiel, dann füllt
        sich diese Seite.
      </p>
      <div
        v-else
        class="mt-12 grid grid-cols-2 gap-x-[clamp(2rem,6vw,5rem)] gap-y-12 max-tablet:grid-cols-1"
      >
        <section aria-labelledby="stats-status">
          <h2 id="stats-status" class="mb-4">Wo deine Spiele stehen</h2>
          <BarList :items="statuses" />
        </section>
        <section aria-labelledby="stats-ratings">
          <h2 id="stats-ratings">Wie du bewertest</h2>
          <p class="mt-1 text-stage-foreground">
            {{
              averageRating || "Noch keine Bewertung. Du vergibst sie auf der Seite eines Spiels."
            }}
          </p>
          <ColumnChart v-if="averageRating" class="mt-2" :columns="ratings" />
        </section>
        <section v-if="platforms.length" aria-labelledby="stats-platforms">
          <h2 id="stats-platforms" class="mb-4">Worauf du spielst</h2>
          <BarList :items="platforms" />
        </section>
        <section aria-labelledby="stats-ownership">
          <h2 id="stats-ownership" class="mb-4">Besitz</h2>
          <BarList :items="ownership" />
        </section>
      </div>
    </template>

    <section class="mt-16" aria-labelledby="stats-year">
      <div class="flex items-center gap-1">
        <h2 id="stats-year" class="text-heading tracking-[-0.045em]">Dein Jahr {{ year }}</h2>
        <YearNav :year="year" :this-year="thisYear" />
      </div>
      <div v-if="failed" role="alert" class="state-message">
        <p>Das Jahr konnte nicht geladen werden.</p>
        <button type="button" class="mt-4" @click="refresh()">Erneut versuchen</button>
      </div>
      <output v-else-if="!events || !now" class="state-message">Jahr wird geladen …</output>
      <p v-else-if="!yearSummary" class="mt-1 text-muted-foreground">
        {{
          year === thisYear
            ? "Noch keine gespielten Tage. Trag auf der Übersicht ein, was du gespielt hast."
            : "Aus diesem Jahr gibt es keine gespielten Tage."
        }}
      </p>
      <template v-else>
        <p class="mt-1 text-muted-foreground">{{ yearSummary }}</p>
        <div
          class="mt-6 grid grid-cols-[minmax(0,12fr)_minmax(0,7fr)] gap-x-[clamp(2rem,6vw,5rem)] gap-y-12 max-tablet:grid-cols-1"
        >
          <section aria-labelledby="stats-months">
            <h3 id="stats-months">Gespielte Tage pro Monat</h3>
            <ColumnChart :columns="months" />
          </section>
          <section aria-labelledby="stats-weekdays">
            <h3 id="stats-weekdays">Gespielte Tage nach Wochentag</h3>
            <ColumnChart :columns="weekdays" />
          </section>
        </div>
        <section class="mt-12" aria-labelledby="stats-games">
          <h3 id="stats-games" class="mb-4">Am meisten gespielt</h3>
          <ol class="grid grid-cols-5 gap-[clamp(0.75rem,2vw,1.5rem)] max-tablet:grid-cols-3">
            <li v-for="{ game, count } in favorites" :key="game.id">
              <NuxtLink
                :to="{ path: `/games/${game.id}`, query: { returnTo: route.fullPath } }"
                class="group/cover block text-foreground no-underline"
              >
                <GameCover
                  :src="game.coverUrl"
                  :title="game.title"
                  :travels="game.id"
                  class="transition-transform duration-250 can-hover:group-hover/cover:-translate-y-1.5"
                />
                <strong class="mt-2 block font-strong wrap-anywhere">{{ game.title }}</strong>
                <span class="text-sm text-muted-foreground">{{
                  capitalize(playedDays(count))
                }}</span>
              </NuxtLink>
            </li>
          </ol>
        </section>
      </template>
    </section>
  </div>
</template>
