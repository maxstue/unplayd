<script setup lang="ts">
import { addDays } from "#shared/dates";
import { wishlistPath, type LibraryPageView } from "#shared/library";
import { isReleased, releaseDate, releaseText } from "#shared/releases";
/** What comes next on the wishlist and what came out lately; stays away without either. */
const { data, refresh } = useLazyFetch<LibraryPageView>("/api/library", {
  ...browserLoad,
  query: { ownership: "wishlist", sort: "release", limit: 6 },
});
useReturn(() => refresh());
/** How many days a release counts as new, as in the list „Neu erschienen“. */
const newForDays = 60;
const games = computed(() => {
  const now = new Date();
  return (data.value?.items ?? []).flatMap(({ game }) => {
    const { release } = game;
    if (!release || isReleased(release, addDays(now, -newForDays))) {
      return [];
    }
    const subtitle = (isReleased(release, now) ? releaseText : releaseDate)(release, now);
    return [{ game: { ...game, platforms: [] }, subtitle }];
  });
});
</script>

<template>
  <GameRow v-if="games.length" title="Deine Wunschliste" :to="wishlistPath" :games="games" />
</template>
