<script setup lang="ts">
import type { GameCardModel } from "../../shared/catalog";
const props = defineProps<{ query: string; enabled: boolean }>();
const emit = defineEmits<{
  search: [query: string];
  select: [game: GameCardModel, query: string];
}>();
const draft = ref(props.query);
const focused = ref(false);
const dismissed = ref(false);
const active = ref(-1);
const form = ref<HTMLFormElement>();
const input = ref<HTMLInputElement>();
const listbox = ref<HTMLElement>();
const listId = "game-suggestions";
const allOptionId = `${listId}-all`;
const suggestionEnabled = computed(
  () =>
    props.enabled &&
    focused.value &&
    !dismissed.value &&
    draft.value.trim().length >= 3 &&
    draft.value.trim() !== props.query.trim(),
);
const { items, status } = useGameSearch(
  draft,
  suggestionEnabled,
  (term, _cursor, signal) =>
    $fetch("/api/games/suggestions", { query: { query: term }, signal, retry: 0 }),
  { debounceMs: 250 },
);
const matches = computed(() =>
  status.value === "success" ? items.value.slice(0, 5).map((hit) => hit.game) : [],
);
const valid = computed(() => draft.value.trim().length >= 2 && draft.value.trim().length <= 200);
// The popover shows every state of the current draft; "all results" is always its last option.
const expanded = computed(() => suggestionEnabled.value && status.value !== "idle");
const optionCount = computed(() => matches.value.length + 1);
const optionId = (index: number) =>
  index === matches.value.length ? allOptionId : `${listId}-${index}`;
const activeId = computed(() =>
  expanded.value && active.value >= 0 ? optionId(active.value) : undefined,
);
const announcement = computed(() => {
  if (!expanded.value) {
    return "";
  }
  switch (status.value) {
    case "loading":
      return "Vorschläge werden geladen …";
    case "error":
      return "Vorschläge gerade nicht verfügbar. Mit Enter alle Spiele durchsuchen.";
    default:
      return matches.value.length
        ? `${matches.value.length} Spielvorschläge. Mit den Pfeiltasten auswählen und mit Enter öffnen.`
        : "Keine Vorschläge.";
  }
});
watch(
  draft,
  () => {
    dismissed.value = false;
    active.value = -1;
  },
  { flush: "sync" },
);
watch([items, status], () => {
  active.value = -1;
});
watch(
  () => props.query,
  (value) => {
    draft.value = value;
    dismissed.value = true;
    active.value = -1;
  },
);
function dismiss() {
  dismissed.value = true;
  active.value = -1;
}
function submit() {
  if (!valid.value) {
    return;
  }
  dismiss();
  emit("search", draft.value.trim());
}
function choose(game: GameCardModel) {
  dismiss();
  emit("select", game, draft.value.trim());
}
function activate(index: number) {
  if (index === matches.value.length) {
    submit();
    return;
  }
  const game = matches.value[index];
  if (game) {
    choose(game);
  }
}
async function move(direction: number) {
  dismissed.value = false;
  if (!expanded.value) {
    return;
  }
  const count = optionCount.value;
  active.value =
    active.value < 0 ? (direction > 0 ? 0 : count - 1) : (active.value + direction + count) % count;
  await nextTick();
  listbox.value
    ?.querySelector(`#${CSS.escape(optionId(active.value))}`)
    ?.scrollIntoView({ block: "nearest" });
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing) {
    return;
  }
  switch (event.key) {
    case "Escape":
      if (expanded.value) {
        event.preventDefault();
        dismiss();
      }
      return;
    case "ArrowDown":
    case "ArrowUp":
      event.preventDefault();
      void move(event.key === "ArrowDown" ? 1 : -1);
      return;
    case "Enter":
      if (expanded.value && active.value >= 0) {
        event.preventDefault();
        activate(active.value);
      }
  }
}
function focusout(event: FocusEvent) {
  if (!form.value?.contains(event.relatedTarget as Node | null)) {
    focused.value = false;
    active.value = -1;
  }
}
</script>

<template>
  <form
    ref="form"
    role="search"
    class="game-search-form"
    @submit.prevent="submit()"
    @focusout="focusout"
  >
    <label for="game-search">Spiele suchen</label>
    <div class="search-combobox">
      <div class="search-field">
        <input
          id="game-search"
          ref="input"
          v-model="draft"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          :aria-expanded="expanded"
          :aria-controls="listId"
          :aria-activedescendant="activeId"
          name="query"
          placeholder="Spielnamen eingeben …"
          minlength="2"
          maxlength="200"
          autocomplete="off"
          enterkeyhint="search"
          aria-describedby="search-hint"
          @focus="
            focused = true;
            dismissed = false;
          "
          @keydown="keydown"
        />
        <button
          v-if="draft"
          type="button"
          aria-label="Suchfeld leeren"
          @click="
            draft = '';
            dismiss();
            input?.focus();
          "
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
        <button type="submit" class="search-submit" aria-label="Suche starten" :disabled="!valid">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <circle cx="10.5" cy="10.5" r="7.5" />
            <path d="m16 16 6 6" />
          </svg>
        </button>
      </div>
      <!-- Options keep focus in the input: mousedown.prevent stops the blur before the click. -->
      <div v-show="expanded" class="search-popover" @mousedown.prevent>
        <div v-if="status === 'loading'" class="suggestion-skeleton" aria-hidden="true">
          <span v-for="row in 3" :key="row"><i /><b /></span>
        </div>
        <p v-else-if="status === 'error'" class="suggestion-hint">
          Vorschläge gerade nicht verfügbar.
        </p>
        <p v-else-if="!matches.length" class="suggestion-hint">
          Keine Vorschläge für „{{ draft.trim() }}“.
        </p>
        <ul :id="listId" ref="listbox" role="listbox" aria-label="Spielvorschläge">
          <li
            v-for="(game, index) in matches"
            :id="optionId(index)"
            :key="game.id"
            role="option"
            :aria-selected="active === index"
            class="suggestion-option"
            @click="choose(game)"
            @pointermove="active = index"
          >
            <img
              v-if="game.coverUrl"
              :src="game.coverUrl"
              alt=""
              width="32"
              height="44"
              referrerpolicy="no-referrer"
            />
            <span v-else class="suggestion-cover" aria-hidden="true" />
            <span class="suggestion-text"
              ><strong>{{ game.title }}</strong
              ><span>{{
                game.platforms
                  .slice(0, 2)
                  .map((platform) => platform.name)
                  .join(" · ")
              }}</span></span
            >
          </li>
          <li
            :id="allOptionId"
            role="option"
            :aria-selected="active === matches.length"
            class="suggestion-option suggestion-all"
            @click="submit()"
            @pointermove="active = matches.length"
          >
            Alle Ergebnisse für „{{ draft.trim() }}“ anzeigen
          </li>
        </ul>
      </div>
    </div>
    <p id="search-hint" class="muted">
      {{
        valid
          ? "Mit Enter oder der Lupe alle Treffer anzeigen."
          : "Gib mindestens zwei Zeichen ein."
      }}
    </p>
    <output class="visually-hidden">{{ announcement }}</output>
  </form>
</template>
