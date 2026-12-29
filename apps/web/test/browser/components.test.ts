import RelatedGames from "../../app/components/game/RelatedGames.vue";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-vue";
import { defineComponent, h } from "vue";
import GameSearchField from "../../app/components/game/GameSearchField.vue";
import GameCover from "../../app/components/game/GameCover.vue";
import GameDie from "../../app/components/game/GameDie.vue";
import FavoriteButton from "../../app/components/library/FavoriteButton.vue";
import PersonalReview from "../../app/components/library/PersonalReview.vue";
import RemoveDialog from "../../app/components/library/RemoveDialog.vue";
import AppIcon from "../../app/components/app/AppIcon.vue";
import DialogHarness from "./dialog-harness.vue";
import type { LibraryEntryView } from "../../shared/library";

const game = {
  id: "10000000-0000-4000-8000-000000000001",
  title: "Hollow Knight",
  coverUrl: null,
  platforms: [],
};
const entry: LibraryEntryView = {
  id: "10000000-0000-4000-8000-0000000000aa",
  gameId: game.id,
  game: { ...game, kind: "game", isActive: true, release: null },
  platform: null,
  ownership: "owned",
  status: "backlog",
  favorite: false,
  rating: null,
  note: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  statusChangedAt: null,
};

describe("native removal dialog", () => {
  it.each(["{Escape}", "Abbrechen", "Schließen"])(
    "cancels with %s and restores focus to its trigger",
    async (action) => {
      await render(DialogHarness, {
        props: { entry },
        global: { components: { AppIcon, GameCover, RemoveDialog } },
      });
      const trigger = page.getByRole("button", { name: "Entfernen öffnen" });
      await trigger.click();
      await expect.element(page.getByRole("dialog")).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Abbrechen" })).toHaveFocus();
      if (action === "{Escape}") {
        await userEvent.keyboard(action);
      } else {
        await page.getByRole("button", { name: action, exact: true }).click();
      }
      await expect.poll(() => document.querySelector("dialog")).toBeNull();
      await expect.element(page.getByRole("status")).toHaveTextContent("Abgebrochen");
      await expect.element(trigger).toHaveFocus();
    },
  );

  it("confirms the selected entry exactly once", async () => {
    const confirm = vi.fn();
    await render(DialogHarness, {
      props: { entry, onConfirm: confirm },
      global: { components: { AppIcon, GameCover, RemoveDialog } },
    });
    await page.getByRole("button", { name: "Entfernen öffnen" }).click();
    await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
    await expect.poll(() => document.querySelector("dialog")).toBeNull();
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
      props: { query: "old query", onSelect: select },
    });
    const input = page.getByRole("combobox", { name: "Spiele suchen" });
    await input.fill(" Hollow Knight ");
    const suggestion = page.getByRole("option", { name: "Hollow Knight", exact: true });
    await expect.element(suggestion).toBeVisible();
    await expect.element(input).toHaveAttribute("aria-expanded", "true");
    const listId = suggestions().element().id;
    expect(listId).toMatch(/-suggestions$/);
    await expect.element(input).toHaveAttribute("aria-controls", listId);
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(input).toHaveFocus();
    await expect.element(suggestion).toHaveAttribute("aria-selected", "true");
    await expect.element(input).toHaveAttribute("aria-activedescendant", `${listId}-${game.id}`);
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
      props: { query: "", onSearch: search, onSelect: select },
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
    await render(GameSearchField, { props: { query: "", onSearch: search } });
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
    await expect
      .element(input)
      .toHaveAttribute("aria-activedescendant", `${suggestions().element().id}-all`);
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("option", { name: "Hollow Knight" }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(search).toHaveBeenCalledExactlyOnceWith("Hollow");
  });

  it("reopens dismissed suggestions with ArrowDown without loading them again", async () => {
    const fetch = vi.fn().mockResolvedValue({ items: [hit], nextCursor: null });
    vi.stubGlobal("$fetch", fetch);
    await render(GameSearchField, { props: { query: "" } });
    const input = page.getByRole("combobox");
    await input.fill("Hollow");
    const option = page.getByRole("option", { name: "Hollow Knight" });
    await expect.element(option).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(option).toHaveAttribute("aria-selected", "true");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("gives two search fields in one app distinct IDs", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ items: [], nextCursor: null }));
    const props = { query: "" };
    await render(
      defineComponent(() => () => [h(GameSearchField, props), h(GameSearchField, props)]),
    );
    const [first, second] = page.getByRole("combobox", { name: "Spiele suchen" }).elements();
    expect(first!.id).not.toBe(second!.id);
    expect(first!.getAttribute("aria-controls")).not.toBe(second!.getAttribute("aria-controls"));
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
    await render(GameSearchField, { props: { query: "", onSearch: search } });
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
    const rating = page.getByRole("button", { name: "7 von 10, Gut" });
    await expect.element(rating).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "9 von 10, Bleibt hängen" }).click();
    await page.getByRole("button", { name: "Bewertung entfernen" }).click();
    expect(screen.emitted("rate")).toEqual([[9], [null]]);
    await screen.rerender({ rating: 7, note: null, disabled: true });
    await screen.rerender({ rating: 7, note: null, disabled: false });
    await expect.element(rating).toHaveAttribute("aria-pressed", "true");
  });

  it("shows notes as plain text and counts code points against the limit", async () => {
    const note = "<b>fett</b> 🎮";
    const screen = await render(PersonalReview, { props: { rating: null, note } });
    const field = page.getByLabelText("Persönliche Notiz");
    await expect.element(field).toHaveValue(note);
    expect(screen.container.querySelector("b")).toBeNull();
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

describe("related games", () => {
  it("shows all four games without controls even across two categories", async () => {
    await render(RelatedGames, {
      props: {
        groups: [
          { kind: "edition", games: [game, { ...game, id: "2" }] },
          {
            kind: "dlc",
            games: [
              { ...game, id: "3" },
              { ...game, id: "4" },
            ],
          },
        ],
      },
      global: { components: { GameCard: () => null } },
    });
    expect(page.getByRole("listitem").elements()).toHaveLength(4);
    expect(page.getByRole("button").elements()).toHaveLength(0);
  });

  it.each([0, 1, 4, 5])("shows a compact preview for %i games of one kind", async (count) => {
    const games = Array.from({ length: count }, (_, index) => ({ ...game, id: String(index) }));
    await render(RelatedGames, {
      props: {
        groups: [
          { kind: "edition", games: [] },
          { kind: "dlc", games },
        ],
      },
      global: {
        components: {
          GameCard: defineComponent({
            props: { subtitle: String },
            setup: (props) => () => h("span", props.subtitle),
          }),
        },
      },
    });
    expect(page.getByRole("region").elements()).toHaveLength(count ? 1 : 0);
    expect(page.getByText("DLC", { exact: true }).elements()).toHaveLength(Math.min(4, count));
    expect(page.getByRole("group").elements()).toHaveLength(0);
    if (count === 5) {
      await page.getByRole("button", { name: "Alle 5 anzeigen" }).click();
      expect(page.getByRole("listitem").elements()).toHaveLength(5);
      await page.getByRole("button", { name: "Weniger anzeigen" }).click();
      expect(page.getByRole("listitem").elements()).toHaveLength(4);
    } else {
      expect(page.getByRole("button").elements()).toHaveLength(0);
    }
  });
});

describe("game die", () => {
  it("brings every face to the front once in six rolls, always turning forward", async () => {
    const screen = await render(GameDie, { props: { rolling: false, rollMs: 700 } });
    const cube = document.querySelector<HTMLElement>(".die-cube")!;
    const degrees = (element: HTMLElement, name: string) =>
      Number.parseInt(element.style.getPropertyValue(name), 10);
    // A face is in front when the cube's rotation cancels its position up to full turns.
    const front = () =>
      [...document.querySelectorAll<HTMLElement>(".die-face")]
        .filter((face) =>
          ["x", "y"].every(
            (axis) =>
              (degrees(cube, `--cube-${axis}`) + degrees(face, `--face-${axis}`)) % 360 === 0,
          ),
        )
        .map((face) => face.childElementCount);
    const shown = [front()];
    for (let roll = 0; roll < 6; roll++) {
      const before = [degrees(cube, "--cube-x"), degrees(cube, "--cube-y")];
      await screen.rerender({ rolling: true });
      expect(degrees(cube, "--cube-x")).toBeGreaterThan(before[0]!);
      expect(degrees(cube, "--cube-y")).toBeGreaterThan(before[1]!);
      await screen.rerender({ rolling: false });
      shown.push(front());
    }
    expect(shown.slice(0, 6).flat().sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(shown[6]).toEqual(shown[0]);
  });
});
