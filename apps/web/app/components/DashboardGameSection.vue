<script setup lang="ts">
import {
  platformLabel,
  type LibraryEntryView,
  type LibraryPageView,
  type PlayStatus,
} from "#shared/library";
defineProps<{
  title: string;
  subtitle?: string;
  page: LibraryPageView | null | undefined;
  pending: boolean;
  failed: boolean;
  status: PlayStatus;
  compact?: boolean;
  /** Disables quick actions, e.g. while another change is saved. */
  busy?: boolean;
  /** The game whose change is being saved. */
  saving?: string | null;
}>();
const emit = defineEmits<{ retry: []; complete: [entry: LibraryEntryView] }>();
const heading = useTemplateRef<HTMLHeadingElement>("heading");
async function complete(entry: LibraryEntryView) {
  emit("complete", entry);
  // The optimistic change removes the quick action, so focus returns to the section.
  await nextTick();
  if (!document.activeElement || document.activeElement === document.body) {
    heading.value?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <section class="panel" :aria-labelledby="`section-${status}`">
    <div class="mb-3.5 flex flex-wrap items-center justify-between gap-4 max-phone:gap-[0.65rem]">
      <div>
        <h2
          :id="`section-${status}`"
          ref="heading"
          class="text-[1.0625rem] max-phone:text-base"
          tabindex="-1"
        >
          {{ title }}
        </h2>
        <p v-if="subtitle" class="mt-[0.3rem] text-compact text-muted-foreground">{{ subtitle }}</p>
      </div>
      <NuxtLink
        :to="{ path: '/library', query: { status } }"
        class="inline-flex items-center gap-2 text-compact no-underline max-phone:text-xs"
        >{{ compact ? "Alle aktiven Spiele" : "Backlog öffnen" }}
        <svg
          class="size-5 flex-none"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          aria-hidden="true"
        >
          <path d="M4 12h15m-6-6 6 6-6 6" /></svg
      ></NuxtLink>
    </div>
    <output v-if="pending" class="panel-state">Spiele werden geladen …</output>
    <div v-else-if="failed" class="panel-state" role="alert">
      <p>Diese Spiele konnten nicht geladen werden.</p>
      <button type="button" class="button-secondary mt-4 inline-block" @click="emit('retry')">
        Erneut versuchen
      </button>
    </div>
    <template v-else-if="page">
      <div v-if="!page.items.length" class="panel-state">
        <h3 class="mb-2 text-foreground">
          {{ compact ? "Bereit für die nächste Runde?" : "Platz für neue Entdeckungen" }}
        </h3>
        <p>
          {{
            compact
              ? "Wähle ein Spiel aus deinem Backlog und setze seinen Status auf „Spiele ich gerade“."
              : "Füge ein Spiel hinzu, das du als Nächstes spielen möchtest."
          }}
        </p>
        <NuxtLink
          :to="compact ? { path: '/library', query: { status: 'backlog' } } : '/'"
          class="button button-secondary mt-4 inline-block"
          >{{ compact ? "Zum Backlog" : "Spiele entdecken" }}</NuxtLink
        >
      </div>
      <ul
        v-else
        :class="
          compact
            ? undefined
            : 'grid grid-cols-6 gap-4 max-laptop:grid-cols-3 max-phone:gap-[0.65rem]'
        "
        :aria-busy="busy"
      >
        <li
          v-for="entry in page.items"
          :key="entry.gameId"
          class="group/host relative"
          :class="compact && 'flex items-center gap-2 not-first:border-t'"
          :aria-busy="saving === entry.gameId"
        >
          <NuxtLink
            :to="{ path: `/games/${entry.gameId}`, query: { returnTo: '/dashboard' } }"
            :class="
              compact
                ? 'group/row flex min-h-24 min-w-0 flex-1 items-center gap-3.5 py-[0.65rem] text-foreground no-underline'
                : 'block overflow-hidden rounded-lg border bg-background text-inherit no-underline max-laptop:grid max-laptop:grid-cols-[56px_minmax(0,1fr)] max-laptop:items-center max-phone:block'
            "
            ><GameCover
              :src="entry.game.coverUrl"
              :title="entry.game.title"
              :variant="compact ? 'row' : 'tile'" />
            <div class="min-w-0 flex-1" :class="!compact && 'p-[0.65rem] max-phone:p-2'">
              <h3
                class="wrap-anywhere"
                :class="
                  compact
                    ? 'text-sm group-hover/row:text-primary'
                    : 'text-compact max-phone:text-[0.7rem]'
                "
              >
                {{ entry.game.title }}
              </h3>
              <p
                class="mt-[0.35rem] text-xs text-muted-foreground"
                :class="!compact && 'max-phone:text-[0.65rem]'"
              >
                {{ platformLabel(entry) }}
              </p>
            </div>
            <template v-if="compact"
              ><span
                class="inline-flex items-center gap-[0.4rem] rounded-sm bg-primary/7 px-2 py-[0.3rem] text-2xs whitespace-nowrap text-primary max-laptop:hidden"
                ><span class="size-[5px] rounded-full bg-current" aria-hidden="true" /> Gerade
                aktiv</span
              ><span
                class="ml-auto inline-flex items-center gap-[0.4rem] text-xs text-primary max-laptop:gap-0 max-laptop:text-[0px]"
                >Spieldetails
                <svg
                  class="size-5 flex-none"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  aria-hidden="true"
                >
                  <path d="M4 12h15m-6-6 6 6-6 6" /></svg></span></template
          ></NuxtLink>
          <CompleteButton
            v-if="entry.status !== 'completed'"
            class="cover-action min-h-[34px] enabled:hover:text-primary enabled:hover:filter-none disabled:cursor-wait disabled:opacity-100 max-phone:min-h-10 max-phone:w-10 can-hover:group-[:not(:hover,:focus-within)]/host:opacity-0"
            :class="compact ? 'static flex-none' : 'top-[0.4rem] right-[0.4rem]'"
            :title="entry.game.title"
            :disabled="busy"
            @complete="complete(entry)"
          />
        </li>
      </ul>
    </template>
  </section>
</template>
