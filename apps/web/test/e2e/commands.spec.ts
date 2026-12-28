import { expect, type Page } from "@playwright/test";
import { test } from "./hydrated-test";

const knight = "10000000-0000-4000-8000-000000000001";
const celeste = "10000000-0000-4000-8000-000000000002";
const fixture = "http://127.0.0.1:9347/control";
const menu = (page: Page) => page.getByRole("dialog", { name: "Befehlsmenü" });
const input = (page: Page) => page.getByRole("combobox", { name: "Befehl oder Spiel suchen" });

test.beforeEach(async ({ context, request }) => {
  await request.post(`${fixture}/reset`);
  await context.addCookies([
    { name: "fixture-user", value: "alice", url: "http://127.0.0.1:9346" },
  ]);
});

test("the command menu opens pages and games and returns focus", async ({ page }) => {
  await page.goto("/dashboard");
  const account = page.getByRole("link", { name: "Konto", exact: true });
  await account.focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(account).toBeFocused();

  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("bibl");
  await expect(menu(page).getByRole("option", { name: "Bibliothek" })).toHaveAttribute(
    "data-highlighted",
    "",
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/library$/);
  await expect(menu(page)).toBeHidden();

  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toHaveValue("");
  await input(page).fill("Hollow");
  const game = menu(page).getByRole("option", { name: "Hollow Knight" });
  await expect(game).toBeVisible();
  await expect(menu(page).locator("[data-highlighted]")).toHaveCount(1);
  await game.click();
  await expect(page).toHaveURL(new RegExp(`/games/${knight}\\?query=Hollow`));
});

test("hotkeys open pages, focus the search and stay out of text fields", async ({ page }) => {
  await page.goto("/dashboard");
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/diary$/);
  // A German keyboard types the slash with Shift.
  await page.keyboard.down("Shift");
  await page.keyboard.press("/");
  await page.keyboard.up("Shift");
  const search = page.getByRole("combobox", { name: "Spiele suchen" });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await page.keyboard.type("gb");
  await expect(search).toHaveValue("gb");
  await expect(page).toHaveURL(/\/diary$/);
});

test("a game page offers its favorite and status, but not under a dialog", async ({ page }) => {
  await page.goto(`/games/${knight}`);
  const favorite = page.getByRole("button", { name: "Favorit" });
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("f");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  const status = page.getByRole("group", { name: "Spielstatus" });
  await expect(status).toHaveAttribute("aria-busy", "false");
  await expect(favorite).toBeEnabled();
  await page.keyboard.press("s");
  await page.keyboard.press("3");
  await expect(status.getByRole("button", { name: "Pausiert" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(favorite).toBeEnabled();

  const writes: string[] = [];
  page.on("request", (sent) => sent.method() === "GET" || writes.push(sent.url()));
  await page.getByRole("button", { name: "Aus Bibliothek entfernen" }).click();
  await page.keyboard.press("f");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(menu(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(favorite).toBeEnabled();
  expect(writes).toEqual([]);

  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("abgeschlossen");
  await page.keyboard.press("Enter");
  await expect(status.getByRole("button", { name: "Abgeschlossen" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a single key does not add a game to the library, but the menu does", async ({ page }) => {
  await page.goto(`/games/${celeste}`);
  const favorite = page.getByRole("button", { name: "Favorit" });
  await expect(favorite).toBeEnabled();
  const writes: string[] = [];
  page.on("request", (sent) => sent.method() === "GET" || writes.push(sent.url()));
  await page.keyboard.press("f");
  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("favorit");
  await expect(menu(page).locator("[data-highlighted]")).toHaveText("Als Favorit markieren");
  expect(writes).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
});

test("typing into the note right after a slow save changes nothing else", async ({ page }) => {
  await page.goto(`/games/${knight}`);
  const favorite = page.getByRole("button", { name: "Favorit" });
  await expect(favorite).toBeEnabled();
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/library/**", async (route) => {
    if (route.request().method() !== "GET") {
      await held;
    }
    await route.continue();
  });
  await favorite.click();
  await expect(favorite).toBeDisabled();
  const note = page.getByLabel("Persönliche Notiz");
  await note.click();
  finish();
  await expect(favorite).toBeEnabled();
  await page.keyboard.type("fs3");
  await expect(note).toHaveValue("fs3");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
});

test("Enter runs the highlighted command, pages first", async ({ page }) => {
  await page.goto(`/games/${knight}`);
  await expect(page.getByRole("button", { name: "Favorit" })).toBeEnabled();
  const highlighted = menu(page).locator("[data-highlighted]");
  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("spiel");
  await expect(highlighted).toContainText("Nächstes Spiel");
  await input(page).fill("");
  await expect(highlighted).toContainText("Übersicht");
  await menu(page).getByRole("option", { name: "Bibliothek" }).hover();
  await expect(highlighted).toContainText("Bibliothek");
  await page.mouse.move(1, 1);
  await page.keyboard.press("ArrowDown");
  await expect(highlighted).toContainText("Nächstes Spiel");
  await input(page).fill("x");
  await expect(menu(page)).toContainText("Kein passender Befehl.");
});

test("a held key does not toggle the menu again", async ({ page }) => {
  await page.goto("/dashboard");
  await page.keyboard.down("ControlOrMeta");
  await page.keyboard.down("k");
  await page.keyboard.down("k");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.up("k");
  await page.keyboard.up("ControlOrMeta");
});

test("the menu searches again when suggestions fail", async ({ page }) => {
  await page.route("**/api/games/suggestions**", (route) => route.fulfill({ status: 503 }));
  await page.goto("/dashboard?query=Hollow");
  await expect(page.getByRole("link", { name: /Hollow Knight/ }).first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("Hollow");
  await expect(menu(page)).toContainText("Vorschläge gerade nicht verfügbar.");
  const again = page.waitForRequest((sent) => new URL(sent.url()).pathname === "/api/games");
  await page.keyboard.press("Enter");
  await again;
  await expect(menu(page)).toBeHidden();
});

test("the die rolls with its hotkey", async ({ page }) => {
  await page.goto("/next-game");
  await page.keyboard.press("w");
  await expect(page.getByRole("article", { name: "Hollow Knight" })).toBeVisible();
});

test("the list of hotkeys turns single keys off for good", async ({ page }) => {
  await page.goto("/dashboard");
  await page.keyboard.press("?");
  const list = page.getByRole("dialog", { name: "Tastenkürzel" });
  await expect(list).toContainText("Befehlsmenü öffnen");
  await list.getByRole("checkbox").uncheck();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await page.reload();
  await page.keyboard.press("?");
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(menu(page)).toBeVisible();
  await expect(list).toBeHidden();
  await expect(page).toHaveURL(/\/dashboard$/);
  await input(page).fill("Tastenkürzel");
  await page.keyboard.press("Enter");
  await expect(list.getByRole("checkbox")).not.toBeChecked();
});

test("signed-out visitors have no commands", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(menu(page)).toHaveCount(0);
  await expect(page).toHaveURL("http://127.0.0.1:9346/");
});
