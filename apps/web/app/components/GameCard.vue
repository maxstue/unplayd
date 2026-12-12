<script setup lang="ts">
import type { GameCardModel } from "../../shared/catalog";
withDefaults(
  defineProps<{
    game: GameCardModel;
    returnTo?: string;
    subtitle?: string;
    inLibrary?: boolean;
    /** Shows the favorite toggle; omit it while the library state is unknown. */
    favorite?: boolean;
    favoriteDisabled?: boolean;
  }>(),
  { favorite: undefined, returnTo: undefined, subtitle: undefined },
);
const emit = defineEmits<{ favorite: [] }>();
const route = useRoute();
</script>

<template>
  <article class="game-card">
    <FavoriteButton
      v-if="favorite !== undefined"
      :active="favorite"
      :title="game.title"
      :disabled="favoriteDisabled"
      @toggle="emit('favorite')"
    />
    <NuxtLink
      :to="{ path: `/games/${game.id}`, query: { query: route.query.query, returnTo } }"
      class="game-link"
    >
      <GameCover :src="game.coverUrl" :title="game.title"
        ><span v-if="inLibrary" class="library-badge">In deiner Bibliothek</span></GameCover
      >
      <h3>{{ game.title }}</h3>
      <p v-if="subtitle" class="muted">{{ subtitle }}</p>
      <p v-else class="muted">
        {{
          game.platforms
            .slice(0, 2)
            .map((platform) => platform.name)
            .join(" · ") || "Keine Plattformangabe"
        }}<template v-if="game.platforms.length > 2"> · +{{ game.platforms.length - 2 }}</template>
      </p>
    </NuxtLink>
    <slot />
  </article>
</template>
