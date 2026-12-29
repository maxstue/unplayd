<script setup lang="ts">
import { releaseDate, wishlistSections } from "#shared/releases";
definePageMeta({ middleware: "auth" });
useHead({ title: "Wunschliste · Unplayd" });
const { data, error, refresh } = useWishlist();
useReturn(() => refresh());
const shelves = computed(() => {
  const now = new Date();
  const { upcoming, undated, released } = wishlistSections(data.value?.items ?? [], now);
  return [
    { id: "upcoming", title: "Kommt noch", entries: upcoming },
    { id: "undated", title: "Noch ohne Termin", entries: undated },
    { id: "released", title: "Schon erschienen", entries: released },
  ]
    .filter(({ entries }) => entries.length)
    .map(({ entries, ...shelf }) => ({
      ...shelf,
      games: entries.map(({ game }) => ({
        game: { ...game, platforms: [] },
        subtitle: game.release ? releaseDate(game.release, now) : "",
      })),
    }));
});
</script>

<template>
  <section aria-labelledby="wishlist-title">
    <PageBackground :loading="!data && !error" :src="shelves[0]?.games[0]?.game.coverUrl" />
    <NuxtLink
      to="/library"
      class="mb-4 inline-flex min-h-11 items-center text-sm text-stage-foreground"
      >Zur Bibliothek</NuxtLink
    >
    <h1 id="wishlist-title" class="mb-8 text-heading">Wunschliste</h1>
    <div v-if="!data && error" role="alert" class="state-message">
      <p>Deine Wunschliste konnte nicht geladen werden.</p>
      <button type="button" class="mt-4" @click="refresh()">Erneut versuchen</button>
    </div>
    <output v-else-if="!data" class="state-message">Wunschliste wird geladen …</output>
    <div v-else-if="!shelves.length" class="state-message">
      <h2>Noch keine Wünsche</h2>
      <p>Füge ein Spiel mit „Wunschliste“ hinzu, dann siehst du hier, wann es erscheint.</p>
      <NuxtLink to="/dashboard" class="button mt-4 inline-block">Spiele entdecken</NuxtLink>
    </div>
    <template v-else>
      <section
        v-for="shelf in shelves"
        :key="shelf.id"
        :aria-labelledby="`${shelf.id}-title`"
        class="not-first:mt-12"
      >
        <h2 :id="`${shelf.id}-title`" class="mb-4 text-lg">{{ shelf.title }}</h2>
        <ul class="game-grid">
          <!-- The id is where the way back from a game leads. -->
          <li
            v-for="{ game, subtitle } in shelf.games"
            :id="`game-${game.id}`"
            :key="game.id"
            class="scroll-mt-24"
          >
            <GameCard :game="game" :return-to="`/wishlist#game-${game.id}`" :subtitle="subtitle" />
          </li>
        </ul>
      </section>
    </template>
  </section>
</template>
