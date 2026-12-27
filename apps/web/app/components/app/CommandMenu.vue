<script setup lang="ts">
import { useHotkey } from "@tanstack/vue-hotkeys";
import {
  ListboxContent,
  ListboxFilter,
  ListboxGroup,
  ListboxGroupLabel,
  ListboxItem,
  ListboxRoot,
} from "reka-ui";
import type { GameCardModel } from "#shared/catalog";
import type { Command } from "~/utils/commands";
/** The command menu (Ctrl or Cmd+K) with every command and the catalog, and the list of hotkeys. */
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const shortcuts = useTemplateRef<{ open: () => void }>("shortcuts");
const opened = ref(false);
const query = ref("");
const listId = useId();
const menuHotkey = "Mod+K";

const { $commands } = useNuxtApp();
const goTo = (id: string, label: string, path: string, key: string, keywords?: string) =>
  ({
    id,
    label,
    group: "Seiten",
    keywords,
    hotkey: ["G", key],
    run: () => navigateTo(path),
  }) as Command;
useCommands(() => [
  goTo("dashboard", "Übersicht", "/dashboard", "U", "Startseite"),
  goTo("library", "Bibliothek", "/library", "B", "Sammlung Regal"),
  goTo("next-game", "Nächstes Spiel", "/next-game", "N", "Würfel"),
  goTo("diary", "Tagebuch", "/diary", "T", "Verlauf"),
  goTo("stats", "Statistik", "/diary/stats", "S", "Zahlen Jahr"),
  goTo("account", "Konto", "/account", "K", "Passwort Abmelden"),
  {
    id: "shortcuts",
    label: "Tastenkürzel anzeigen",
    group: "Allgemein",
    keywords: "Hotkeys Hilfe Tastatur",
    hotkey: "?",
    run: () => shortcuts.value?.open(),
  },
]);
const commands = computed(() => [...$commands.values()].flatMap((list) => list.value));
const grouped = (list: Command[]) =>
  commandGroups
    .map((name) => ({ name, commands: list.filter(({ group }) => group === name) }))
    .filter((group) => group.commands.length);
const found = computed(() => grouped(findCommands(commands.value, query.value)));
const shortcutGroups = computed(() =>
  grouped([
    {
      id: "menu",
      label: "Befehlsmenü öffnen",
      group: "Allgemein",
      hotkey: menuHotkey,
      run: open,
    },
    ...commands.value.filter(({ hotkey }) => hotkey),
  ]),
);

const term = computed(() => query.value.trim());
const { items, status } = useGameSearch(
  query,
  computed(() => opened.value && term.value.length >= 3),
  (text, _cursor, signal) =>
    $fetch("/api/games/suggestions", { query: { query: text }, signal, retry: 0 }),
  { debounceMs: 250 },
);
const games = computed(() => items.value.slice(0, 5).map((hit) => hit.game));
const gameStatus = computed(() => {
  if (status.value === "loading") {
    return "Spiele werden gesucht …";
  }
  if (status.value === "error") {
    return "Vorschläge gerade nicht verfügbar.";
  }
  return status.value === "success" && !games.value.length ? "Keine passenden Spiele." : "";
});

// Typing right after opening can leave no option highlighted, and Enter would then do nothing.
const listbox = useTemplateRef("listbox");
watch(
  [() => listbox.value?.highlightedElement, found, games],
  ([highlighted]) => {
    if (!highlighted?.isConnected) {
      listbox.value?.highlightFirstItem();
    }
  },
  { flush: "post" },
);

function open() {
  query.value = "";
  opened.value = true;
  dialog.value?.showModal();
}
useHotkey(menuHotkey, () => {
  if (opened.value) {
    dialog.value?.close();
  } else if (!document.querySelector("dialog[open]")) {
    open();
  }
});
/** Closes the menu first, which hands focus back, so an action can move it on. */
function choose(run: () => unknown) {
  dialog.value?.close();
  run();
}
const openGame = (game: GameCardModel) =>
  navigateTo({ path: `/games/${game.id}`, query: { query: term.value } });
const openResults = () => navigateTo({ path: "/dashboard", query: { query: term.value } });
defineExpose({ openShortcuts: () => shortcuts.value?.open() });

const itemClass =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5 text-sm data-highlighted:bg-accent";
const labelClass = "px-3 pt-3 pb-1 text-xs text-muted-foreground";
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog mt-[min(12vh,7rem)] w-[min(36rem,calc(100%-2rem))] overflow-hidden bg-popover p-0"
    aria-label="Befehlsmenü"
    @close="opened = false"
    @keydown.esc.prevent="dialog?.close()"
    @click="$event.target === dialog && dialog?.close()"
  >
    <ListboxRoot
      v-if="opened"
      ref="listbox"
      highlight-on-hover
      class="flex max-h-[min(30rem,calc(100dvh-8rem))] flex-col"
    >
      <div class="flex items-center gap-3 border-b px-4">
        <AppIcon name="search" class="text-muted-foreground" />
        <ListboxFilter
          v-model="query"
          auto-focus
          class="min-h-13 border-0 bg-transparent px-0 text-md outline-none"
          role="combobox"
          aria-label="Befehl oder Spiel suchen"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="listId"
          placeholder="Befehl oder Spiel suchen …"
          maxlength="200"
          autocomplete="off"
        />
      </div>
      <ListboxContent
        :id="listId"
        class="overflow-y-auto overscroll-contain p-1.5"
        aria-label="Befehle und Spiele"
      >
        <ListboxGroup v-for="group in found" :key="group.name">
          <ListboxGroupLabel :class="labelClass">{{ group.name }}</ListboxGroupLabel>
          <ListboxItem
            v-for="command in group.commands"
            :key="command.id"
            :value="command.id"
            :class="itemClass"
            @select.prevent="choose(command.run)"
          >
            <span class="mr-auto">{{ command.label }}</span
            ><HotkeyLabel v-if="command.hotkey" :hotkey="command.hotkey" />
          </ListboxItem>
        </ListboxGroup>
        <ListboxGroup v-if="term.length >= 2">
          <ListboxGroupLabel :class="labelClass">Spiele</ListboxGroupLabel>
          <ListboxItem
            v-for="game in games"
            :key="game.id"
            :value="game.id"
            :class="itemClass"
            @select.prevent="choose(() => openGame(game))"
          >
            <img
              v-if="game.coverUrl"
              :src="game.coverUrl"
              alt=""
              class="h-9 w-6.5 flex-none rounded-xs object-cover"
              width="26"
              height="36"
              referrerpolicy="no-referrer"
            />
            <span v-else class="h-9 w-6.5 flex-none rounded-xs bg-muted" aria-hidden="true" />
            <span class="min-w-0 wrap-anywhere">{{ game.title }}</span>
          </ListboxItem>
          <ListboxItem value="all-results" :class="itemClass" @select.prevent="choose(openResults)">
            <span class="min-w-0 wrap-anywhere">Alle Ergebnisse für „{{ term }}“ anzeigen</span>
          </ListboxItem>
        </ListboxGroup>
      </ListboxContent>
      <output class="px-4 text-xs text-muted-foreground not-empty:border-t not-empty:py-3">{{
        gameStatus || (found.length || term.length >= 2 ? "" : "Kein passender Befehl.")
      }}</output>
    </ListboxRoot>
  </dialog>
  <ShortcutsDialog ref="shortcuts" :groups="shortcutGroups" />
</template>
