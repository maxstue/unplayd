<script setup lang="ts">
import { isReleased, releaseDate, releaseText, wishlistNews } from "#shared/releases";
/** What is next on the wishlist; stays away while there is nothing to show. */
const { data, refresh } = useWishlist();
useReturn(() => refresh());
const maxGames = 6;
const games = computed(() => {
  const now = new Date();
  return wishlistNews(data.value?.items ?? [], now)
    .slice(0, maxGames)
    .map(({ game }) => {
      const { release } = game;
      const date = release && (isReleased(release, now) ? releaseText : releaseDate)(release, now);
      return { game: { ...game, platforms: [] }, subtitle: date ?? "Noch ohne Termin" };
    });
});
</script>

<template>
  <GameRow v-if="games.length" title="Deine Wunschliste" to="/wishlist" :games="games" />
</template>
