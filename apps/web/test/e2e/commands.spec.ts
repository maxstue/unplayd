import { expect, type Page } from "@playwright/test";
import { test } from "./hydrated-test";

const knight = "10000000-0000-4000-8000-000000000001";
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
  const game = menu(page).getByRole("option", { name: "Hollow Knight", exact: true });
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

  await page.getByRole("button", { name: "Aus Bibliothek entfernen" }).click();
  await page.keyboard.press("f");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(menu(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("abgeschlossen");
  await page.keyboard.press("Enter");
  await expect(status.getByRole("button", { name: "Abgeschlossen" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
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
