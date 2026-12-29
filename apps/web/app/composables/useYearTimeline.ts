import { dayKey } from "#shared/dates";

/**
 * The timeline of the year in the route's `year` query, shared by the diary and its statistics.
 *
 * @returns The timeline of {@link useTimeline} plus `now`, which is unset until hydration, the
 *   shown `year` and `thisYear`.
 */
export function useYearTimeline() {
  const route = useRoute();
  // Years and days depend on the browser's time zone, so everything starts after hydration.
  const now = ref<Date>();
  onMounted(() => {
    now.value = new Date();
  });
  const thisYear = computed(() => now.value?.getFullYear() ?? new Date().getFullYear());
  const year = computed(() => {
    const value = Number(route.query.year);
    return Number.isInteger(value) && value >= 2000 && value <= thisYear.value
      ? value
      : thisYear.value;
  });
  const timeline = useTimeline(
    computed(() =>
      now.value
        ? {
            from: new Date(year.value, 0, 1).toISOString(),
            to: new Date(year.value + 1, 0, 1).toISOString(),
          }
        : null,
    ),
    useTimelineApi(),
    useNotify(),
  );
  useReturn(() => {
    const today = new Date();
    if (now.value && dayKey(today) !== dayKey(now.value)) {
      now.value = today;
    }
    void timeline.refresh();
  });
  return { ...timeline, now, year, thisYear };
}
