<script setup lang="ts">
import { kindLabels, type GameDetailView } from "#shared/catalog";

const props = defineProps<{ groups: GameDetailView["children"]; returnTo?: string }>();
const limit = 4;
const selected = ref("");
const expanded = ref(false);
const groups = computed(() => props.groups.filter((group) => group.games.length > 0));
const games = computed(() =>
  groups.value.flatMap(({ kind, games }) => games.map((game) => ({ game, kind }))),
);
const filtered = computed(() =>
  selected.value ? games.value.filter((item) => item.kind === selected.value) : games.value,
);
const visible = computed(() => (expanded.value ? filtered.value : filtered.value.slice(0, limit)));

function select(kind: string) {
  if (selected.value !== kind) {
    selected.value = kind;
    expanded.value = false;
  }
}
</script>

<template>
  <section v-if="games.length" class="related-games" aria-labelledby="related-title">
    <h2 id="related-title">
      Editionen &amp; Zusatzinhalte <span class="muted">({{ games.length }})</span>
    </h2>
    <div
      v-if="games.length > limit && groups.length > 1"
      class="related-filters"
      role="group"
      aria-label="Nach Typ filtern"
    >
      <button
        v-for="kind in ['', ...groups.map((group) => group.kind)]"
        :key="kind"
        type="button"
        :aria-pressed="selected === kind"
        @click="select(kind)"
      >
        {{ kind ? (kindLabels[kind]?.plural ?? kind) : "Alle" }}
      </button>
    </div>
    <ul id="related-list" class="game-grid">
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
      class="secondary related-toggle"
      type="button"
      aria-controls="related-list"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? "Weniger anzeigen" : `Alle ${filtered.length} anzeigen` }}
    </button>
  </section>
</template>
