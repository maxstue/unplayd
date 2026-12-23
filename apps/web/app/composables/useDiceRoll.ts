import { computed, ref } from "vue";

/** Duration of one roll; the die's CSS transition reads the same value. */
export const diceRollMs = 700;

/** Cube rotation in degrees that turns each face to the front. */
const faceRotations = [
  { x: 0, y: 0 },
  { x: -90, y: 0 },
  { x: 0, y: -90 },
  { x: 0, y: 90 },
  { x: 90, y: 0 },
  { x: 0, y: 180 },
] as const;

/**
 * Rolls a decorative die while a request is pending. The die never decides anything; the server
 * draws the game.
 *
 * @param reducedMotion - Whether the user prefers no motion; checked on every roll.
 * @returns Whether the die is rolling, its CSS rotation, and `rollUntilSettled`.
 */
export function useDiceRoll(reducedMotion: () => boolean) {
  const pending = ref(0);
  const turns = ref(0);
  const face = ref(0);
  const rolling = computed(() => pending.value > 0);
  // Every roll adds a full turn, so the die always moves forward, even onto the same face.
  const rotation = computed(() => {
    const { x, y } = faceRotations[face.value]!;
    return {
      "--roll-x": `${x + turns.value * 360}deg`,
      "--roll-y": `${y + turns.value * 360}deg`,
    };
  });

  /**
   * Holds the result back until the die has landed: at least one roll, more for slow requests.
   * With reduced motion the die stays still and the request is returned unchanged.
   */
  async function rollUntilSettled<T>(request: Promise<T>): Promise<T> {
    if (reducedMotion()) {
      return request;
    }
    let settled = false;
    void Promise.allSettled([request]).then(() => (settled = true));
    pending.value++;
    try {
      do {
        turns.value++;
        face.value = crypto.getRandomValues(new Uint32Array(1))[0]! % faceRotations.length;
        await new Promise((resolve) => setTimeout(resolve, diceRollMs));
      } while (!settled);
    } finally {
      pending.value--;
    }
    return request;
  }

  return { rolling, rotation, rollUntilSettled };
}
