/** Counts how often the shown search was submitted again, which asks its results to reload. */
export const useSearchAttempt = () => useState("search-attempt", () => 0);

/** Returns a function that shows all results of a search, or loads them again if already shown. */
export function useShowResults() {
  const route = useRoute();
  const attempt = useSearchAttempt();
  return async (term: string) => {
    const shown = route.path === "/dashboard" ? route.query.query : undefined;
    if (typeof shown === "string" && shown.trim() === term) {
      attempt.value++;
      return;
    }
    await navigateTo({ path: "/dashboard", query: { query: term } });
  };
}
