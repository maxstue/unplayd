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
import { wishlistPath } from "#shared/library";
import type { Command } from "~/utils/commands";
/** The command menu (Ctrl or Cmd+K) with every command and the catalog, and the list of hotkeys. */
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const shortcuts = useTemplateRef<{ open: () => void }>("shortcuts");
const opened = ref(false);
const query = ref("");
const listId = useId();
const menuHotkey = "Mod+K";

const { $commands } = useNuxtApp();
const goTo = (
  id: string,
  label: string,
  path: string,
  hotkey: Command["hotkey"],
  keywords: string,
): Command => ({ id, label, group: "Seiten", keywords, hotkey, run: () => navigateTo(path) });
useCommands(() => [
  goTo("dashboard", "Übersicht", "/dashboard", ["G", "U"], "Startseite"),
  goTo("library", "Bibliothek", "/library", ["G", "B"], "Sammlung Regal"),
  goTo("wishlist", "Wunschliste", wishlistPath, ["G", "W"], "Termine Erscheinung Release"),
  goTo("lists", "Listen", "/lists", ["G", "L"], "Sammlung Rangliste Top"),
  goTo("next-game", "Nächstes Spiel", "/next-game", ["G", "N"], "Würfel"),
  goTo("diary", "Tagebuch", "/diary", ["G", "T"], "Verlauf"),
  goTo("stats", "Statistik", "/diary/stats", ["G", "S"], "Zahlen Jahr"),
  goTo("account", "Konto", "/account", ["G", "K"], "Passwort Abmelden"),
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
const { games, status } = useGameSuggestions(query, opened);
const gameStatus = computed(() => {
  if (status.value === "loading") {
    return "Spiele werden gesucht …";
  }
  if (status.value === "error") {
    return "Vorschläge gerade nicht verfügbar.";
  }
  return status.value === "success" && !games.value.length ? "Keine passenden Spiele." : "";
});

const gameCount = computed(() => {
  const count = games.value.length;
  const noun = count === 1 ? "Spielvorschlag" : "Spielvorschläge";
  return count ? `${count} ${noun}.` : "";
});

// Enter needs a highlighted option, also after the highlighted one is gone.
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
useHotkey(menuHotkey, (event) => {
  if (event.repeat) {
    return;
  }
  if (dialog.value?.open) {
    dialog.value.close();
  } else if (!document.querySelector("dialog[open]")) {
    open();
  }
});
/** Closes the menu first, which hands focus back, so an action can move it on. */
function choose(run: () => unknown) {
  dialog.value?.close();
  run();
}
const openedGame = useOpenedGame();
function openGame(game: GameCardModel) {
  openedGame.value = game;
  return navigateTo({ path: `/games/${game.id}`, query: { query: term.value } });
}
const showResults = useShowResults();
defineExpose({ openShortcuts: () => shortcuts.value?.open() });

const itemClass =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5 text-sm data-highlighted:bg-accent";
const labelClass = "px-3 pt-3 pb-1 text-xs text-muted-foreground";
</script>

<template>
  <!-- The close event comes late, when the menu may already be open again. -->
  <dialog
    ref="dialog"
    class="dialog mt-[min(12vh,7rem)] w-[min(36rem,calc(100%-2rem))] overflow-hidden bg-popover p-0"
    aria-label="Befehlsmenü"
    @close="opened = !!dialog?.open"
    @keydown.esc.prevent="dialog?.close()"
    @click="$event.target === dialog && dialog?.close()"
  >
    <ListboxRoot
      v-if="opened"
      ref="listbox"
      highlight-on-hover
      class="flex max-h-[min(30rem,calc(100dvh-min(12vh,7rem)-1rem))] flex-col"
      @pointerleave.capture="$event.stopImmediatePropagation()"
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
            <span class="flex min-w-0 flex-col"
              ><span class="wrap-anywhere">{{ game.title }}</span
              ><span class="text-xs/snug text-muted-foreground">{{
                game.platforms
                  .slice(0, 2)
                  .map((platform) => platform.name)
                  .join(" · ")
              }}</span></span
            >
          </ListboxItem>
          <ListboxItem
            value="all-results"
            :class="itemClass"
            @select.prevent="choose(() => showResults(term))"
          >
            <span class="min-w-0 wrap-anywhere">Alle Ergebnisse für „{{ term }}“ anzeigen</span>
          </ListboxItem>
        </ListboxGroup>
      </ListboxContent>
      <output class="px-4 text-xs text-muted-foreground not-empty:border-t not-empty:py-3">{{
        gameStatus || (found.length || term.length >= 2 ? "" : "Kein passender Befehl.")
      }}</output>
      <output class="sr-only">{{ gameCount }}</output>
    </ListboxRoot>
  </dialog>
  <ShortcutsDialog ref="shortcuts" :groups="shortcutGroups" />
</template>
