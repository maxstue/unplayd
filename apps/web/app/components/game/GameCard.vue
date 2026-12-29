<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
withDefaults(
  defineProps<{
    game: GameCardModel;
    returnTo?: string;
    /** Replaces the platforms; an empty text shows neither. */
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
  <article class="group/card relative min-w-0">
    <!-- Revealed on hover or focus; favorites and touch devices always show it. -->
    <FavoriteButton
      v-if="favorite !== undefined"
      class="cover-action top-[0.4rem] left-[0.4rem] can-hover:group-[:is(:hover,:focus-within)]/card:opacity-100"
      :class="{ 'can-hover:group-[:not(:hover,:focus-within)]/card:opacity-0': !favorite }"
      :active="favorite"
      :title="game.title"
      :disabled="favoriteDisabled"
      @toggle="emit('favorite')"
    />
    <NuxtLink
      :to="{ path: `/games/${game.id}`, query: { query: route.query.query, returnTo } }"
      class="block text-inherit no-underline"
    >
      <GameCover
        :src="game.coverUrl"
        :title="game.title"
        :travels="game.id"
        class="transition-transform duration-250 can-hover:group-hover/card:-translate-y-1.5"
        ><span
          v-if="inLibrary"
          class="absolute inset-x-2 bottom-2 rounded-sm border bg-background p-[0.4rem] text-2xs font-strong text-foreground max-phone:inset-x-[0.4rem] max-phone:text-[0.65rem]"
          >In deiner Bibliothek</span
        ></GameCover
      >
      <h3
        class="mt-[0.65rem] font-medium wrap-anywhere underline-offset-3 group-hover/card:underline max-phone:text-sm"
      >
        {{ game.title }}
      </h3>
      <p v-if="subtitle" class="game-meta">{{ subtitle }}</p>
      <p v-else-if="subtitle === undefined" class="game-meta">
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
