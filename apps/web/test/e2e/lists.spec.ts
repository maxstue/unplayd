import { expect, type Page } from "@playwright/test";
import { test } from "./hydrated-test";

const knight = "10000000-0000-4000-8000-000000000001";
const celeste = "10000000-0000-4000-8000-000000000002";
const hades = "10000000-0000-4000-8000-000000000004";
const app = "http://127.0.0.1:9346";
const api = "http://127.0.0.1:9347";
const alice = { Authorization: "Bearer alice" };

test.beforeEach(async ({ context, request }) => {
  await request.post(`${api}/control/reset`);
  await context.addCookies([{ name: "fixture-user", value: "alice", url: app }]);
});

/** Creates a list of alice with these games and returns its ID. */
async function createList(page: Page, games: string[]) {
  const created = await page.request.post(`${api}/lists`, {
    headers: alice,
    data: { name: "Top 3", ranked: true },
  });
  const { id } = (await created.json()) as { id: string };
  for (const game of games) {
    await page.request.put(`${api}/lists/${id}/games/${game}`, { headers: alice });
  }
  return id;
}
const titles = (page: Page) => page.getByRole("main").locator("li strong");
const handle = (page: Page, title: string) =>
  page.getByRole("button", { name: new RegExp(`^${title} verschieben`) });

test("a list is created, filled, described and deleted", async ({ page }) => {
  await page.goto("/library");
  const tabs = page.getByRole("navigation", { name: "Bereiche der Bibliothek" });
  await tabs.getByRole("link", { name: "Listen" }).click();
  await expect(page.getByRole("heading", { name: "Noch keine Listen" })).toBeVisible();
  await page.getByRole("button", { name: "Neue Liste" }).click();
  await expect(page.getByLabel("Name")).toBeFocused();
  await page.getByLabel("Name").fill("Kurze Spiele");
  await page.getByRole("button", { name: "Liste anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Kurze Spiele", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Spiele hinzufügen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox").fill("Cel");
  await dialog.getByRole("button", { name: "Celeste hinzufügen" }).click();
  await expect(dialog.getByText("Auf der Liste")).toBeVisible();
  // A finished search asks the whole catalog.
  await dialog.getByRole("searchbox").fill("Ho");
  await dialog.getByRole("searchbox").press("Enter");
  await dialog.getByRole("button", { name: "Hollow Knight hinzufügen" }).click();
  await expect(dialog.getByText("Auf der Liste")).toBeVisible();
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(titles(page)).toHaveText(["Celeste", "Hollow Knight"]);

  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await page.getByLabel("Beschreibung").fill("Für einen Abend");
  await page.getByLabel("Feste Reihenfolge").check();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Für einen Abend")).toBeVisible();

  await page.getByRole("button", { name: "Notiz und Position von Hollow Knight" }).click();
  await page.getByLabel("Notiz", { exact: true }).fill("Doch nicht so kurz");
  await page.getByRole("spinbutton", { name: "Position" }).fill("1");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(titles(page)).toHaveText(["Hollow Knight", "Celeste"]);
  await expect(page.getByText("Doch nicht so kurz")).toBeVisible();

  await page.getByRole("button", { name: "Celeste von der Liste nehmen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Von der Liste nehmen" }).click();
  await expect(titles(page)).toHaveText(["Hollow Knight"]);
  await page.getByRole("button", { name: "Liste löschen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Liste löschen" }).click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByRole("heading", { name: "Noch keine Listen" })).toBeVisible();
});

test("games are sorted by dragging and with the arrow keys", async ({ page }) => {
  const id = await createList(page, [knight, celeste, hades]);
  await page.goto(`/lists/${id}`);
  await expect(titles(page)).toHaveText(["Hollow Knight", "Celeste", "Hades II"]);
  await handle(page, "Hollow Knight").focus();
  await page.keyboard.press("ArrowDown");
  await expect(titles(page)).toHaveText(["Celeste", "Hollow Knight", "Hades II"]);
  await expect(handle(page, "Hollow Knight")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(titles(page)).toHaveText(["Celeste", "Hades II", "Hollow Knight"]);

  await handle(page, "Hollow Knight").scrollIntoViewIfNeeded();
  const from = (await handle(page, "Hollow Knight").boundingBox())!;
  const to = (await handle(page, "Celeste").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y, { steps: 8 });
  const moved = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.ok(),
  );
  // The rows follow while the handle is held.
  await expect(async () => {
    const first = (await handle(page, "Hollow Knight").boundingBox())!;
    const second = (await handle(page, "Celeste").boundingBox())!;
    expect(first.y).toBeLessThan(second.y);
  }).toPass();
  await page.mouse.up();
  await moved;
  await page.reload();
  await expect(titles(page)).toHaveText(["Hollow Knight", "Celeste", "Hades II"]);
});

test("a game goes on lists from its own page", async ({ page }) => {
  await createList(page, []);
  await page.goto(`/games/${celeste}`);
  await page.getByRole("button", { name: "Zu Liste hinzufügen" }).click();
  const dialog = page.getByRole("dialog");
  const list = dialog.getByRole("checkbox", { name: /Top 3/ });
  await expect(list).not.toBeChecked();
  await list.click();
  await expect(list).toBeChecked();
  await expect(dialog.getByText("1 Spiel")).toBeVisible();
  await dialog.getByLabel("Neue Liste").fill("Klettern");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(dialog.getByRole("checkbox", { name: /Klettern/ })).toBeChecked();
  // Quick clicks on several lists all count.
  await list.click();
  await dialog.getByRole("checkbox", { name: /Klettern/ }).click();
  await dialog.getByRole("checkbox", { name: /Klettern/ }).click();
  await expect(list).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /Klettern/ })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.goto("/lists");
  await expect(page.getByRole("link", { name: /Klettern 1 Spiel/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Top 3 0 Spiele/ })).toBeVisible();
});

test("a game with a note leaves a list only after a question", async ({ page }) => {
  const id = await createList(page, [celeste]);
  await page.request.patch(`${api}/lists/${id}/games/${celeste}`, {
    headers: alice,
    data: { note: "Der Berg ruft" },
  });
  await page.goto(`/games/${celeste}`);
  await page.getByRole("button", { name: "Zu Liste hinzufügen" }).click();
  const list = page.getByRole("checkbox", { name: /Top 3/ });
  const question = page.getByRole("dialog", { name: "Von der Liste nehmen?" });
  await list.click();
  await expect(question).toContainText("samt deiner Notiz");
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await expect(list).toBeChecked();
  await list.click();
  await question.getByRole("button", { name: "Von der Liste nehmen" }).click();
  await expect(question).toBeHidden();
  await expect(list).not.toBeChecked();
});

test("a shared list shows every reader only their own progress", async ({ page, context }) => {
  const id = await createList(page, [knight, celeste, hades]);
  await page.request.patch(`${api}/library/${knight}`, {
    headers: alice,
    data: { status: "completed", rating: 9 },
  });
  await page.goto(`/lists/${id}`);
  await expect(page.getByRole("heading", { name: "1 von 3 abgeschlossen" })).toBeVisible();
  await page.getByRole("button", { name: /^Fehlt dir noch/ }).click();
  await expect(titles(page)).toHaveText(["Celeste", "Hades II"]);
  await page.getByRole("button", { name: "Teilen", exact: true }).click();
  await page.getByRole("button", { name: "Link erstellen" }).click();
  const link = await page.getByLabel("Link", { exact: true }).inputValue();
  expect(link).toMatch(/\/shared\/[0-9a-f-]{36}$/);

  // Without an account: the list, but no progress and no way into the app's own pages.
  await context.clearCookies();
  const html = await (await page.request.get(link)).text();
  expect(html).toContain('property="og:title" content="Top 3"');
  expect(html).toContain('name="robots" content="noindex"');
  await page.goto(link);
  await expect(titles(page)).toHaveText(["Hollow Knight", "Celeste", "Hades II"]);
  await expect(page.getByText("abgeschlossen", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Hollow Knight/ })).toHaveCount(0);

  // Signing in leads back to the list, now with the reader's own numbers.
  await page.getByRole("main").getByRole("link", { name: "Anmelden" }).click();
  await page.getByLabel("E-Mail-Adresse").fill("bob@example.com");
  await page.getByLabel("Passwort", { exact: true }).fill("test-password-only");
  await page.getByRole("main").getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(link);
  await expect(page.getByRole("heading", { name: "0 von 3 abgeschlossen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Liste bearbeiten" })).toHaveCount(0);
  await page.getByRole("link", { name: /^Celeste/ }).click();
  await page.getByRole("link", { name: "Zurück zur Liste" }).click();
  await expect(page).toHaveURL(link);

  // A filter ends when its last game moves to another group.
  await page.getByRole("button", { name: /^Backlog/ }).click();
  await expect(titles(page)).toHaveText(["Celeste"]);
  await page.getByRole("link", { name: /^Celeste/ }).click();
  await expect(page).toHaveURL(/\/games\//);
  await page.request.delete(`${api}/library/${celeste}`, {
    headers: { Authorization: "Bearer bob" },
  });
  await page.getByRole("link", { name: "Zurück zur Liste" }).click();
  await expect(titles(page)).toHaveText(["Hollow Knight", "Celeste", "Hades II"]);

  await page.request.patch(`${api}/lists/${id}`, { headers: alice, data: { shared: false } });
  const gone = await page.goto(link);
  expect(gone?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Diese Liste wird nicht geteilt" })).toBeVisible();
});
