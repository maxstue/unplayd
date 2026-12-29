<script setup lang="ts">
import { gameCount, type ListGroup, type SharedListView } from "#shared/lists";
/** A list as everyone sees it who has its link, also without an account. */
const route = useRoute();
const path = `/shared/${route.params.shareId as string}`;
const { isSignedIn } = useAuth();
// Loads on the server, unlike other pages: messengers read the preview of a link from the HTML.
const {
  data: list,
  error,
  refresh,
} = await useFetch<SharedListView>(`/api/shared-lists/${route.params.shareId as string}`, {
  retry: 0,
});
useReturn(() => refresh());
const missing = computed(() => [400, 404].includes(error.value?.statusCode ?? 0));
const requestEvent = useRequestEvent();
if (requestEvent && error.value) {
  setResponseStatus(requestEvent, missing.value ? 404 : 503);
}
const description = () =>
  list.value ? (list.value.description ?? gameCount(list.value.items.length)) : undefined;
useSeoMeta({
  title: () => `${list.value?.name ?? "Geteilte Liste"} · Unplayd`,
  description,
  robots: "noindex",
  ogSiteName: "Unplayd",
  ogTitle: () => list.value?.name,
  ogDescription: description,
  ogImage: () => list.value?.items.find(({ game }) => game.coverUrl)?.game.coverUrl,
});
const group = ref<ListGroup | null>(null);
</script>

<template>
  <section>
    <PageBackground :src="list?.items[0]?.game.coverUrl" />
    <div v-if="!list" role="alert" class="state-message">
      <h1 class="text-foreground">
        {{ missing ? "Diese Liste wird nicht geteilt" : "Liste nicht verfügbar" }}
      </h1>
      <p class="mt-2">
        {{
          missing
            ? "Der Link stimmt nicht, oder die Liste ist inzwischen wieder privat."
            : "Die Liste konnte nicht geladen werden. Bitte versuche es erneut."
        }}
      </p>
      <button v-if="!missing" type="button" class="mt-4" @click="refresh()">
        Erneut versuchen
      </button>
    </div>
    <template v-else>
      <div class="mt-4 mb-8">
        <ListHeader :list="list" />
        <NuxtLink
          v-if="list.ownListId"
          :to="`/lists/${list.ownListId}`"
          class="button button-secondary mt-6 inline-flex items-center gap-2"
          ><AppIcon name="edit" />Liste bearbeiten</NuxtLink
        >
      </div>
      <p v-if="!list.items.length" class="state-message">Auf dieser Liste steht noch nichts.</p>
      <div v-else class="list-layout">
        <ListStats v-if="isSignedIn" v-model:group="group" :items="list.items" :return-to="path" />
        <aside v-else class="notice">
          <h2 class="text-lg">Wie viele kennst du?</h2>
          <p class="mt-1 mb-4 text-sm/relaxed text-muted-foreground">
            Mit einem Konto siehst du, welche Spiele dieser Liste du abgeschlossen hast und welche
            dir noch fehlen.
          </p>
          <NuxtLink
            :to="{ path: '/sign-in', query: { returnTo: path } }"
            class="button inline-block"
            >Anmelden</NuxtLink
          >
        </aside>
        <ListGames
          :items="list.items"
          :ranked="list.ranked"
          :group="group"
          :return-to="isSignedIn ? path : undefined"
          :personal="isSignedIn"
        />
      </div>
    </template>
  </section>
</template>
