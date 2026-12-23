<script setup lang="ts">
import { kindLabels, type GameDetailView, type GameKind } from "#shared/catalog";

const props = defineProps<{ groups: GameDetailView["children"]; returnTo?: string }>();
const limit = 4;
type Filter = GameKind | "all";
const selected = ref<Filter>("all");
const list = ref<HTMLUListElement | null>(null);
const expanded = ref(false);
const groups = computed(() => props.groups.filter((group) => group.games.length > 0));
const filters = computed<Filter[]>(() => ["all", ...groups.value.map((group) => group.kind)]);
const games = computed(() =>
  groups.value.flatMap(({ kind, games }) => games.map((game) => ({ game, kind }))),
);
const filtered = computed(() =>
  selected.value !== "all"
    ? games.value.filter((item) => item.kind === selected.value)
    : games.value,
);
const visible = computed(() => (expanded.value ? filtered.value : filtered.value.slice(0, limit)));

async function toggleExpanded(event: MouseEvent) {
  expanded.value = !expanded.value;
  // Keyboard activation would otherwise leave focus after the newly inserted links.
  if (expanded.value && event.detail === 0) {
    await nextTick();
    list.value?.children[limit]?.querySelector("a")?.focus();
  }
}

function select(kind: Filter) {
  if (selected.value !== kind) {
    selected.value = kind;
    expanded.value = false;
  }
}
</script>

<template>
  <section
    v-if="games.length"
    class="mt-12 border-t pt-8 *:not-first:mt-5"
    aria-labelledby="related-title"
  >
    <h2 id="related-title">
      Editionen &amp; Zusatzinhalte <span class="text-muted-foreground">({{ games.length }})</span>
    </h2>
    <div
      v-if="games.length > limit && groups.length > 1"
      class="flex flex-wrap gap-x-6 border-b"
      role="group"
      aria-label="Nach Typ filtern"
    >
      <button
        v-for="kind in filters"
        :key="kind"
        type="button"
        class="-mb-px min-w-11 rounded-none border-0 border-b-3 border-transparent bg-transparent px-0.5 py-3 text-muted-foreground hover:text-foreground aria-pressed:border-current aria-pressed:text-primary"
        :aria-pressed="selected === kind"
        @click="select(kind)"
      >
        {{ kind === "all" ? "Alle" : (kindLabels[kind]?.plural ?? kind) }}
      </button>
    </div>
    <ul id="related-list" ref="list" class="game-grid max-w-208 grid-cols-4 max-phone:grid-cols-2">
      <li v-for="{ game, kind } in visible" :key="game.id">
        <GameCard
          :game="game"
          :subtitle="kindLabels[kind]?.singular ?? kind"
          :return-to="returnTo"
        />
      </li>
    </ul>
    <button
      v-if="filtered.length > limit"
      class="button-secondary mx-auto block"
      type="button"
      aria-controls="related-list"
      :aria-expanded="expanded"
      @click="toggleExpanded"
    >
      {{ expanded ? "Weniger anzeigen" : `Alle ${filtered.length} anzeigen` }}
    </button>
  </section>
</template>
