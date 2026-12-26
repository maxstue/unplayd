<script setup lang="ts">
import { capitalize, inWords } from "#shared/dates";
import { countEvenings, evenings, groupRuns } from "#shared/timeline";
definePageMeta({ middleware: "auth" });
useHead({ title: "Tagebuch · Unplayd" });
const route = useRoute();
// Years and days depend on the browser's time zone, so everything starts after hydration.
const now = ref<Date>();
onMounted(() => {
  now.value = new Date();
});
const thisYear = computed(() => now.value?.getFullYear() ?? new Date().getFullYear());
const year = computed(() => {
  const value = Number(route.query.year);
  return Number.isInteger(value) && value >= 2000 && value <= thisYear.value
    ? value
    : thisYear.value;
});
const { events, failed, refresh, remove } = useTimeline(
  computed(() =>
    now.value
      ? {
          from: new Date(year.value, 0, 1).toISOString(),
          to: new Date(year.value + 1, 0, 1).toISOString(),
        }
      : null,
  ),
  useTimelineApi(),
  useNotify(),
);
const finished = computed(() => (events.value ?? []).filter(({ kind }) => kind === "completed"));
const summary = computed(() => {
  const count = countEvenings(events.value ?? []);
  const games =
    finished.value.length === 1 ? "ein Spiel" : `${inWords(finished.value.length)} Spiele`;
  return [`${capitalize(evenings(count))} gespielt`, finished.value.length && `${games} geschafft`]
    .filter(Boolean)
    .join(", ");
});
const best = computed(
  () =>
    finished.value
      .filter(({ rating }) => rating)
      .toSorted((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0],
);
const months = computed(() =>
  groupRuns(events.value ?? [], ({ occurredAt }) => new Date(occurredAt).getMonth()),
);
const monthName = (month: number) =>
  new Date(year.value, month, 1).toLocaleDateString("de", { month: "long" });
const yearLink = (value: number) => ({
  path: "/diary",
  query: { year: value === thisYear.value ? undefined : value },
});
</script>

<template>
  <div>
    <PageBackground :loading="!events && !failed" :src="events?.[0]?.game.coverUrl" />
    <header class="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 tablet:pt-6">
      <div class="flex items-end gap-1">
        <h1 class="-ml-1 pr-2 text-year leading-[0.8] font-strong tracking-[-0.07em]">
          <span class="sr-only">Tagebuch </span>{{ year }}
        </h1>
        <NuxtLink
          :to="yearLink(year - 1)"
          class="button button-ghost px-2.5"
          :aria-label="`Jahr ${year - 1}`"
          ><AppIcon name="back"
        /></NuxtLink>
        <NuxtLink
          v-if="year < thisYear"
          :to="yearLink(year + 1)"
          class="button button-ghost px-2.5"
          :aria-label="`Jahr ${year + 1}`"
          ><AppIcon name="forward"
        /></NuxtLink>
      </div>
      <p v-if="events?.length" class="max-w-80 text-lg/snug">
        {{ summary }}.
        <template v-if="best">Am meisten bleibt <strong>{{ best.game.title }}</strong>.</template>
      </p>
    </header>
    <div v-if="failed" role="alert" class="state-message">
      <p>Das Tagebuch konnte nicht geladen werden.</p>
      <button type="button" class="mt-4" @click="refresh()">Erneut versuchen</button>
    </div>
    <output v-else-if="!events || !now" class="state-message">Tagebuch wird geladen …</output>
    <template v-else>
      <YearShelf class="mt-8" :year="year" :events="events" :now="now" />
      <p v-if="!events.length" class="state-message">
        {{
          year === thisYear
            ? "Noch steht hier nichts. Trag auf der Übersicht ein, was du heute gespielt hast. Statuswechsel kommen von selbst dazu."
            : "Aus diesem Jahr gibt es keine Einträge."
        }}
      </p>
      <section
        v-for="{ key: month, items } in months"
        :key="month"
        class="pt-12"
        :aria-labelledby="`month-${month}`"
      >
        <div class="mb-2 flex items-baseline gap-3.5">
          <h2 :id="`month-${month}`" class="text-heading tracking-[-0.045em]">
            {{ monthName(month) }}
          </h2>
          <span v-if="countEvenings(items)" class="text-muted-foreground">{{
            evenings(countEvenings(items))
          }}</span>
        </div>
        <ul>
          <TimelineEvent
            v-for="event in items"
            :key="event.id"
            :event="event"
            :return-to="route.fullPath"
            @remove="remove(event)"
          />
        </ul>
      </section>
    </template>
  </div>
</template>
