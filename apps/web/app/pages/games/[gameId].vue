<script setup lang="ts">
import type { GameDetailView } from "#shared/catalog";
import {
  libraryReturnPath,
  statusLabels,
  type LibraryEntryView,
  type LibraryPatch,
  type Ownership,
  type PlayStatus,
} from "#shared/library";
definePageMeta({ middleware: "auth", key: (route) => route.params.gameId as string });
const route = useRoute();
const returnTo = computed(() => libraryReturnPath(route.query.returnTo));
const backLabel = computed(() => {
  if (!returnTo.value) {
    return "Zurück zur Suche";
  }
  if (returnTo.value.startsWith("/next-game")) {
    return "Zurück zur Spielauswahl";
  }
  return returnTo.value.startsWith("/library") ? "Zurück zur Bibliothek" : "Zurück zum Dashboard";
});
const id = route.params.gameId as string;
const { data: detail, status, error, refresh } = useLazyFetch<GameDetailView>(`/api/games/${id}`);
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
const knownEntries = useKnownEntries();
const ownership = ref<Ownership>("owned");
const platformId = ref<string | null>(null);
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
    }
  },
  { immediate: true },
);
const review = useTemplateRef<{ dirty: boolean }>("review");
const { userId } = useAuth();
// Signing out must always leave the page.
const { asking, settle } = useLeaveGuard(() => !!userId.value && !!review.value?.dirty);
useHead({ title: () => `${detail.value?.game.title ?? "Spieldetails"} · Unplayd` });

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

/** The game's platforms, and the entry's own if the catalog no longer lists it. */
const platformOptions = computed(() => {
  const platforms = detail.value?.game.platforms ?? [];
  const own = entry.value?.platform;
  return own && !platforms.some((platform) => platform.id === own.id)
    ? [...platforms, own]
    : platforms;
});

/** Shows the new ownership or platform immediately and restores the previous one on failure. */
async function changeCopy(change: Pick<LibraryPatch, "ownership" | "platformId">) {
  const before = entry.value;
  if (!before || entryBusy.value) {
    return;
  }
  entry.value = {
    ...before,
    ownership: change.ownership ?? before.ownership,
    platform:
      change.platformId === undefined
        ? before.platform
        : (platformOptions.value.find((platform) => platform.id === change.platformId) ?? null),
  };
  if (await writePersonal(change)) {
    notify.success(change.ownership ? "Besitz gespeichert." : "Plattform gespeichert.", toastKey);
    return;
  }
  // Restore only these fields; a status saved meanwhile stays.
  if (entry.value) {
    entry.value = { ...entry.value, ownership: before.ownership, platform: before.platform };
  }
  notify.error(
    `${quotedTitle()}: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.`,
    toastKey,
  );
}

const statusSaving = ref(false);
const removeTarget = ref<LibraryEntryView | null>(null);
const removing = ref(false);
const statusSelect = useTemplateRef<HTMLSelectElement>("statusSelect");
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

async function complete() {
  await changeStatus("completed");
  // The quick action disappears once the game is completed, so focus moves to the status.
  await nextTick();
  if (!document.activeElement || document.activeElement === document.body) {
    statusSelect.value?.focus();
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
      body: { gameId: id, ownership: ownership.value, platformId: platformId.value },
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
</script>

<template>
  <section>
    <NuxtLink
      :to="returnTo ?? { path: '/', query: { query: route.query.query } }"
      class="mb-8 inline-block text-sm"
      >{{ backLabel }}</NuxtLink
    >
    <output v-if="status === 'pending'" class="state-message">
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
      <div
        class="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-x-12 gap-y-4 max-phone:grid-cols-1 max-phone:gap-7"
      >
        <header
          class="contents max-phone:grid max-phone:grid-cols-[28%_minmax(0,1fr)] max-phone:gap-4"
        >
          <div class="row-span-2 row-start-1">
            <GameCover :src="detail.game.coverUrl" :title="detail.game.title" />
          </div>
          <div class="*:not-first:mt-3">
            <NuxtLink
              v-if="detail.game.parent"
              :to="{
                path: `/games/${detail.game.parent.id}`,
                query: { query: route.query.query, returnTo: returnTo ?? undefined },
              }"
              >Hauptspiel: {{ detail.game.parent.title }}</NuxtLink
            >
            <h1 ref="titleHeading" class="wrap-anywhere max-phone:text-xl" tabindex="-1">
              {{ detail.game.title }}
            </h1>
            <p class="text-md leading-[1.7] text-muted-foreground">
              {{
                detail.game.platforms.map((platform) => platform.name).join(" · ") ||
                "Keine Plattformangabe"
              }}
            </p>
            <p v-if="!detail.game.isActive" class="notice">
              Dieses Spiel ist im Katalog nicht mehr aktiv und kann nicht hinzugefügt werden.
            </p>
            <div v-if="canWritePersonal" class="mb-4">
              <FavoriteButton
                class="button-secondary inline-flex items-center gap-2"
                :active="!!entry?.favorite"
                :title="detail.game.title"
                label="Favorit"
                :disabled="entryBusy || saving"
                @toggle="toggleFavorite()"
              />
              <p v-if="!entry" class="mt-[0.4rem] text-compact text-muted-foreground">
                Fügt das Spiel als Wunschliste im Backlog zu deiner Bibliothek hinzu.
              </p>
            </div>
          </div>
        </header>
        <div class="col-start-2 min-w-0 *:not-first:mt-6 max-phone:col-start-1">
          <div v-if="entry" class="notice" :aria-busy="statusSaving || removing">
            <h2 class="mb-[0.4rem] text-primary">In deiner Bibliothek</h2>
            <div
              class="mt-4 grid max-w-lg grid-cols-2 gap-3 max-phone:grid-cols-1 [&_label]:mb-[0.4rem] [&_label]:text-compact"
            >
              <OwnershipFields
                :ownership="entry.ownership"
                :platform-id="entry.platform?.id ?? null"
                :platforms="platformOptions"
                :disabled="entryBusy"
                @update:ownership="changeCopy({ ownership: $event })"
                @update:platform-id="changeCopy({ platformId: $event })"
              />
            </div>
            <div class="mt-4 flex flex-wrap items-end gap-3">
              <div class="max-w-64 grow basis-48 max-phone:max-w-none max-phone:basis-full">
                <label class="mb-[0.4rem] text-compact" for="entry-status">Spielstatus</label>
                <div class="relative">
                  <select
                    id="entry-status"
                    ref="statusSelect"
                    class="appearance-none pr-[1.8rem]"
                    :value="entry.status"
                    :disabled="statusSaving || removing"
                    @change="changeStatus(($event.target as HTMLSelectElement).value as PlayStatus)"
                  >
                    <option v-for="(label, value) in statusLabels" :key="value" :value="value">
                      {{ label }}
                    </option>
                  </select>
                  <svg
                    class="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.7"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m7 10 5 5 5-5" />
                  </svg>
                </div>
              </div>
              <CompleteButton
                v-if="entry.status !== 'completed'"
                class="flex-none max-phone:flex-auto"
                :title="detail.game.title"
                label="Abschließen"
                :disabled="statusSaving || removing"
                @complete="complete()"
              />
              <button
                ref="removeButton"
                type="button"
                class="button-secondary flex-none max-phone:flex-auto"
                :disabled="entryBusy"
                @click="removeTarget = entry"
              >
                {{ removing ? "Wird entfernt …" : "Aus Bibliothek entfernen" }}
              </button>
            </div>
          </div>
          <form
            v-else-if="detail.game.isActive"
            class="max-w-lg border-t pt-6 *:not-first:mt-5"
            @submit.prevent="addToLibrary()"
          >
            <h2>Zu deiner Bibliothek hinzufügen</h2>
            <OwnershipFields
              v-model:ownership="ownership"
              v-model:platform-id="platformId"
              :platforms="detail.game.platforms"
              :disabled="saving"
            />
            <button type="submit" class="max-phone:w-full" :disabled="saving">
              {{ saving ? "Wird hinzugefügt …" : "Zur Bibliothek hinzufügen" }}
            </button>
          </form>
          <p v-if="saveError" role="alert" class="text-destructive">{{ saveError }}</p>
          <PersonalReview
            v-if="canWritePersonal"
            ref="review"
            :rating="entry?.rating ?? null"
            :note="entry?.note ?? null"
            :disabled="entryBusy || saving"
            :error="reviewError"
            @rate="rate($event)"
            @note="saveNote($event)"
          />
          <p v-if="canWritePersonal && !entry" class="text-muted-foreground">
            Bewertung und Notiz fügen das Spiel als Wunschliste im Backlog hinzu.
          </p>
        </div>
      </div>
      <RelatedGames :groups="detail.children" :return-to="returnTo ?? undefined" />
    </template>
    <RemoveGameDialog :entry="removeTarget" @cancel="cancelRemove()" @confirm="remove()" />
    <UnsavedNoteDialog :open="asking" @stay="settle(false)" @leave="settle(true)" />
  </section>
</template>
