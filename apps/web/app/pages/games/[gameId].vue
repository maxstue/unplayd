<script setup lang="ts">
import type { GameDetailView } from "#shared/catalog";
import {
  libraryReturnPath,
  ownershipLabels,
  statusLabels,
  type LibraryEntryView,
  type LibraryPatch,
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
const ownership = ref<keyof typeof ownershipLabels>("owned");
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
    }
  },
  { immediate: true },
);
useHead({ title: () => `${detail.value?.game.title ?? "Spieldetails"} · Unplayd` });

/**
 * Writes favorite, rating or note. Without an entry, the first write adds the game to the wishlist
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
</script>

<template>
  <section>
    <NuxtLink
      :to="returnTo ?? { path: '/', query: { query: route.query.query } }"
      class="back-link"
      >{{ backLabel }}</NuxtLink
    >
    <output v-if="status === 'pending'" class="state-message">
      Spieldetails werden geladen …
    </output>
    <div v-else-if="error" role="alert" class="state-message">
      <h1>
        {{ error.statusCode === 404 ? "Spiel nicht gefunden" : "Spieldetails nicht verfügbar" }}
      </h1>
      <p>
        {{
          error.statusCode === 404
            ? "Dieses Spiel ist im Katalog nicht vorhanden."
            : "Der Katalog ist gerade nicht erreichbar. Bitte versuche es erneut."
        }}
      </p>
      <button v-if="error.statusCode !== 404" type="button" @click="refresh()">
        Erneut versuchen
      </button>
    </div>
    <template v-else-if="detail">
      <div class="detail-layout">
        <header class="detail-header">
          <div class="detail-cover">
            <GameCover :src="detail.game.coverUrl" :title="detail.game.title" />
          </div>
          <div class="detail-summary">
            <NuxtLink
              v-if="detail.game.parent"
              :to="{
                path: `/games/${detail.game.parent.id}`,
                query: { query: route.query.query, returnTo: returnTo ?? undefined },
              }"
              >Hauptspiel: {{ detail.game.parent.title }}</NuxtLink
            >
            <h1 ref="titleHeading" tabindex="-1">{{ detail.game.title }}</h1>
            <p class="platforms muted">
              {{
                detail.game.platforms.map((platform) => platform.name).join(" · ") ||
                "Keine Plattformangabe"
              }}
            </p>
            <p v-if="!detail.game.isActive" class="notice">
              Dieses Spiel ist im Katalog nicht mehr aktiv und kann nicht hinzugefügt werden.
            </p>
            <div v-if="canWritePersonal" class="favorite-action">
              <FavoriteButton
                :active="!!entry?.favorite"
                :title="detail.game.title"
                label="Favorit"
                :disabled="entryBusy || saving"
                @toggle="toggleFavorite()"
              />
              <p v-if="!entry" class="muted">
                Fügt das Spiel als Wunschliste im Backlog zu deiner Bibliothek hinzu.
              </p>
            </div>
          </div>
        </header>
        <div class="detail-main">
          <div v-if="entry" class="notice library-entry" :aria-busy="statusSaving || removing">
            <h2>In deiner Bibliothek</h2>
            <p>
              {{ ownershipLabels[entry.ownership] }} ·
              {{ entry.platform?.name ?? "Ohne Plattformzuordnung" }}
            </p>
            <div class="entry-actions">
              <div class="entry-status">
                <label for="entry-status">Spielstatus</label>
                <div class="library-status-control">
                  <select
                    id="entry-status"
                    ref="statusSelect"
                    :value="entry.status"
                    :disabled="statusSaving || removing"
                    @change="changeStatus(($event.target as HTMLSelectElement).value as PlayStatus)"
                  >
                    <option v-for="(label, value) in statusLabels" :key="value" :value="value">
                      {{ label }}
                    </option>
                  </select>
                  <svg
                    class="select-chevron"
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
                :title="detail.game.title"
                label="Abschließen"
                :disabled="statusSaving || removing"
                @complete="complete()"
              />
              <button
                ref="removeButton"
                type="button"
                class="secondary entry-remove"
                :disabled="entryBusy"
                @click="removeTarget = entry"
              >
                {{ removing ? "Wird entfernt …" : "Aus Bibliothek entfernen" }}
              </button>
            </div>
          </div>
          <form
            v-else-if="detail.game.isActive"
            class="library-form"
            @submit.prevent="addToLibrary()"
          >
            <h2>Zu deiner Bibliothek hinzufügen</h2>
            <div>
              <label for="ownership">Besitz</label
              ><select id="ownership" v-model="ownership" :disabled="saving">
                <option value="owned">In Besitz</option>
                <option value="wishlist">Wunschliste</option>
                <option value="subscription">Abonnement</option>
              </select>
            </div>
            <div>
              <label for="platform">Plattform</label
              ><select id="platform" v-model="platformId" :disabled="saving">
                <option value="">Keine Plattform auswählen</option>
                <option
                  v-for="platform in detail.game.platforms"
                  :key="platform.id"
                  :value="platform.id"
                >
                  {{ platform.name }}
                </option>
              </select>
            </div>
            <button type="submit" :disabled="saving">
              {{ saving ? "Wird hinzugefügt …" : "Zur Bibliothek hinzufügen" }}
            </button>
          </form>
          <p v-if="saveError" role="alert" class="error-message">{{ saveError }}</p>
          <PersonalReview
            v-if="canWritePersonal"
            :rating="entry?.rating ?? null"
            :note="entry?.note ?? null"
            :disabled="entryBusy || saving"
            :error="reviewError"
            @rate="rate($event)"
            @note="saveNote($event)"
          />
          <p v-if="canWritePersonal && !entry" class="muted">
            Bewertung und Notiz fügen das Spiel als Wunschliste im Backlog hinzu.
          </p>
        </div>
      </div>
      <RelatedGames :groups="detail.children" :return-to="returnTo ?? undefined" />
    </template>
    <RemoveGameDialog :entry="removeTarget" @cancel="cancelRemove()" @confirm="remove()" />
  </section>
</template>
