<script setup lang="ts">
import type { GameCardModel } from "#shared/catalog";
const props = defineProps<{ query: string; enabled: boolean }>();
const emit = defineEmits<{
  search: [query: string];
  select: [game: GameCardModel, query: string];
  clear: [];
}>();
const draft = ref(props.query);
const focused = ref(false);
const dismissed = ref(false);
// Key of the highlighted option: a game ID or ALL. A key survives option changes, unlike an index.
const ALL = "all";
const active = ref<string | null>(null);
const form = ref<HTMLFormElement>();
const input = ref<HTMLInputElement>();
const popover = ref<HTMLElement>();
defineExpose({ focus: () => input.value?.focus() });
const uid = useId();
const inputId = `${uid}-input`;
const listId = `${uid}-suggestions`;
const hintId = `${uid}-hint`;
// Dismissing only hides the popover, so reopening it with ArrowDown reuses the loaded suggestions.
const suggestionsWanted = computed(
  () =>
    props.enabled &&
    focused.value &&
    draft.value.trim().length >= 3 &&
    draft.value.trim() !== props.query.trim(),
);
const { items, status } = useGameSearch(
  draft,
  suggestionsWanted,
  (term, _cursor, signal) =>
    $fetch("/api/games/suggestions", { query: { query: term }, signal, retry: 0 }),
  { debounceMs: 250 },
);
const matches = computed(() => items.value.slice(0, 5).map((hit) => hit.game));
const valid = computed(() => draft.value.trim().length >= 2 && draft.value.trim().length <= 200);
// The popover shows every state of the current draft; "all results" is always its last option.
const expanded = computed(
  () => suggestionsWanted.value && !dismissed.value && status.value !== "idle",
);
// dvh ignores the on-screen keyboard on iOS; the visual viewport is the area the user can see.
const popoverMaxHeight = ref<string>();
function fitPopover() {
  const viewport = window.visualViewport;
  if (!viewport || !popover.value) {
    return;
  }
  const available =
    viewport.offsetTop + viewport.height - popover.value.getBoundingClientRect().top;
  popoverMaxHeight.value = `${Math.max(available - 8, 120)}px`;
}
let stopFitting: (() => void) | undefined;
watch(expanded, async (open) => {
  stopFitting?.();
  stopFitting = undefined;
  const viewport = window.visualViewport;
  if (!open || !viewport) {
    return;
  }
  await nextTick();
  if (!expanded.value || stopFitting) {
    return;
  }
  fitPopover();
  viewport.addEventListener("resize", fitPopover);
  viewport.addEventListener("scroll", fitPopover);
  window.addEventListener("scroll", fitPopover, { passive: true });
  stopFitting = () => {
    viewport.removeEventListener("resize", fitPopover);
    viewport.removeEventListener("scroll", fitPopover);
    window.removeEventListener("scroll", fitPopover);
  };
});
onBeforeUnmount(() => stopFitting?.());
const optionKeys = computed(() => [...matches.value.map((game) => game.id), ALL]);
const optionId = (key: string) => `${listId}-${key}`;
const activeKey = computed(() =>
  expanded.value && active.value && optionKeys.value.includes(active.value)
    ? active.value
    : undefined,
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
    default: {
      const count = matches.value.length;
      if (!count) {
        return "Keine Vorschläge.";
      }
      return `${count} ${count === 1 ? "Spielvorschlag" : "Spielvorschläge"}. Mit den Pfeiltasten auswählen und mit Enter öffnen.`;
    }
  }
});
watch(
  draft,
  () => {
    dismissed.value = false;
    active.value = null;
  },
  { flush: "sync" },
);
watch(
  () => props.query,
  (value) => {
    draft.value = value;
    dismissed.value = true;
    active.value = null;
  },
);
function dismiss() {
  dismissed.value = true;
  active.value = null;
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
function activate(key: string) {
  const game = matches.value.find(({ id }) => id === key);
  if (game) {
    choose(game);
  } else if (key === ALL) {
    submit();
  }
}
function move(direction: number) {
  dismissed.value = false;
  if (!expanded.value) {
    return;
  }
  const keys = optionKeys.value;
  const current = activeKey.value ? keys.indexOf(activeKey.value) : -1;
  // Without a highlight, ArrowDown starts at the first option and ArrowUp wraps to the last.
  const from = current < 0 && direction < 0 ? 0 : current;
  active.value = keys[(from + direction + keys.length) % keys.length] ?? null;
  if (active.value) {
    document.getElementById(optionId(active.value))?.scrollIntoView({ block: "nearest" });
  }
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing) {
    return;
  }
  switch (event.key) {
    case "Escape":
      // Always handled: the native search field would otherwise clear the draft.
      event.preventDefault();
      dismiss();
      return;
    case "ArrowDown":
    case "ArrowUp":
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
      return;
    case "Enter":
      if (activeKey.value) {
        event.preventDefault();
        activate(activeKey.value);
      }
  }
}
function focusout(event: FocusEvent) {
  if (!form.value?.contains(event.relatedTarget as Node | null)) {
    focused.value = false;
    active.value = null;
  }
}
</script>

<template>
  <form ref="form" role="search" class="relative" @submit.prevent="submit()" @focusout="focusout">
    <label class="sr-only" :for="inputId">Spiele suchen</label>
    <div class="relative">
      <div
        class="flex items-center gap-3 rounded-lg border border-input bg-card pr-[0.3rem] pl-3.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring"
      >
        <input
          :id="inputId"
          ref="input"
          v-model="draft"
          class="min-w-0 border-0 bg-transparent px-0 py-[0.8rem] text-md outline-none [&::-webkit-search-cancel-button]:hidden"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="expanded"
          :aria-controls="listId"
          :aria-activedescendant="activeKey && optionId(activeKey)"
          name="query"
          placeholder="Spiel suchen oder hinzufügen …"
          minlength="2"
          maxlength="200"
          autocomplete="off"
          enterkeyhint="search"
          :aria-describedby="hintId"
          @focus="
            focused = true;
            dismissed = false;
          "
          @input="($event.target as HTMLInputElement).value || emit('clear')"
          @keydown="keydown"
        />
        <button
          v-if="draft"
          type="button"
          class="grid min-w-11 place-items-center border-0 bg-transparent p-2 text-muted-foreground"
          aria-label="Suchfeld leeren"
          @click="
            draft = '';
            dismiss();
            input?.focus();
            emit('clear');
          "
        >
          <svg
            class="size-5 flex-none"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
        <button
          type="submit"
          class="grid min-w-11 place-items-center border-0 bg-transparent p-2 text-muted-foreground"
          aria-label="Suche starten"
          :disabled="!valid"
        >
          <svg
            class="size-5 flex-none text-primary"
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
      <div
        v-show="expanded"
        ref="popover"
        class="absolute inset-x-0 top-[calc(100%+0.4rem)] z-10 max-h-[min(24rem,var(--popover-max-height,50dvh))] overflow-y-auto overscroll-contain rounded-lg border bg-popover p-[0.3rem] shadow-popover"
        :style="popoverMaxHeight && { '--popover-max-height': popoverMaxHeight }"
        @mousedown.prevent
      >
        <div v-if="status === 'loading'" aria-hidden="true">
          <span
            v-for="row in 3"
            :key="row"
            class="flex min-h-15 items-center gap-[0.8rem] px-[0.7rem] py-2"
            ><span class="block h-11 w-8 rounded-xs bg-muted motion-safe:animate-skeleton" /><span
              class="block h-3 w-[min(14rem,60%)] rounded-xs bg-muted motion-safe:animate-skeleton"
          /></span>
        </div>
        <p
          v-else-if="status === 'error'"
          class="px-[0.7rem] py-3 text-xs/snug wrap-anywhere text-muted-foreground"
        >
          Vorschläge gerade nicht verfügbar.
        </p>
        <p
          v-else-if="!matches.length"
          class="px-[0.7rem] py-3 text-xs/snug wrap-anywhere text-muted-foreground"
        >
          Keine Vorschläge für „{{ draft.trim() }}“.
        </p>
        <ul :id="listId" role="listbox" aria-label="Spielvorschläge">
          <li
            v-for="game in matches"
            :id="optionId(game.id)"
            :key="game.id"
            role="option"
            :aria-selected="activeKey === game.id"
            class="flex min-h-15 cursor-pointer items-center gap-[0.8rem] rounded-sm px-[0.7rem] py-2 hover:bg-accent aria-selected:bg-accent aria-selected:outline-2 aria-selected:-outline-offset-2 aria-selected:outline-ring"
            @click="choose(game)"
          >
            <img
              v-if="game.coverUrl"
              :src="game.coverUrl"
              alt=""
              class="h-11 w-8 flex-none rounded-xs object-cover"
              width="32"
              height="44"
              referrerpolicy="no-referrer"
            />
            <span v-else class="h-11 w-8 flex-none rounded-xs bg-muted" aria-hidden="true" />
            <span class="flex min-w-0 flex-col gap-[0.2rem]"
              ><strong class="text-sm font-label wrap-anywhere">{{ game.title }}</strong
              ><span class="text-xs/snug text-muted-foreground">{{
                game.platforms
                  .slice(0, 2)
                  .map((platform) => platform.name)
                  .join(" · ")
              }}</span></span
            >
          </li>
          <li
            :id="optionId(ALL)"
            role="option"
            :aria-selected="activeKey === ALL"
            class="mt-[0.3rem] flex min-h-11 cursor-pointer items-center gap-[0.8rem] rounded-b-sm border-t px-[0.7rem] py-2 text-sm font-label wrap-anywhere text-primary hover:bg-accent aria-selected:bg-accent aria-selected:outline-2 aria-selected:-outline-offset-2 aria-selected:outline-ring"
            @click="submit()"
          >
            Alle Ergebnisse für „{{ draft.trim() }}“ anzeigen
          </li>
        </ul>
      </div>
    </div>
    <p :id="hintId" class="sr-only">
      {{
        valid
          ? "Mit Enter oder der Lupe alle Treffer anzeigen."
          : "Gib mindestens zwei Zeichen ein."
      }}
    </p>
    <output class="sr-only">{{ announcement }}</output>
  </form>
</template>
