<script setup lang="ts">
import { useClerk, useSession, useUser } from "@clerk/nuxt/composables";
import type { LibraryOverview } from "#shared/library";
definePageMeta({ middleware: "auth" });
useHead({ title: "Konto · Unplayd" });
const clerk = useClerk();
const { session } = useSession();
const { user } = useUser();
const notify = useNotify();
const { track } = useAnalytics();
const { data: overview } = useLazyFetch<LibraryOverview>("/api/library/overview");
const { pending, failure, ready, changePassword, deleteAccount } = useAccount(
  { clerk, session, user },
  () => $fetch<null>("/api/account", { method: "DELETE" }),
);
const email = computed(() => user.value?.primaryEmailAddress?.emailAddress);
const total = computed(() => overview.value?.total ?? 0);

const currentPassword = ref("");
const newPassword = ref("");
const editing = ref(false);
const editButton = ref<HTMLButtonElement>();
const passwordForm = ref<HTMLFormElement>();
function focusCurrentPassword() {
  passwordForm.value?.querySelector<HTMLInputElement>("#current-password")?.focus();
}
async function togglePassword(open: boolean) {
  editing.value = open;
  currentPassword.value = "";
  newPassword.value = "";
  failure.value = undefined;
  await nextTick();
  if (open) {
    focusCurrentPassword();
  } else {
    editButton.value?.focus();
  }
}
async function savePassword() {
  if (await changePassword(currentPassword.value, newPassword.value)) {
    notify.success("Passwort geändert. Andere Geräte wurden abgemeldet.");
    await togglePassword(false);
  } else if (failure.value) {
    notify.error(failure.value.message);
    currentPassword.value = "";
    await nextTick();
    focusCurrentPassword();
  }
}

const deletePassword = ref("");
const deleteDialog = ref<HTMLDialogElement>();
function openDelete() {
  failure.value = undefined;
  deleteDialog.value?.showModal();
}
function closeDelete() {
  if (!pending.value) {
    deletePassword.value = "";
    deleteDialog.value?.close();
  }
}
async function confirmDelete() {
  if (await deleteAccount(deletePassword.value)) {
    track("account_deleted", {});
    notify.success("Dein Konto und deine Daten wurden gelöscht.");
  }
  deletePassword.value = "";
}
</script>

<template>
  <div class="account-view">
    <h1>Konto</h1>
    <div class="account-rows">
      <section class="account-row" aria-labelledby="account-email">
        <div>
          <h2 id="account-email">Angemeldet als</h2>
          <p class="muted">{{ email ?? "Wird geladen …" }}</p>
        </div>
        <button
          type="button"
          class="secondary"
          :disabled="!clerk"
          @click="clerk?.signOut({ redirectUrl: '/' })"
        >
          Abmelden
        </button>
      </section>
      <section class="account-row" aria-labelledby="account-password">
        <div>
          <h2 id="account-password">Passwort</h2>
          <p class="muted">Nach dem Ändern bist du auf allen anderen Geräten abgemeldet.</p>
        </div>
        <button
          v-if="!editing"
          ref="editButton"
          type="button"
          class="secondary"
          aria-label="Passwort ändern"
          @click="togglePassword(true)"
        >
          Ändern
        </button>
        <form
          v-else
          ref="passwordForm"
          class="account-form"
          :aria-busy="pending === 'password'"
          @submit.prevent="savePassword()"
        >
          <!-- Tells password managers which login the new password belongs to. -->
          <div hidden>
            <label for="account-username">E-Mail-Adresse</label>
            <input
              id="account-username"
              type="text"
              autocomplete="username"
              :value="email"
              readonly
            />
          </div>
          <PasswordField
            id="current-password"
            v-model="currentPassword"
            label="Aktuelles Passwort"
            :disabled="!!pending"
          />
          <PasswordField
            id="new-password"
            v-model="newPassword"
            label="Neues Passwort"
            is-new
            :disabled="!!pending"
          />
          <div class="dialog-actions">
            <button
              type="button"
              class="secondary"
              :disabled="!!pending"
              @click="togglePassword(false)"
            >
              Abbrechen
            </button>
            <button type="submit" :disabled="!ready">
              {{ pending === "password" ? "Wird gespeichert …" : "Speichern" }}
            </button>
          </div>
        </form>
      </section>
    </div>
    <section class="account-row account-row-delete" aria-labelledby="account-delete">
      <div>
        <h2 id="account-delete">Konto löschen</h2>
        <p class="muted">Entfernt deine Anmeldung und deine gesamte Bibliothek.</p>
      </div>
      <button
        type="button"
        class="secondary account-danger"
        aria-label="Konto löschen"
        @click="openDelete()"
      >
        Löschen
      </button>
    </section>
    <dialog
      ref="deleteDialog"
      class="remove-dialog"
      aria-labelledby="delete-title"
      aria-describedby="delete-description"
      @cancel.prevent="closeDelete()"
      @keydown.esc.prevent="closeDelete()"
      @click="$event.target === deleteDialog && closeDelete()"
    >
      <form
        class="remove-dialog-content account-delete-form"
        :aria-busy="pending === 'delete'"
        @submit.prevent="confirmDelete()"
      >
        <h2 id="delete-title">Konto endgültig löschen?</h2>
        <p id="delete-description" class="muted">
          <template v-if="total"
            >{{ total === 1 ? "Dein Spiel" : `Deine ${total} Spiele` }} mit allen Bewertungen und
            Notizen gehen</template
          ><template v-else>Dein Konto geht</template>
          unwiderruflich verloren.
        </p>
        <PasswordField
          id="delete-password"
          v-model="deletePassword"
          label="Zur Bestätigung dein Passwort"
          :disabled="!!pending"
        />
        <!-- Not a toast: the modal dialog covers them. -->
        <p v-if="failure?.action === 'delete'" role="alert" class="error-message">
          {{ failure.message }}
        </p>
        <div class="dialog-actions">
          <button type="button" class="secondary" :disabled="!!pending" @click="closeDelete()">
            Abbrechen
          </button>
          <button type="submit" class="danger" :disabled="!ready">
            {{ pending === "delete" ? "Wird gelöscht …" : "Endgültig löschen" }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
