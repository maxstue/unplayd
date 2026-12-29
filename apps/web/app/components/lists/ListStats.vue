<script setup lang="ts">
import { listGroupLabels, listStats, unplayedItems } from "#shared/lists";
import type { GameListItem, ListGroup } from "#shared/lists";
/** What the reader has done with the games of a list. Its groups filter the list, a die draws from it. */
const props = defineProps<{ items: GameListItem[]; returnTo: string }>();
const group = defineModel<ListGroup | null>("group", { required: true });
const stats = computed(() => listStats(props.items));
// A group without games has no button to turn its filter off.
watch(stats, ({ groups }) => {
  if (!groups.some((item) => item.group === group.value)) {
    group.value = null;
  }
});
const percent = computed(() => Math.round((stats.value.completed / stats.value.total) * 100));
const averageRating = computed(() =>
  stats.value.averageRating?.toLocaleString("de-DE", { maximumFractionDigits: 1 }),
);
const unplayed = computed(() => unplayedItems(props.items));
const drawnId = ref<string>();
const drawn = computed(() => unplayed.value.find(({ game }) => game.id === drawnId.value)?.game);
function draw() {
  const others = unplayed.value.filter(({ game }) => game.id !== drawnId.value);
  const from = others.length ? others : unplayed.value;
  drawnId.value = from[Math.floor(Math.random() * from.length)]?.game.id;
}
</script>

<template>
  <section aria-labelledby="list-stats" class="grid gap-5">
    <div>
      <h2 id="list-stats" class="text-lg">
        {{ stats.completed }} von {{ stats.total }} abgeschlossen
      </h2>
      <div class="mt-3 h-2 overflow-hidden rounded-full bg-foreground/12" aria-hidden="true">
        <div class="h-full rounded-full bg-brand" :style="{ width: `${percent}%` }" />
      </div>
    </div>
    <fieldset class="flex min-w-0 flex-wrap gap-2">
      <legend class="sr-only">Liste filtern</legend>
      <button
        v-for="item in stats.groups"
        :key="item.group"
        type="button"
        class="button-secondary inline-flex items-center gap-2 rounded-full px-3 py-1.5 aria-pressed:bg-foreground aria-pressed:text-background"
        :aria-pressed="group === item.group"
        @click="group = group === item.group ? null : item.group"
      >
        {{ listGroupLabels[item.group] }}<span class="font-normal">{{ item.count }}</span>
      </button>
    </fieldset>
    <p v-if="averageRating" class="text-sm text-stage-foreground">
      Deine Wertung: im Schnitt <strong class="text-foreground">{{ averageRating }}</strong> bei
      {{ stats.rated === 1 ? "einem bewerteten Spiel" : `${stats.rated} bewerteten Spielen` }}
    </p>
    <div v-if="unplayed.length">
      <button type="button" class="button-secondary inline-flex items-center gap-2" @click="draw()">
        <AppIcon name="die" />{{ drawn ? "Nochmal würfeln" : "Nächstes Spiel würfeln" }}
      </button>
      <output>
        <NuxtLink
          v-if="drawn"
          :key="drawn.id"
          :to="{ path: `/games/${drawn.id}`, query: { returnTo } }"
          class="mt-3 flex animate-reveal-form items-center gap-3 text-foreground no-underline hover:underline"
        >
          <span class="w-12 flex-none"
            ><GameCover
              :src="drawn.coverUrl"
              :title="drawn.title"
              variant="row"
              :travels="drawn.id"
          /></span>
          <strong class="min-w-0 font-medium wrap-anywhere">{{ drawn.title }}</strong>
        </NuxtLink>
      </output>
    </div>
  </section>
</template>
