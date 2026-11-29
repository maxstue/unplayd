import { expect, it, vi } from "vite-plus/test";
import { createToastManager } from "reka-ui";
import { errorToastDuration, toastNotifier } from "../app/utils/notifier";

it("announces confirmations politely and errors immediately, with a longer error duration", () => {
  const add = vi.fn();
  const notify = toastNotifier({ add });
  notify.success("„Hades“ wurde entfernt.", "library:1");
  notify.error("Nicht gespeichert.", "library:1");
  expect(add.mock.calls).toEqual([
    [{ id: "library:1", title: "„Hades“ wurde entfernt.", status: "success", type: "background" }],
    [
      {
        id: "library:1",
        title: "Nicht gespeichert.",
        status: "error",
        type: "foreground",
        duration: errorToastDuration,
      },
    ],
  ]);
});

it("keys messages without a subject by their text, so repeats replace instead of stacking", () => {
  const add = vi.fn();
  toastNotifier({ add }).success("Notiz gespeichert.");
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ id: "Notiz gespeichert." }));
});

it("works with Reka's manager: re-adding a key keeps one toast id", () => {
  const manager = createToastManager();
  const notify = toastNotifier(manager);
  const ids = new Set<string>();
  const add = manager.add.bind(manager);
  manager.add = (options) => {
    const id = add(options);
    ids.add(id);
    return id;
  };
  notify.success("„Hades“: Abgeschlossen gespeichert.", "library:1");
  notify.success("„Hades“: Spiele ich gerade gespeichert.", "library:1");
  expect([...ids]).toEqual(["library:1"]);
});
