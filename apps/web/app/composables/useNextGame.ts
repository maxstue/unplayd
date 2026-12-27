import { computed, onScopeDispose, ref, watch, type Ref } from "vue";
import type { LibraryEntryView, NextGameView } from "#shared/library";

export interface NextGameTransport {
  draw: (
    query: { platformId?: string; excludeGameId?: string },
    signal: AbortSignal,
  ) => Promise<NextGameView>;
  /** Sets the game's status to `playing`; only called after an explicit user action. */
  start: (gameId: string) => Promise<unknown>;
  /** Sets the game's status to `completed`; only called after an explicit user action. */
  complete: (gameId: string) => Promise<unknown>;
}

/**
 * Draws random games from the own backlog, without the wishlist. Drawing never changes any state; only {@link start}
 * sets the drawn game to `playing`, and only {@link complete} then marks it as `completed`. A
 * redraw excludes the current game, so returning the same game again means it is the only
 * candidate.
 *
 * @param platformId - Current platform filter; a change discards the current draw.
 * @param transport - {@link NextGameTransport} for drawing, starting and completing.
 * @returns Reactive draw state plus `draw`, `start` and `complete`.
 */
export function useNextGame(platformId: Ref<string | undefined>, transport: NextGameTransport) {
  /** `undefined` before the first draw, `null` when no playable backlog game matches. */
  const entry = ref<LibraryEntryView | null>();
  const drawing = ref(false);
  const failed = ref(false);
  const onlyCandidate = ref(false);
  const starting = ref(false);
  /** Drawn games are always `backlog`; only a successful {@link start} sets `playing`. */
  const started = computed(() => entry.value?.status === "playing");
  const completed = computed(() => entry.value?.status === "completed");
  const completing = ref(false);
  const startError = ref("");
  let controller: AbortController | undefined;
  let generation = 0;

  function cancel() {
    generation++;
    controller?.abort();
  }
  watch(
    platformId,
    () => {
      cancel();
      entry.value = undefined;
      drawing.value = false;
      failed.value = false;
      onlyCandidate.value = false;
      startError.value = "";
    },
    { flush: "sync" },
  );
  onScopeDispose(cancel);

  async function draw() {
    if (starting.value || completing.value) {
      return;
    }
    controller?.abort();
    const current = ++generation;
    controller = new AbortController();
    // A started or completed game is no longer in the backlog and needs no exclusion.
    const excludeGameId = entry.value?.status === "backlog" ? entry.value.gameId : undefined;
    drawing.value = true;
    failed.value = false;
    startError.value = "";
    try {
      const result = await transport.draw(
        {
          ...(platformId.value ? { platformId: platformId.value } : {}),
          ...(excludeGameId ? { excludeGameId } : {}),
        },
        controller.signal,
      );
      if (current !== generation) {
        return;
      }
      onlyCandidate.value = !!excludeGameId && result.entry?.gameId === excludeGameId;
      entry.value = result.entry;
    } catch {
      if (current === generation) {
        failed.value = true;
      }
    } finally {
      if (current === generation) {
        drawing.value = false;
      }
    }
  }

  async function start() {
    const target = entry.value;
    if (target?.status !== "backlog" || starting.value || drawing.value) {
      return;
    }
    const current = generation;
    starting.value = true;
    startError.value = "";
    try {
      await transport.start(target.gameId);
      if (current === generation) {
        entry.value = { ...target, status: "playing" };
        onlyCandidate.value = false;
      }
    } catch {
      if (current === generation) {
        startError.value = "Der Status konnte nicht gespeichert werden. Bitte versuche es erneut.";
      }
    } finally {
      starting.value = false;
    }
  }

  /** Shows the game as completed immediately and restores `playing` if the write fails. */
  async function complete() {
    const target = entry.value;
    if (!target || !started.value || completing.value || drawing.value) {
      return;
    }
    const current = generation;
    completing.value = true;
    startError.value = "";
    entry.value = { ...target, status: "completed" };
    try {
      await transport.complete(target.gameId);
    } catch {
      if (current === generation) {
        entry.value = target;
        startError.value = "Der Status konnte nicht gespeichert werden. Bitte versuche es erneut.";
      }
    } finally {
      completing.value = false;
    }
  }

  return {
    entry,
    drawing,
    failed,
    onlyCandidate,
    starting,
    started,
    completing,
    completed,
    startError,
    draw,
    start,
    complete,
  };
}
