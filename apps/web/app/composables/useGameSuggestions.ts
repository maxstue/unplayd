import { computed, type Ref } from "vue";
import { useGameSearch } from "./useGameSearch";

const suggestionLimit = 5;

/**
 * Suggests a few games while the user types, from the third character on.
 *
 * @param query - What the user typed.
 * @param enabled - Pauses the suggestions while `false`.
 */
export function useGameSuggestions(query: Ref<string>, enabled: Ref<boolean>) {
  const { items, status } = useGameSearch(
    query,
    computed(() => enabled.value && query.value.trim().length >= 3),
    (text, _cursor, signal) =>
      $fetch("/api/games/suggestions", { query: { query: text }, signal, retry: 0 }),
    { debounceMs: 250 },
  );
  const games = computed(() => items.value.slice(0, suggestionLimit).map((hit) => hit.game));
  return { games, status };
}
