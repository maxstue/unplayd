<script setup lang="ts">
import { ratingWords } from "#shared/library";
import { listGroupLabels, listGroupOf } from "#shared/lists";
import type { GameListItem, ListGroup } from "#shared/lists";
/** The games of a list in order. The owner drags them by their handle or moves them with the arrow keys. */
const props = defineProps<{
  items: GameListItem[];
  ranked: boolean;
  /** Only the games of this group, in which nothing can be moved. */
  group?: ListGroup | null;
  editable?: boolean;
  /** Where a game's page leads back to; without it the reader cannot open games. */
  returnTo?: string;
  /** Shows where the games stand for the reader. */
  personal?: boolean;
}>();
const emit = defineEmits<{
  move: [from: number, to: number];
  edit: [item: GameListItem, index: number];
  remove: [item: GameListItem];
}>();
const NuxtLink = resolveComponent("NuxtLink");
const rows = computed(() =>
  props.items
    .map((item, index) => ({ item, index, status: listGroupOf(item) }))
    .filter(({ status }) => !props.group || status === props.group),
);
const movable = computed(() => props.editable && !props.group && props.items.length > 1);

const list = useTemplateRef<HTMLOListElement>("list");
const drag = ref<{ from: number; to: number }>();
/** The place each row shows at. While dragging only this changes, so the held handle stays in the page. */
function placeOf(index: number) {
  if (!drag.value) {
    return index;
  }
  const { from, to } = drag.value;
  if (index === from) {
    return to;
  }
  return index - Number(index > from) + Number(index - Number(index > from) >= to);
}
let pointerY = 0;
let frame = 0;
function follow() {
  if (!drag.value || !list.value) {
    return;
  }
  const { from } = drag.value;
  // Counts the other games whose middle is above the pointer.
  const to = [...list.value.children].filter((row, index) => {
    const { top, height } = row.getBoundingClientRect();
    return index !== from && top + height / 2 < pointerY;
  }).length;
  drag.value = { from, to };
  // Near an edge of the window the page scrolls along.
  const edge = 96;
  if (pointerY < edge) {
    window.scrollBy(0, -10);
  } else if (pointerY > window.innerHeight - edge) {
    window.scrollBy(0, 10);
  }
  frame = requestAnimationFrame(follow);
}
const track = (event: PointerEvent) => {
  pointerY = event.clientY;
};
function drop() {
  const dropped = drag.value;
  stop();
  if (dropped && dropped.from !== dropped.to) {
    emit("move", dropped.from, dropped.to);
  }
}
function stop() {
  cancelAnimationFrame(frame);
  drag.value = undefined;
  window.removeEventListener("pointermove", track);
  window.removeEventListener("pointerup", drop);
  window.removeEventListener("pointercancel", stop);
}
function grab(event: PointerEvent, index: number) {
  if (event.button !== 0 || drag.value) {
    return;
  }
  pointerY = event.clientY;
  drag.value = { from: index, to: index };
  window.addEventListener("pointermove", track);
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", stop);
  frame = requestAnimationFrame(follow);
}
onDeactivated(stop);
onBeforeUnmount(stop);
async function step(event: KeyboardEvent, from: number, to: number) {
  if (to < 0 || to >= props.items.length) {
    return;
  }
  const handle = event.currentTarget as HTMLElement;
  emit("move", from, to);
  // Moving the row in the page takes the focus away.
  await nextTick();
  handle.focus();
}
</script>

<template>
  <ol ref="list" class="flex flex-col">
    <li
      v-for="{ item, index, status } in rows"
      :key="item.game.id"
      class="hairline flex items-center gap-3 py-2.5"
      :class="{ 'relative z-1 rounded-sm bg-accent': drag?.from === index }"
      :style="drag && { order: placeOf(index) }"
      data-game
    >
      <button
        v-if="movable"
        type="button"
        class="grid w-8 flex-none cursor-grab touch-none place-items-center bg-transparent p-0 text-stage-foreground max-phone:-mr-2"
        :aria-label="`${item.game.title} verschieben, Position ${index + 1} von ${items.length}`"
        title="Ziehen oder mit den Pfeiltasten verschieben"
        @pointerdown="grab($event, index)"
        @keydown.up.prevent="step($event, index, index - 1)"
        @keydown.down.prevent="step($event, index, index + 1)"
      >
        <AppIcon name="grip" />
      </button>
      <span
        v-if="ranked"
        class="min-w-8 flex-none text-center text-xl font-strong tracking-tight tabular-nums"
        >{{ placeOf(index) + 1 }}</span
      >
      <component
        :is="returnTo ? NuxtLink : 'div'"
        v-bind="
          returnTo ? { to: { path: `/games/${item.game.id}`, query: { returnTo } } } : undefined
        "
        class="group/row flex min-w-0 flex-1 items-center gap-4 leading-snug text-foreground no-underline"
        draggable="false"
      >
        <span class="w-14 flex-none">
          <GameCover
            :src="item.game.coverUrl"
            :title="item.game.title"
            variant="row"
            :travels="returnTo && item.game.id"
          >
            <span
              v-if="personal && status === 'completed'"
              class="absolute right-1 bottom-1 grid size-5 place-items-center rounded-full bg-brand-fill text-brand-fill-foreground"
              ><AppIcon name="check" class="size-3.5"
            /></span>
          </GameCover>
        </span>
        <span class="grid min-w-0 gap-1">
          <strong
            class="font-medium wrap-anywhere underline-offset-3"
            :class="{ 'group-hover/row:underline': returnTo }"
            >{{ item.game.title }}</strong
          >
          <span v-if="item.note" class="text-sm wrap-anywhere whitespace-pre-line">{{
            item.note
          }}</span>
          <span v-if="personal" class="text-sm text-stage-foreground"
            >{{ listGroupLabels[status]
            }}<template v-if="item.libraryEntry?.rating">
              · {{ item.libraryEntry.rating }},
              {{ ratingWords[item.libraryEntry.rating] }}</template
            ></span
          >
        </span>
      </component>
      <template v-if="editable">
        <button
          type="button"
          class="button-ghost grid w-11 flex-none place-items-center px-0 text-stage-foreground"
          :aria-label="`Notiz und Position von ${item.game.title}`"
          @click="emit('edit', item, index)"
        >
          <AppIcon name="edit" />
        </button>
        <button
          type="button"
          class="button-ghost -ml-3 grid w-11 flex-none place-items-center px-0 text-stage-foreground hover:text-destructive"
          :aria-label="`${item.game.title} von der Liste nehmen`"
          @click="emit('remove', item)"
        >
          <AppIcon name="close" />
        </button>
      </template>
    </li>
  </ol>
</template>
