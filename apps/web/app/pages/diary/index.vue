<script setup lang="ts">
import { clearLeavingItem, freezeLeavingItem } from "~/utils/item-motion";
import { capitalize, inWords } from "#shared/dates";
import { countPlayedDays, playedDays, groupRuns } from "#shared/timeline";
definePageMeta({ middleware: "auth", viewTransition: { types: tabChange } });
useHead({ title: "Tagebuch · Unplayd" });
const route = useRoute();
const { events, failed, refresh, remove, now, year, thisYear } = useYearTimeline();
const finished = computed(() => (events.value ?? []).filter(({ kind }) => kind === "completed"));
const summary = computed(() => {
  const count = countPlayedDays(events.value ?? []);
  const games =
    finished.value.length === 1 ? "ein Spiel" : `${inWords(finished.value.length)} Spiele`;
  return [capitalize(playedDays(count)), finished.value.length && `${games} geschafft`]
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
</script>

<template>
  <div>
    <PageBackground :loading="!events && !failed" :src="events?.[0]?.game.coverUrl" />
    <DiaryTabs />
    <header class="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 pt-8">
      <div class="flex flex-wrap items-end gap-1">
        <h1 class="-ml-1 pr-2 text-year leading-[0.8] font-strong tracking-[-0.07em]">
          <span class="sr-only">Tagebuch </span>{{ year }}
        </h1>
        <YearNav :year="year" :this-year="thisYear" />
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
      <TransitionGroup
        tag="div"
        name="list-item"
        class="relative"
        @before-leave="freezeLeavingItem"
        @after-leave="clearLeavingItem"
        @leave-cancelled="clearLeavingItem"
      >
        <p v-if="!events.length" key="empty" class="state-message">
          <template v-if="year === thisYear"
            >Noch steht hier nichts. Trag auf der
            <NuxtLink to="/dashboard">Übersicht</NuxtLink> ein, was du gespielt hast. Statuswechsel
            kommen von selbst dazu.</template
          ><template v-else>Aus diesem Jahr gibt es keine Einträge.</template>
        </p>
        <section
          v-for="{ key: month, items } in months"
          :key="month"
          class="pt-12"
          :aria-labelledby="`month-${month}`"
        >
          <div class="mb-2 flex items-baseline gap-3.5">
            <h2 :id="`month-${month}`" class="scroll-mt-4 text-heading tracking-[-0.045em]">
              {{ monthName(month) }}
            </h2>
            <span v-if="countPlayedDays(items)" class="text-stage-foreground">{{
              playedDays(countPlayedDays(items))
            }}</span>
          </div>
          <TransitionGroup
            tag="ul"
            name="list-item"
            class="relative"
            @before-leave="freezeLeavingItem"
            @after-leave="clearLeavingItem"
            @leave-cancelled="clearLeavingItem"
          >
            <TimelineEvent
              v-for="event in items"
              :key="event.id"
              :event="event"
              :return-to="route.fullPath"
              @remove="remove(event)"
            />
          </TransitionGroup>
        </section>
      </TransitionGroup>
    </template>
  </div>
</template>
