<script setup lang="ts">
import { chartLabels, isChartId, type GameDetailView } from "#shared/catalog";
import {
  libraryReturnPath,
  ownershipLabels,
  platformLabel,
  ratingWords,
  statusLabels,
  type LibraryEntryView,
  type LibraryPatch,
  type Ownership,
  type PlayStatus,
} from "#shared/library";
import { releaseText } from "#shared/releases";
import type { Command } from "~/utils/commands";
definePageMeta({
  middleware: "auth",
  key: (route) => route.params.gameId as string,
  viewTransition: { fromTypes: ["leave-game"] },
});
const route = useRoute();
const router = useRouter();
const returnTo = computed(() => libraryReturnPath(route.query.returnTo));
const backLabel = computed(() => {
  if (!returnTo.value) {
    return route.query.query ? "Zurück zur Suche" : "Zurück zur Übersicht";
  }
  const chart = returnTo.value.match(/^\/charts\/(\w+)/)?.[1];
  if (isChartId(chart)) {
    return `Zurück zu „${chartLabels[chart].title}“`;
  }
  if (returnTo.value.startsWith("/next-game")) {
    return "Zurück zur Spielauswahl";
  }
  if (returnTo.value.startsWith("/diary/stats")) {
    return "Zurück zur Statistik";
  }
  if (returnTo.value.startsWith("/diary")) {
    return "Zurück zum Tagebuch";
  }
  if (returnTo.value.startsWith("/wishlist")) {
    return "Zurück zur Wunschliste";
  }
  return returnTo.value.startsWith("/library") ? "Zurück zur Bibliothek" : "Zurück zur Übersicht";
});
const backTarget = computed(
  () => returnTo.value ?? { path: "/dashboard", query: { query: route.query.query } },
);
/** If the list is the previous page, going back in the history also restores how far it was scrolled. */
function goBack(event: MouseEvent) {
  const previous: unknown = window.history.state?.back;
  const withoutHash = (path: string) => path.split("#")[0];
  if (
    typeof previous === "string" &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) &&
    withoutHash(previous) === withoutHash(router.resolve(backTarget.value).fullPath)
  ) {
    event.preventDefault();
    router.back();
  }
}
const id = route.params.gameId as string;
const {
  data: detail,
  status,
  error,
  refresh,
} = useLazyFetch<GameDetailView>(`/api/games/${id}`, browserLoad);
// Opened from its cover, the page starts with what the cover already showed.
const openedGame = useOpenedGame();
const preview = openedGame.value?.id === id ? openedGame.value : null;
const shown = computed(() => detail.value?.game ?? (error.value ? null : preview));
// The user's entry comes with the game. Writes on this page replace it, `null` after a removal.
const writtenEntry = ref<LibraryEntryView | null>();
const entry = computed<LibraryEntryView | null>({
  get() {
    if (writtenEntry.value !== undefined) {
      return writtenEntry.value;
    }
    const { game, libraryEntry } = detail.value ?? {};
    return game && libraryEntry ? { ...libraryEntry, game } : null;
  },
  set(value) {
    writtenEntry.value = value;
  },
});
// The page is kept, so discarding edits on leaving has to reset their form.
const reviewKey = ref(0);
function discard() {
  reviewKey.value++;
  settle(true);
}
useReturn(async () => {
  void timeline.refresh();
  await refresh();
  if (!entryBusy.value) {
    writtenEntry.value = undefined;
  }
});
// Start after hydration: the days of a timeline depend on the browser's time zone.
const now = ref<Date>();
onMounted(() => {
  now.value = new Date();
});
const inLibrary = computed(() => !!entry.value);
const timeline = useTimeline(
  computed(() => (now.value && inLibrary.value ? { gameId: id } : null)),
  useTimelineApi(),
  useNotify(),
);
const knownEntries = useKnownEntries();
const knownFavorites = useKnownFavorites();
const ownership = ref<Ownership>("owned");
const platformId = ref("");
const saving = ref(false);
const saveError = ref("");
const personalSaving = ref(false);
const reviewError = ref("");
const notify = useNotify();
const { track } = useAnalytics();
const saveStatus = useSaveStatus();
const toastKey = `library:${id}`;
const quotedTitle = () => `„${detail.value?.game.title ?? "Spiel"}“`;
const canWritePersonal = computed(() => !!entry.value || !!detail.value?.game.isActive);
watch(
  entry,
  (value) => {
    if (value) {
      knownEntries.value[id] = true;
      knownFavorites.value[id] = value.favorite;
    }
  },
  { immediate: true },
);
const review = useTemplateRef<{ dirty: boolean }>("review");
const { userId } = useAuth();
// Signing out must always leave the page.
const { asking, settle } = useLeaveGuard(() => !!userId.value && !!review.value?.dirty);
useHead({ title: () => `${shown.value?.title ?? "Spieldetails"} · Unplayd` });

/**
 * Writes everything but the status. Without an entry, the first write adds the game to the wishlist
 * in the backlog; the API answers with the saved entry either way.
 */
async function writePersonal(change: Omit<LibraryPatch, "status">) {
  if (personalSaving.value || !canWritePersonal.value) {
    return false;
  }
  personalSaving.value = true;
  try {
    const saved = await $fetch<LibraryEntryView>(`/api/library/${id}`, {
      method: "PATCH",
      body: change,
    });
    knownEntries.value[id] = true;
    if (!entry.value) {
      track("game_added", { source: change.favorite === undefined ? "review" : "favorite" });
    }
    // Keep a status shown optimistically by a status write that is still running.
    entry.value = entry.value ? { ...saved, status: entry.value.status } : saved;
    return true;
  } catch {
    return false;
  } finally {
    personalSaving.value = false;
  }
}

/** The game's platforms, plus the entry's own if the catalog no longer lists it. */
const platformChoices = computed(() => {
  const platforms = detail.value?.game.platforms ?? [];
  const own = entry.value?.platform;
  return own && !platforms.some(({ id: known }) => known === own.id)
    ? [...platforms, own]
    : platforms;
});

/** Shows the new ownership or platform immediately and restores the previous one on failure. */
async function changeOwnership(change: { ownership: Ownership } | { platformId: string | null }) {
  const before = entry.value;
  if (!before || entryBusy.value) {
    return;
  }
  entry.value =
    "ownership" in change
      ? { ...before, ...change }
      : {
          ...before,
          platform: platformChoices.value.find((item) => item.id === change.platformId) ?? null,
        };
  if (await writePersonal(change)) {
    notify.success(
      `${quotedTitle()}: ${"ownership" in change ? ownershipLabels[change.ownership] : platformLabel(entry.value)} gespeichert.`,
      toastKey,
    );
    return;
  }
  // Restore only these two; a status changed meanwhile stays.
  entry.value = { ...entry.value, ownership: before.ownership, platform: before.platform };
  notify.error(
    `${quotedTitle()}: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.`,
    toastKey,
  );
}

async function toggleFavorite() {
  const favorite = !entry.value?.favorite;
  if (await writePersonal({ favorite })) {
    notify.success(
      favorite
        ? `${quotedTitle()} als Favorit gespeichert.`
        : `${quotedTitle()} aus Favoriten entfernt.`,
      toastKey,
    );
  } else {
    notify.error(
      "Der Favorit konnte nicht gespeichert werden. Bitte versuche es erneut.",
      toastKey,
    );
  }
}

async function rate(rating: number | null) {
  reviewError.value = "";
  const saved = await writePersonal({ rating });
  if (saved) {
    // The finished game shows its rating in the timeline.
    void timeline.refresh();
    notify.success(rating === null ? "Bewertung entfernt." : "Bewertung gespeichert.", toastKey);
  } else {
    reviewError.value = "Die Bewertung konnte nicht gespeichert werden. Bitte versuche es erneut.";
  }
}

async function saveNote(note: string | null) {
  reviewError.value = "";
  const saved = await writePersonal({ note });
  if (saved) {
    notify.success(note === null ? "Notiz gelöscht." : "Notiz gespeichert.", toastKey);
  } else {
    reviewError.value = "Die Notiz konnte nicht gespeichert werden. Bitte versuche es erneut.";
  }
}

const statusSaving = ref(false);
const removeTarget = ref<LibraryEntryView | null>(null);
const removing = ref(false);
const removeButton = useTemplateRef<HTMLButtonElement>("removeButton");
const titleHeading = useTemplateRef<HTMLHeadingElement>("titleHeading");
const entryBusy = computed(() => statusSaving.value || removing.value || personalSaving.value);

/** Shows the new status immediately and restores the previous one if the write fails. */
async function changeStatus(status: PlayStatus) {
  const before = entry.value;
  if (!before || before.status === status || statusSaving.value || removing.value) {
    return;
  }
  statusSaving.value = true;
  entry.value = { ...before, status };
  try {
    await saveStatus(id, status);
    void timeline.refresh();
    notify.success(`${quotedTitle()}: ${statusLabels[status]} gespeichert.`, toastKey);
  } catch {
    // Restore only the status; personal data saved meanwhile stays.
    if (entry.value) {
      entry.value = { ...entry.value, status: before.status };
    }
    notify.error(
      `${quotedTitle()}: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.`,
      toastKey,
    );
  } finally {
    statusSaving.value = false;
  }
}

function cancelRemove() {
  removeTarget.value = null;
  removeButton.value?.focus();
}

async function remove() {
  removeTarget.value = null;
  // A pending personal-data write would recreate the entry after the DELETE.
  if (!entry.value || entryBusy.value) {
    return;
  }
  removing.value = true;
  try {
    await $fetch<null>(`/api/library/${id}`, { method: "DELETE" });
    knownEntries.value[id] = false;
    knownFavorites.value[id] = false;
    reviewError.value = "";
    notify.success(`${quotedTitle()} wurde entfernt.`, toastKey);
    entry.value = null;
    await nextTick();
    titleHeading.value?.focus({ preventScroll: true });
  } catch {
    notify.error(
      `${quotedTitle()}: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.`,
      toastKey,
    );
    await nextTick();
    removeButton.value?.focus();
  } finally {
    removing.value = false;
  }
}

async function addToLibrary() {
  if (saving.value || entry.value || !detail.value?.game.isActive) {
    return;
  }
  saving.value = true;
  saveError.value = "";
  try {
    entry.value = await $fetch<LibraryEntryView>("/api/library", {
      method: "POST",
      body: { gameId: id, ownership: ownership.value, platformId: platformId.value || null },
    });
    knownEntries.value[id] = true;
    track("game_added", { source: "form" });
    notify.success(`${quotedTitle()} wurde zur Bibliothek hinzugefügt.`, toastKey);
  } catch {
    saveError.value = "Das Spiel konnte nicht hinzugefügt werden. Bitte versuche es erneut.";
  } finally {
    saving.value = false;
  }
}

useCommands(() => {
  if (!canWritePersonal.value || entryBusy.value || saving.value) {
    return [];
  }
  const current = entry.value;
  const statuses = Object.entries(statusLabels) as [PlayStatus, string][];
  return [
    {
      id: "favorite",
      label: current?.favorite ? "Aus Favoriten entfernen" : "Als Favorit markieren",
      group: "Auf dieser Seite",
      // Marking a game outside the library also adds it, which a stray key must not do.
      hotkey: current ? "F" : undefined,
      run: toggleFavorite,
    },
    // The digit is the position of the status in the picker.
    ...statuses
      .map(([status, label], index): Command => ({
        id: `status-${status}`,
        label: `Status: ${label}`,
        group: "Auf dieser Seite",
        hotkey: ["S", `${index + 1}`] as Command["hotkey"],
        run: () => changeStatus(status),
      }))
      .filter(({ id }) => current && id !== `status-${current.status}`),
  ];
});
</script>

<template>
  <section>
    <PageBackground
      :loading="!shown && !error"
      :src="shown?.coverUrl"
      :backdrop="detail?.backdropUrl"
    />
    <NuxtLink
      :to="backTarget"
      class="inline-flex min-h-11 items-center text-sm text-stage-foreground"
      :class="error ? 'mb-4' : 'mb-(--backdrop-gap)'"
      @click.capture="goBack($event)"
      >{{ backLabel }}</NuxtLink
    >
    <header
      v-if="shown"
      class="grid grid-cols-[clamp(min(7rem,32vw),21vw,15rem)_minmax(0,1fr)] items-end gap-x-[clamp(1.125rem,4.4vw,3.5rem)] gap-y-6"
    >
      <GameCover :src="shown.coverUrl" :title="shown.title" variant="hero" :travels="id" />
      <div class="grid justify-items-start gap-3">
        <NuxtLink
          v-if="detail?.game.parent"
          class="text-sm"
          :to="{
            path: `/games/${detail.game.parent.id}`,
            query: { query: route.query.query, returnTo: returnTo ?? undefined },
          }"
          >Hauptspiel: {{ detail.game.parent.title }}</NuxtLink
        >
        <h1
          ref="titleHeading"
          class="text-[clamp(1.75rem,6.2vw,5.25rem)] leading-[0.94] tracking-[-0.055em] wrap-anywhere focus:outline-none"
          tabindex="-1"
        >
          {{ shown.title }}
        </h1>
        <p v-if="detail" class="leading-snug text-stage-foreground">
          {{
            entry
              ? `${ownershipLabels[entry.ownership]} · ${entry.platform?.name ?? "Ohne Plattformzuordnung"}`
              : detail.game.platforms.map((platform) => platform.name).join(" · ") ||
                "Keine Plattformangabe"
          }}
        </p>
        <p v-if="detail?.game.release" class="leading-snug text-stage-foreground">
          {{ releaseText(detail.game.release, now ?? new Date()) }}
        </p>
        <p v-if="entry?.rating" class="text-note/snug font-medium">
          {{ entry.rating }}, {{ ratingWords[entry.rating] }}
        </p>
      </div>
    </header>
    <output v-if="!detail && (status === 'idle' || status === 'pending')" class="state-message">
      Spieldetails werden geladen …
    </output>
    <div v-else-if="error" role="alert" class="state-message">
      <h1 class="text-foreground">
        {{ error.statusCode === 404 ? "Spiel nicht gefunden" : "Spieldetails nicht verfügbar" }}
      </h1>
      <p>
        {{
          error.statusCode === 404
            ? "Dieses Spiel ist im Katalog nicht vorhanden."
            : "Der Katalog ist gerade nicht erreichbar. Bitte versuche es erneut."
        }}
      </p>
      <button v-if="error.statusCode !== 404" type="button" class="mt-4" @click="refresh()">
        Erneut versuchen
      </button>
    </div>
    <template v-else-if="detail">
      <p v-if="!detail.game.isActive" class="notice mt-6">
        Dieses Spiel ist im Katalog nicht mehr aktiv und kann nicht hinzugefügt werden.
      </p>
      <div v-if="canWritePersonal" class="mt-8 flex flex-wrap items-center gap-3">
        <StatusPicker
          v-if="entry"
          :status="entry.status"
          :disabled="statusSaving || removing"
          @change="changeStatus($event)"
        />
        <FavoriteButton
          class="button-secondary inline-flex items-center gap-2"
          :active="!!entry?.favorite"
          :title="detail.game.title"
          label="Favorit"
          :disabled="entryBusy || saving"
          @toggle="toggleFavorite()"
        />
        <LogPlayed
          v-if="entry?.status === 'playing'"
          :entry="entry"
          :disabled="timeline.saving.value || entryBusy"
          :log="timeline.log"
        />
        <p v-if="!entry" class="basis-full text-compact text-muted-foreground">
          Favorit, Bewertung und Notiz fügen das Spiel als Wunschliste im Backlog zu deiner
          Bibliothek hinzu.
        </p>
      </div>
      <OwnershipFields
        v-if="entry"
        class="mt-5 max-w-lg"
        :ownership="entry.ownership"
        :platform-id="entry.platform?.id ?? ''"
        :platforms="platformChoices"
        :disabled="entryBusy"
        @ownership="changeOwnership({ ownership: $event })"
        @platform="changeOwnership({ platformId: $event || null })"
      />
      <div class="mt-12 grid grid-cols-2 items-start gap-x-14 gap-y-12 max-stage:grid-cols-1">
        <template v-if="entry">
          <div v-if="timeline.failed.value" role="alert">
            <h2>Verlauf</h2>
            <p class="mt-1 mb-3 text-muted-foreground">Der Verlauf konnte nicht geladen werden.</p>
            <button type="button" class="button-secondary" @click="timeline.refresh()">
              Erneut versuchen
            </button>
          </div>
          <GameTimeline
            v-else-if="timeline.events.value && now"
            :entry="entry"
            :events="timeline.events.value"
            :now="now"
            @remove="timeline.remove($event)"
          />
          <output v-else class="text-muted-foreground">Verlauf wird geladen …</output>
        </template>
        <form
          v-else-if="detail.game.isActive"
          class="*:not-first:mt-5"
          @submit.prevent="addToLibrary()"
        >
          <h2>Zu deiner Bibliothek hinzufügen</h2>
          <OwnershipFields
            :ownership="ownership"
            :platform-id="platformId"
            :platforms="detail.game.platforms"
            :disabled="saving"
            @ownership="ownership = $event"
            @platform="platformId = $event"
          />
          <button type="submit" class="max-phone:w-full" :disabled="saving">
            {{ saving ? "Wird hinzugefügt …" : "Zur Bibliothek hinzufügen" }}
          </button>
          <p v-if="saveError" role="alert" class="text-destructive">{{ saveError }}</p>
        </form>
        <PersonalReview
          v-if="canWritePersonal"
          ref="review"
          :key="reviewKey"
          :rating="entry?.rating ?? null"
          :note="entry?.note ?? null"
          :disabled="entryBusy || saving"
          :error="reviewError"
          @rate="rate($event)"
          @note="saveNote($event)"
        />
      </div>
      <RelatedGames :groups="detail.children" :return-to="returnTo ?? undefined" />
      <button
        v-if="entry"
        ref="removeButton"
        type="button"
        class="button-ghost mt-12 -ml-4 text-destructive"
        :disabled="entryBusy"
        @click="removeTarget = entry"
      >
        {{ removing ? "Wird entfernt …" : "Aus Bibliothek entfernen" }}
      </button>
    </template>
    <RemoveGameDialog :entry="removeTarget" @cancel="cancelRemove()" @confirm="remove()" />
    <UnsavedNoteDialog :open="asking" @stay="settle(false)" @leave="discard()" />
  </section>
</template>
