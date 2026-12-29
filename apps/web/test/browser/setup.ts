/// <reference types="vite-plus/client" />
import * as vue from "vue";
import { afterEach, vi } from "vite-plus/test";
import "../../app/assets/main.css";
import { useGameSearch } from "../../app/composables/useGameSearch";
import { useGameSuggestions } from "../../app/composables/useGameSuggestions";

// The isolated component build has no Nuxt auto-import transform.
Object.assign(globalThis, {
  ref: vue.ref,
  computed: vue.computed,
  watch: vue.watch,
  onMounted: vue.onMounted,
  useTemplateRef: vue.useTemplateRef,
  nextTick: vue.nextTick,
  useId: vue.useId,
  onBeforeUnmount: vue.onBeforeUnmount,
  useOpenedGame: () => vue.ref(null),
  useTravellingCover: () => ({ game: vue.ref(null), covers: vue.ref({}) }),
  onDeactivated: vue.onDeactivated,
  useGameSearch,
  useGameSuggestions,
});
afterEach(() => vi.unstubAllGlobals());
