import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { diceRollMs, useDiceRoll } from "../app/composables/useDiceRoll";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("a fast result waits until the die has landed", async () => {
  const { rolling, rotation, rollUntilSettled } = useDiceRoll(() => false);
  const before = rotation.value;
  const done = vi.fn<(value: string) => void>();
  const result = rollUntilSettled(Promise.resolve("Hades")).then(done);
  expect(rolling.value).toBe(true);
  expect(rotation.value).not.toEqual(before);
  await vi.advanceTimersByTimeAsync(diceRollMs - 1);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await result;
  expect(done).toHaveBeenCalledWith("Hades");
  expect(rolling.value).toBe(false);
});

test("the die keeps rolling while the request is pending", async () => {
  const { rolling, rotation, rollUntilSettled } = useDiceRoll(() => false);
  const request = new Promise<string>((resolve) =>
    setTimeout(() => resolve("Hades"), diceRollMs * 1.5),
  );
  const result = rollUntilSettled(request);
  const first = rotation.value;
  await vi.advanceTimersByTimeAsync(diceRollMs);
  expect(rolling.value).toBe(true);
  expect(rotation.value).not.toEqual(first);
  await vi.advanceTimersByTimeAsync(diceRollMs);
  await expect(result).resolves.toBe("Hades");
  expect(rolling.value).toBe(false);
});

test("a failed request rejects after the roll and stops the die", async () => {
  const { rolling, rollUntilSettled } = useDiceRoll(() => false);
  const result = expect(rollUntilSettled(Promise.reject(new Error("offline")))).rejects.toThrow(
    "offline",
  );
  await vi.advanceTimersByTimeAsync(diceRollMs);
  await result;
  expect(rolling.value).toBe(false);
});

test("reduced motion returns the result directly without moving the die", async () => {
  const { rolling, rotation, rollUntilSettled } = useDiceRoll(() => true);
  const before = rotation.value;
  const result = rollUntilSettled(Promise.resolve("Hades"));
  expect(rolling.value).toBe(false);
  await expect(result).resolves.toBe("Hades");
  expect(rotation.value).toEqual(before);
});
