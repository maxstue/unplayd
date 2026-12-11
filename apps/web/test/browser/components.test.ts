import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-vue";
import GameSearchField from "../../app/components/GameSearchField.vue";
import GameCover from "../../app/components/GameCover.vue";
import FavoriteButton from "../../app/components/FavoriteButton.vue";
import PersonalReview from "../../app/components/PersonalReview.vue";
import DialogHarness from "./dialog-harness.vue";
import type { LibraryEntryView } from "../../shared/library";

const game = {
  id: "10000000-0000-4000-8000-000000000001",
  title: "Hollow Knight",
  coverUrl: null,
  platforms: [],
};
const entry: LibraryEntryView = {
  gameId: game.id,
  platformId: null,
  ownership: "owned",
  status: "backlog",
  favorite: false,
  rating: null,
  note: null,
  game,
  display: game,
  catalogStatus: "available",
};

describe("native removal dialog", () => {
  it.each(["{Escape}", "Abbrechen", "Schließen"])(
    "cancels with %s and restores focus to its trigger",
    async (action) => {
      await render(DialogHarness, { props: { entry }, global: { components: { GameCover } } });
      const trigger = page.getByRole("button", { name: "Entfernen öffnen" });
      await trigger.click();
      await expect.element(page.getByRole("dialog")).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Abbrechen" })).toHaveFocus();
      if (action === "{Escape}") {
        await userEvent.keyboard(action);
      } else {
        await page.getByRole("button", { name: action, exact: true }).click();
      }
      await expect.poll(() => document.querySelector("dialog")?.open).toBe(false);
      await expect.element(page.getByRole("status")).toHaveTextContent("Abgebrochen");
      await expect.element(trigger).toHaveFocus();
    },
  );

  it("confirms the selected entry exactly once", async () => {
    const confirm = vi.fn();
    await render(DialogHarness, {
      props: { entry, onConfirm: confirm },
      global: { components: { GameCover } },
    });
    await page.getByRole("button", { name: "Entfernen öffnen" }).click();
    await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
    await expect.poll(() => document.querySelector("dialog")?.open).toBe(false);
    await expect.element(page.getByRole("status")).toHaveTextContent(game.id);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(game.id);
  });
});

describe("game search combobox", () => {
  const hit = { game, matchedChildren: [], childCounts: [] };
  const suggestions = () =>
    page.getByRole("listbox", { name: "Spielvorschläge", includeHidden: true });

  it("selects a suggestion with the current trimmed draft while focus stays in the field", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ items: [hit], nextCursor: null }));
    const select = vi.fn();
    await render(GameSearchField, {
      props: { query: "old query", enabled: true, onSelect: select },
    });
    const input = page.getByRole("combobox", { name: "Spiele suchen" });
    await input.fill(" Hollow Knight ");
    const suggestion = page.getByRole("option", { name: "Hollow Knight", exact: true });
    await expect.element(suggestion).toBeVisible();
    await expect.element(input).toHaveAttribute("aria-expanded", "true");
    await expect.element(input).toHaveAttribute("aria-controls", "game-suggestions");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(input).toHaveFocus();
    await expect.element(suggestion).toHaveAttribute("aria-selected", "true");
    await expect
      .element(input)
      .toHaveAttribute("aria-activedescendant", `game-suggestions-${game.id}`);
    await userEvent.keyboard("{Enter}");
    expect(select).toHaveBeenCalledExactlyOnceWith(game, "Hollow Knight");
    await expect.element(suggestions()).not.toBeVisible();
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
  });

  it("dismisses suggestions with Escape and submits the draft with Enter", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ items: [hit], nextCursor: null }));
    const search = vi.fn();
    const select = vi.fn();
    await render(GameSearchField, {
      props: { query: "", enabled: true, onSearch: search, onSelect: select },
    });
    const input = page.getByRole("combobox");
    await input.fill(" Hollow Knight ");
    await expect
      .element(page.getByRole("option", { name: "Hollow Knight", exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{ArrowUp}{Escape}");
    await expect.element(input).toHaveFocus();
    await expect.element(suggestions()).not.toBeVisible();
    await expect.element(input).not.toHaveAttribute("aria-activedescendant");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveValue(" Hollow Knight ");
    await userEvent.keyboard("{Enter}");
    expect(search).toHaveBeenCalledExactlyOnceWith("Hollow Knight");
    expect(select).not.toHaveBeenCalled();
  });

  it("keeps the highlighted all-results option while suggestions arrive", async () => {
    const response = Promise.withResolvers<unknown>();
    vi.stubGlobal("$fetch", vi.fn().mockReturnValue(response.promise));
    const search = vi.fn();
    await render(GameSearchField, { props: { query: "", enabled: true, onSearch: search } });
    const input = page.getByRole("combobox");
    await input.fill("Hollow");
    const status = page.getByRole("status");
    await expect.element(status).toHaveTextContent("Vorschläge werden geladen …");
    const all = page.getByRole("option", { name: "Alle Ergebnisse für „Hollow“ anzeigen" });
    await expect.element(all).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(all).toHaveAttribute("aria-selected", "true");
    response.resolve({ items: [hit], nextCursor: null });
    await expect.element(page.getByRole("option", { name: "Hollow Knight" })).toBeVisible();
    await expect.poll(() => status.element().textContent).toMatch(/^1 Spielvorschlag\./);
    await expect.element(all).toHaveAttribute("aria-selected", "true");
    await expect.element(input).toHaveAttribute("aria-activedescendant", "game-suggestions-all");
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("option", { name: "Hollow Knight" }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(search).toHaveBeenCalledExactlyOnceWith("Hollow");
  });

  it.each(["{Escape}", "Abbrechen", "Schließen"])(
    "cancels with %s and restores focus to its trigger",
    async (action) => {
      await render(DialogHarness, { props: { entry }, global: { components: { GameCover } } });
      const trigger = page.getByRole("button", { name: "Entfernen öffnen" });
      await trigger.click();
      await expect.element(page.getByRole("dialog")).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Abbrechen" })).toHaveFocus();
      if (action === "{Escape}") {
        await userEvent.keyboard(action);
      } else {
        await page.getByRole("button", { name: action, exact: true }).click();
      }
      await expect.poll(() => document.querySelector("dialog")?.open).toBe(false);
      await expect.element(page.getByRole("status")).toHaveTextContent("Abgebrochen");
      await expect.element(trigger).toHaveFocus();
    },
  );

  it("confirms the selected entry exactly once", async () => {
    const confirm = vi.fn();
    await render(DialogHarness, {
      props: { entry, onConfirm: confirm },
      global: { components: { GameCover } },
    });
    await page.getByRole("button", { name: "Entfernen öffnen" }).click();
    await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
    await expect.poll(() => document.querySelector("dialog")?.open).toBe(false);
    await expect.element(page.getByRole("status")).toHaveTextContent(game.id);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(game.id);
  });
});

describe("game search combobox", () => {
  const hit = { game, matchedChildren: [], childCounts: [] };
  const suggestions = () =>
    page.getByRole("listbox", { name: "Spielvorschläge", includeHidden: true });

  it("selects a suggestion with the current trimmed draft while focus stays in the field", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ items: [hit], nextCursor: null }));
    const select = vi.fn();
    await render(GameSearchField, {
      props: { query: "old query", enabled: true, onSelect: select },
    });
    const input = page.getByRole("combobox", { name: "Spiele suchen" });
    await input.fill(" Hollow Knight ");
    const suggestion = page.getByRole("option", { name: "Hollow Knight", exact: true });
    await expect.element(suggestion).toBeVisible();
    await expect.element(input).toHaveAttribute("aria-expanded", "true");
    await expect.element(input).toHaveAttribute("aria-controls", "game-suggestions");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(input).toHaveFocus();
    await expect.element(suggestion).toHaveAttribute("aria-selected", "true");
    await expect
      .element(input)
      .toHaveAttribute("aria-activedescendant", `game-suggestions-${game.id}`);
    await userEvent.keyboard("{Enter}");
    expect(select).toHaveBeenCalledExactlyOnceWith(game, "Hollow Knight");
    await expect.element(suggestions()).not.toBeVisible();
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
  });

  it("dismisses suggestions with Escape and submits the draft with Enter", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ items: [hit], nextCursor: null }));
    const search = vi.fn();
    const select = vi.fn();
    await render(GameSearchField, {
      props: { query: "", enabled: true, onSearch: search, onSelect: select },
    });
    const input = page.getByRole("combobox");
    await input.fill(" Hollow Knight ");
    await expect
      .element(page.getByRole("option", { name: "Hollow Knight", exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{ArrowUp}{Escape}");
    await expect.element(input).toHaveFocus();
    await expect.element(suggestions()).not.toBeVisible();
    await expect.element(input).not.toHaveAttribute("aria-activedescendant");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveValue(" Hollow Knight ");
    await userEvent.keyboard("{Enter}");
    expect(search).toHaveBeenCalledExactlyOnceWith("Hollow Knight");
    expect(select).not.toHaveBeenCalled();
  });

  it("shows the loading state in the popover and wraps to the all-results option", async () => {
    const response = Promise.withResolvers<unknown>();
    vi.stubGlobal("$fetch", vi.fn().mockReturnValue(response.promise));
    const search = vi.fn();
    const screen = await render(GameSearchField, {
      props: { query: "", enabled: true, onSearch: search },
    });
    await page.getByRole("combobox").fill("Hollow");
    const popover = screen.container.querySelector(".search-popover")!;
    await expect.poll(() => popover.querySelector(".suggestion-skeleton")).not.toBeNull();
    await expect.element(page.getByRole("status")).toHaveTextContent("Vorschläge werden geladen …");
    const all = page.getByRole("option", { name: "Alle Ergebnisse für „Hollow“ anzeigen" });
    await expect.element(all).toBeVisible();
    response.resolve({ items: [hit], nextCursor: null });
    await expect
      .element(page.getByRole("option", { name: "Hollow Knight", exact: true }))
      .toBeVisible();
    expect(popover.querySelector(".suggestion-skeleton")).toBeNull();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(all).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(all).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(search).toHaveBeenCalledExactlyOnceWith("Hollow");
  });

  it.each([
    [
      "no matches",
      () => vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      "Keine Vorschläge für „Zzzz“.",
    ],
    [
      "an error",
      () => vi.fn().mockRejectedValue(new Error("down")),
      "Vorschläge gerade nicht verfügbar.",
    ],
  ])("shows %s inside the popover and still offers all results", async (_, fetch, message) => {
    vi.stubGlobal("$fetch", fetch());
    const search = vi.fn();
    await render(GameSearchField, { props: { query: "", enabled: true, onSearch: search } });
    await page.getByRole("combobox").fill("Zzzz");
    await expect.element(page.getByText(message)).toBeVisible();
    await page.getByRole("option", { name: "Alle Ergebnisse für „Zzzz“ anzeigen" }).click();
    expect(search).toHaveBeenCalledExactlyOnceWith("Zzzz");
  });
});

describe("favorite toggle", () => {
  it("exposes its state as a pressed toggle and emits only when enabled", async () => {
    const screen = await render(FavoriteButton, {
      props: { active: false, title: game.title, disabled: false },
    });
    const toggle = page.getByRole("button", { name: "Hollow Knight als Favorit markieren" });
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    expect(screen.emitted("toggle")).toHaveLength(1);
    await screen.rerender({ active: true, title: game.title, disabled: true });
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.element(toggle).toBeDisabled();
  });

  it("uses a visible label instead of the generated name", async () => {
    await render(FavoriteButton, { props: { active: true, title: game.title, label: "Favorit" } });
    const toggle = page.getByRole("button", { name: "Favorit", exact: true });
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.element(toggle).not.toHaveAttribute("aria-label");
  });
});

describe("personal review", () => {
  it("emits ratings and removals and restores the saved rating after a failed write", async () => {
    const screen = await render(PersonalReview, {
      props: { rating: 7, note: null, disabled: false },
    });
    const rating = page.getByLabelText("Bewertung (1–10)");
    await expect.element(rating).toHaveValue("7");
    await rating.selectOptions("9");
    await rating.selectOptions("");
    expect(screen.emitted("rate")).toEqual([[9], [null]]);
    await screen.rerender({ rating: 7, note: null, disabled: true });
    await screen.rerender({ rating: 7, note: null, disabled: false });
    await expect.element(rating).toHaveValue("7");
  });

  it("shows notes as plain text and counts code points against the limit", async () => {
    const note = "<b>fett</b> 🎮";
    const screen = await render(PersonalReview, { props: { rating: null, note } });
    const field = page.getByLabelText("Persönliche Notiz");
    await expect.element(field).toHaveValue(note);
    expect(document.querySelector(".personal-review b")).toBeNull();
    await expect.element(page.getByText("13 / 10.000 Zeichen")).toBeVisible();
    const save = page.getByRole("button", { name: "Notiz speichern" });
    await expect.element(save).toBeDisabled();
    await field.fill("   ");
    await expect.element(save).toBeDisabled();
    await field.fill("🎮".repeat(10_001));
    await expect.element(field).toHaveAttribute("aria-invalid", "true");
    await expect.element(save).toBeDisabled();
    await field.fill("Neue Notiz");
    await save.click();
    await page.getByRole("button", { name: "Notiz löschen" }).click();
    expect(screen.emitted("note")).toEqual([["Neue Notiz"], [null]]);
  });
});
