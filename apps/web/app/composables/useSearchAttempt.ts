/** Counts how often the shown search was submitted again, which asks its results to reload. */
export const useSearchAttempt = () => useState("search-attempt", () => 0);
