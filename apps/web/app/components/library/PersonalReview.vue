<script setup lang="ts">
import { noteMaxLength, ratingWords } from "#shared/library";
const props = defineProps<{
  rating: number | null;
  note: string | null;
  disabled?: boolean;
  error?: string;
}>();
/** `null` removes the rating or note. */
const emit = defineEmits<{ rate: [value: number | null]; note: [text: string | null] }>();
const selected = ref(props.rating);
// Show the saved rating again once a write settles, including after a failed write.
watch([() => props.rating, () => props.disabled], ([rating, disabled]) => {
  if (!disabled) {
    selected.value = rating;
  }
});
const draft = ref(props.note ?? "");
// A saved note replaces the draft; unsaved edits survive other updates such as a new rating.
watch(
  () => props.note,
  (note) => {
    draft.value = note ?? "";
  },
);
// Counts code points like the user service; the textarea's maxlength would count UTF-16 units.
const length = computed(() => [...draft.value].length);
const tooLong = computed(() => length.value > noteMaxLength);
const savable = computed(
  () => !tooLong.value && draft.value.trim() !== "" && draft.value !== props.note,
);
/** Whether leaving now would lose edits to the note. */
const dirty = computed(() => draft.value.trim() !== (props.note ?? "").trim());
defineExpose({ dirty });
const formatter = new Intl.NumberFormat("de-DE");

function rate(value: number | null) {
  if (!props.disabled) {
    selected.value = value;
    emit("rate", value);
  }
}
function save() {
  if (!props.disabled && savable.value) {
    emit("note", draft.value);
  }
}
</script>

<template>
  <section class="*:not-first:mt-5" aria-labelledby="personal-review-title">
    <h2 id="personal-review-title">Deine Bewertung</h2>
    <div>
      <fieldset
        class="segments grid w-full grid-cols-10 max-phone:grid-cols-5"
        aria-label="Bewertung"
      >
        <button
          v-for="value in 10"
          :key="value"
          type="button"
          class="px-0"
          :aria-pressed="selected === value"
          :aria-disabled="disabled"
          :aria-label="`${value} von 10, ${ratingWords[value]}`"
          @click="rate(value)"
        >
          {{ value }}
        </button>
      </fieldset>
      <p class="mt-2 flex min-h-11 items-center gap-4">
        <strong v-if="selected" class="text-lg">{{ ratingWords[selected] }}</strong>
        <span v-else class="text-sm text-muted-foreground">Noch keine Bewertung</span>
        <button
          v-if="selected"
          type="button"
          class="button-link text-muted-foreground"
          :aria-disabled="disabled"
          @click="rate(null)"
        >
          Bewertung entfernen
        </button>
      </p>
    </div>
    <form @submit.prevent="save()">
      <label for="note">Persönliche Notiz</label>
      <textarea
        id="note"
        v-model="draft"
        class="block resize-y leading-normal"
        rows="5"
        :disabled="disabled"
        :aria-invalid="tooLong"
        aria-describedby="note-length"
      />
      <p
        id="note-length"
        class="mt-[0.4rem] text-compact"
        :class="tooLong ? 'text-destructive' : 'text-muted-foreground'"
      >
        {{ formatter.format(length) }} / {{ formatter.format(noteMaxLength) }} Zeichen
      </p>
      <div class="mt-3 flex flex-wrap gap-3 max-phone:*:w-full">
        <button type="submit" :disabled="disabled || !savable">Notiz speichern</button>
        <button
          v-if="note"
          type="button"
          class="button-secondary"
          :disabled="disabled"
          @click="emit('note', null)"
        >
          Notiz löschen
        </button>
      </div>
    </form>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
  </section>
</template>
