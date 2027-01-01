import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./hydrated-test";

const knight = "10000000-0000-4000-8000-000000000001";
const celeste = "10000000-0000-4000-8000-000000000002";
const fixture = "http://127.0.0.1:9347/control";
// Toasts live in the notification region; Reka repeats their text in a hidden live region.
const toast = (page: Page, text: string | RegExp) =>
  page.getByRole("region", { name: /Benachrichtigungen/ }).getByText(text);

/** The buttons that show and change a value on the detail page. */
const statusButton = (page: Page, name: string) =>
  page.getByRole("group", { name: "Spielstatus" }).getByRole("button", { name, exact: true });
const ratingButton = (page: Page, value: number) =>
  page.getByRole("group", { name: "Bewertung" }).getByRole("button", { name: `${value} von 10` });
const statusTab = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Bereiche der Bibliothek" }).getByRole("link", { name });

test.beforeEach(async ({ context, request }) => {
  await request.post(`${fixture}/reset`);
  await context.addCookies([
    { name: "fixture-user", value: "alice", url: "http://127.0.0.1:9346" },
  ]);
});

test("keyboard suggestion navigation retains the draft through details and return", async ({
  page,
}) => {
  await page.goto("/dashboard?query=Celeste");
  await expect(page.getByRole("heading", { name: "Suchergebnisse für „Celeste“" })).toBeVisible();
  const input = page.getByRole("combobox", { name: "Spiele suchen" });
  await input.fill("Hollow Knight");
  await expect(page.getByRole("option", { name: /^Hollow Knight/ })).toBeVisible();
  await input.press("ArrowDown");
  await expect(page.getByRole("option", { name: /^Hollow Knight/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await input.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/games/${knight}\\?query=Hollow\\+Knight`));
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Zurück zur Suche" }).click();
  await expect(page).toHaveURL(/\/dashboard\?query=Hollow\+Knight$/);
  await expect(page.getByRole("combobox", { name: "Spiele suchen" })).toHaveValue("Hollow Knight");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Spiele suchen" })).toHaveValue("Hollow Knight");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
});

test("the overview is the start page and holds the search", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard$/);
  const overview = page.getByRole("heading", { name: "Gerade läuft nichts." });
  await expect(overview).toBeVisible();
  const input = page.getByRole("combobox", { name: "Spiele suchen" });
  await input.fill("Celeste");
  await page.getByRole("button", { name: "Suche starten" }).click();
  await expect(page).toHaveURL(/\/dashboard\?query=Celeste$/);
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeVisible();
  await expect(overview).toBeHidden();
  const tab = page
    .getByRole("navigation", { name: "Hauptnavigation" })
    .getByRole("link", { name: "Übersicht" });
  await expect(tab).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Suchfeld leeren" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(overview).toBeVisible();
  await expect(input).toBeFocused();

  // Emptying the field by keyboard does the same.
  await page.goto("/dashboard?query=Celeste");
  await input.press("ControlOrMeta+a");
  await input.press("Backspace");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(overview).toBeVisible();
  await expect(input).toBeFocused();

  // Links from before the search moved keep working.
  await page.goto("/?query=Celeste");
  await expect(page).toHaveURL(/\/dashboard\?query=Celeste$/);
  await expect(page.getByRole("heading", { name: "Suchergebnisse für „Celeste“" })).toBeVisible();
  await tab.click();
  await expect(overview).toBeVisible();
  await expect(input).toHaveValue("");
});

test("the search is within reach on every page", async ({ page }) => {
  await page.goto("/library");
  const input = page.getByRole("combobox", { name: "Spiele suchen" });
  // Wide screens show the field in the header, narrow ones a button for it.
  const open = page.getByRole("button", { name: "Suche", exact: true });
  await expect(input.or(open)).toBeVisible();
  if (await open.isVisible()) {
    await expect(input).toBeHidden();
    await open.click();
    await expect(input).toBeFocused();
  }
  await input.fill("Celeste");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\?query=Celeste$/);
  await expect(page.getByRole("heading", { name: "Suchergebnisse für „Celeste“" })).toBeVisible();
});

test("the suggestion popover stays inside the viewport and opens all results", async ({
  page,
}, testInfo) => {
  await page.goto("/dashboard");
  const input = page.getByRole("combobox", { name: "Spiele suchen" });
  await input.fill("Hollow");
  const listbox = page.getByRole("listbox", { name: "Spielvorschläge" });
  await expect(page.getByRole("option", { name: /^Hollow Knight/ })).toBeVisible();
  const box = (await listbox.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  const all = page.getByRole("option", { name: "Alle Ergebnisse für „Hollow“ anzeigen" });
  // Touch devices must keep the field focused through a real tap, not only a mouse click.
  await (testInfo.project.use.hasTouch ? all.tap() : all.click());
  await expect(page).toHaveURL(/\?query=Hollow$/);
  await expect(page.getByRole("heading", { name: "Suchergebnisse für „Hollow“" })).toBeVisible();
  await expect(listbox).toBeHidden();
  await expect(input).toHaveAttribute("aria-expanded", "false");
});

test("the suggestion popover stays above an on-screen keyboard", async ({ page }) => {
  // An on-screen keyboard shrinks only the visual viewport; dvh and the window keep their size.
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0 });
    Object.defineProperty(window, "visualViewport", { value: viewport });
  });
  await page.goto("/dashboard");
  await page.getByRole("combobox", { name: "Spiele suchen" }).fill("Hollow");
  const listbox = page.getByRole("listbox", { name: "Spielvorschläge" });
  await expect(page.getByRole("option", { name: /^Hollow Knight/ })).toBeVisible();
  const keyboardTop = await listbox.evaluate((list) => {
    const viewport = window.visualViewport as unknown as EventTarget & { height: number };
    viewport.height = list.parentElement!.getBoundingClientRect().top + 120;
    viewport.dispatchEvent(new Event("resize"));
    return viewport.height;
  });
  await expect
    .poll(() => listbox.evaluate((list) => list.parentElement!.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(keyboardTop);
});

for (const mode of ["cold", "stored"] as const) {
  test(`a ${mode} search shows stored hits and waits for the final refreshed results`, async ({
    page,
    request,
  }) => {
    await request.post(`${fixture}/config`, {
      data: mode === "cold" ? { pendingSearch: true } : { pendingStoredSearch: true },
    });
    const fullResponseAllowed = Promise.withResolvers<undefined>();
    await page.route(/\/api\/games\?/, async (route) => {
      const response = await route.fetch();
      if (response.ok() && !(await response.json()).refreshPending) {
        await fullResponseAllowed.promise;
      }
      await route.fulfill({ response });
    });
    const pending = page.waitForResponse(
      async (response) =>
        new URL(response.url()).pathname === "/api/games" &&
        (mode === "cold"
          ? response.status() === 503
          : response.status() === 200 && (await response.json()).refreshPending === true),
    );
    const ready = page.waitForResponse(
      async (response) =>
        new URL(response.url()).pathname === "/api/games" &&
        response.status() === 200 &&
        !(await response.json()).refreshPending,
    );
    const results = page.getByRole("region", { name: /Suchergebnisse/ });
    const result = results.getByRole("heading", { name: "Hollow Knight", exact: true });
    try {
      await page.goto("/dashboard?query=Hollow+Knight");
      const response = await pending;
      if (mode === "cold") {
        expect(response.headers()["retry-after"]).toBe("1");
      } else {
        expect(response.status()).toBe(200);
      }
      await expect(result).toBeVisible();
      await expect(results).toHaveAttribute("aria-busy", "true");
    } finally {
      fullResponseAllowed.resolve(undefined);
    }
    await ready;
    await expect(results).toHaveAttribute("aria-busy", "false");
    await expect(result).toBeVisible();
  });
}

test("a status mutation finishing after a filter change reconciles the current view", async ({
  page,
  request,
}) => {
  await request.post(`${fixture}/config`, { data: { holdStatus: true } });
  await page.goto("/library?status=backlog");
  await page.getByLabel("Spielstatus für Hollow Knight").selectOption("completed");
  await expect
    .poll(async () => (await (await request.get(`${fixture}/state`)).json()).statusPending)
    .toBe(true);
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/library" && url.searchParams.get("status") === "played";
  });
  await statusTab(page, "Gespielt").click();
  await expect(page).toHaveURL(/status=played/);
  await expect((await filtered).json()).resolves.toMatchObject({ items: [] });
  await request.post(`${fixture}/release-status`);
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
  await expect(page.getByLabel("Spielstatus für Hollow Knight")).toHaveValue("completed");
  await page.reload();
  await expect(statusTab(page, "Gespielt")).toHaveAttribute("aria-current", "page");
  await expect(statusTab(page, "Gespielt")).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("Spielstatus für Hollow Knight")).toHaveValue("completed");
  await openSettings(page, "Filter");
  await page.getByLabel("Status", { exact: true }).selectOption("Pausiert");
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(statusTab(page, "Gespielt")).toHaveAttribute("aria-current", "page");
});

test("library load and removal failures allow recovery without losing the entry", async ({
  page,
  request,
}) => {
  await request.post(`${fixture}/config`, { data: { failLibrary: true } });
  await page.goto("/library");
  await expect(page.getByText("Die Bibliothek konnte nicht geladen werden.")).toBeVisible();
  await request.post(`${fixture}/config`, { data: { failLibrary: false } });
  await page.getByRole("button", { name: "Erneut versuchen", exact: true }).click();
  const remove = page.getByRole("button", { name: "Hollow Knight entfernen" });
  await remove.click();
  await page.getByRole("dialog").press("Escape");
  await expect(remove).toBeFocused();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await request.post(`${fixture}/config`, { data: { failDelete: true } });
  await remove.click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(
    toast(
      page,
      "„Hollow Knight“: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.",
    ),
  ).toBeVisible();
  await expect(remove).toBeVisible();
  await request.post(`${fixture}/config`, { data: { failDelete: false } });
  await remove.click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(remove).not.toBeVisible();
  await expect(page.getByRole("heading", { name: "Bibliothek", exact: true })).toBeFocused();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Deine Bibliothek wartet auf das erste Spiel" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Spiele entdecken" }).click();
  await expect(page.getByText("Such oben dein erstes Spiel und füge es hinzu.")).toBeVisible();
});

test("the library is searched by title while typing", async ({ page, request }) => {
  await request.patch(`http://127.0.0.1:9347/library/${celeste}`, {
    headers: { authorization: "Bearer alice" },
    data: { favorite: true },
  });
  await page.goto("/library");
  const knightTitle = page.getByRole("heading", { name: "Hollow Knight", exact: true });
  const celesteTitle = page.getByRole("heading", { name: "Celeste", exact: true });
  await expect(knightTitle).toBeVisible();
  const field = page.getByRole("searchbox", { name: "Bibliothek durchsuchen" });
  await field.pressSequentially("cele");
  await expect(page).toHaveURL(/\/library\?query=cele$/);
  await expect(knightTitle).toBeHidden();
  await expect(celesteTitle).toBeVisible();
  await expect(field).toBeFocused();

  // The search stays when the status changes, survives a reload and comes back from a game.
  await statusTab(page, "Wunschliste").click();
  await expect(page).toHaveURL(/query=cele/);
  await expect(page).toHaveURL(/status=wishlist/);
  await page.reload();
  await expect(field).toHaveValue("cele");
  await page.getByRole("link", { name: /Celeste/ }).click();
  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await expect(field).toHaveValue("cele");
  await expect(celesteTitle).toBeVisible();

  await field.fill("zelda");
  await field.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Kein Spiel mit „zelda“ im Titel" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Im Katalog suchen" })).toHaveAttribute(
    "href",
    "/dashboard?query=zelda",
  );
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(field).toHaveValue("");
  // The status is where the user is, not a filter.
  await expect(celesteTitle).toBeVisible();
  await expect(page).toHaveURL(/\/library\?status=wishlist$/);
});

test("a search typed right before leaving does not lead back to the library", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Bibliothek durchsuchen" }).fill("hollow");
  await page.getByRole("link", { name: "Tagebuch", exact: true }).click();
  await expect(page).toHaveURL(/\/diary$/);
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/diary$/);
});

test("logout clears cached ownership before another user signs in", async ({ page }) => {
  // Leaves a kept library behind, which the next user must never see.
  await page.goto("/library");
  await page
    .getByRole("link", { name: /Hollow Knight/ })
    .first()
    .click();
  await expect(statusButton(page, "Backlog")).toBeVisible();
  await page.getByRole("link", { name: "Konto", exact: true }).click();
  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:9346/");
  await page.getByRole("link", { name: "Anmelden", exact: true }).first().click();
  await page.getByLabel("E-Mail-Adresse").fill("bob@example.com");
  await page.getByLabel("Passwort", { exact: true }).fill("test-password-only");
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page).toHaveURL("http://127.0.0.1:9346/dashboard");
  // Nothing of the previous user may show even before the answer arrives.
  const previous = page.getByRole("heading", { name: "Hollow Knight", exact: true });
  await page.route("**/api/library?*", async (route) => {
    await expect(previous).toHaveCount(0);
    await route.continue();
  });
  await page.getByRole("link", { name: "Bibliothek", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeVisible();
  await expect(previous).toHaveCount(0);
});

test("the password changes only with the correct current password", async ({ page }) => {
  await page.goto("/account");
  await expect(page.getByText("alice@example.com")).toBeVisible();
  await page.getByRole("button", { name: "Passwort ändern" }).click();
  await expect(page.getByLabel("Aktuelles Passwort")).toBeFocused();
  await expect(page.getByText("E-Mail-Adresse")).toBeHidden();
  const save = async (current: string) => {
    await page.getByLabel("Aktuelles Passwort").fill(current);
    await page.getByLabel("Neues Passwort").fill("another-long-password");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
  };
  await save("wrong-password");
  await expect(toast(page, "Das aktuelle Passwort stimmt nicht.")).toBeVisible();
  await expect(page.getByLabel("Aktuelles Passwort")).toBeFocused();
  await save("test-password-only");
  await expect(toast(page, "Passwort geändert. Andere Geräte wurden abgemeldet.")).toBeVisible();
  await expect(page.getByLabel("Neues Passwort")).toBeHidden();
  await expect(page.getByRole("button", { name: "Passwort ändern" })).toBeFocused();
});

test("deleting the account needs the password, removes the data and signs out", async ({
  page,
  request,
}) => {
  await page.goto("/account");
  const library = async () =>
    (await (await request.get(`${fixture}/state`)).json()).libraries.alice as unknown[];
  await page.getByRole("button", { name: "Konto löschen" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Konto löschen" }).click();
  await expect(page.getByRole("dialog")).toContainText("Dein Spiel mit allen Bewertungen");
  const password = page.getByLabel("Zur Bestätigung dein Passwort");
  await password.fill("wrong-password");
  await page.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(page.getByRole("alert")).toHaveText("Das aktuelle Passwort stimmt nicht.");
  expect(await library()).toHaveLength(1);

  await password.fill("test-password-only");
  await page.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:9346/");
  await expect(toast(page, "Dein Konto und deine Daten wurden gelöscht.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Anmelden", exact: true }).first()).toBeVisible();
  expect(await library()).toHaveLength(0);
});

test("search results show a favorite set on the game page", async ({ page }) => {
  await page.goto("/dashboard?query=Celeste");
  const favorite = page.getByRole("button", { name: "Celeste als Favorit markieren" });
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await page
    .getByRole("link", { name: /Celeste/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Favorit", exact: true }).click();
  await expect(toast(page, "„Celeste“ als Favorit gespeichert.")).toBeVisible();
  await page.getByRole("link", { name: "Zurück zur Suche" }).click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
});

test("favorites from search and the library stay separate from library state", async ({
  page,
  request,
}) => {
  await page.goto("/dashboard?query=Celeste");
  const favorite = page.getByRole("button", { name: "Celeste als Favorit markieren" });
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  // Pointer devices reveal the toggle on hover and keyboard focus; touch devices always show it.
  const card = page.locator("article", { has: page.getByRole("heading", { name: "Celeste" }) });
  await card.hover();
  await expect(favorite).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await favorite.focus();
  await expect(favorite).toHaveCSS("opacity", "1");
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("In deiner Bibliothek")).toBeVisible();
  const state = await (await request.get(`${fixture}/state`)).json();
  expect(state.libraries.alice).toContainEqual(
    expect.objectContaining({ ownership: "wishlist", status: "backlog", favorite: true }),
  );

  await page.goto("/library");
  await openSettings(page, "Filter");
  const onlyFavorites = page.getByRole("button", { name: "Nur Favoriten" });
  await onlyFavorites.click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/favorite=true/);
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Celeste als Favorit markieren" }).click();
  await expect(toast(page, "„Celeste“ aus Favoriten entfernt.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeHidden();
  await openSettings(page, "Filter");
  await onlyFavorites.click();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Spielstatus für Celeste")).toHaveValue("wishlist");
});

test("the detail page favorites an existing entry without changing its status", async ({
  page,
}) => {
  await page.goto(`/games/${knight}`);
  await expect(statusButton(page, "Backlog")).toBeVisible();
  const favorite = page.getByRole("button", { name: "Favorit" });
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: "Favorit" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goto("/library?favorite=true");
  await expect(page.getByLabel("Spielstatus für Hollow Knight")).toHaveValue("backlog");
});

test("ratings and notes are saved in the detail view and notes render as plain text", async ({
  page,
  request,
}) => {
  page.on("dialog", () => {
    throw new Error("A note must never execute as HTML");
  });
  await page.goto(`/games/${knight}`);
  await expect(statusButton(page, "Backlog")).toBeVisible();
  await ratingButton(page, 8).click();
  await expect(toast(page, "Bewertung gespeichert.")).toBeVisible();
  const text = '<img src=x onerror="alert(1)"> Zweiter Durchlauf mit allen Fähigkeiten';
  const note = page.getByLabel("Persönliche Notiz");
  await note.fill(text);
  await expect(page.locator("#note-length")).toHaveText(`${[...text].length} / 10.000 Zeichen`);
  await page.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(toast(page, "Notiz gespeichert.")).toBeVisible();
  await page.reload();
  await expect(ratingButton(page, 8)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Persönliche Notiz")).toHaveValue(text);
  await expect(page.locator("img[src=x]")).toHaveCount(0);
  const state = await (await request.get(`${fixture}/state`)).json();
  expect(state.libraries.alice).toContainEqual(
    expect.objectContaining({ gameId: knight, status: "backlog", rating: 8, note: text }),
  );

  await page.getByRole("button", { name: "Notiz löschen" }).click();
  await expect(toast(page, "Notiz gelöscht.")).toBeVisible();
  await expect(page.getByLabel("Persönliche Notiz")).toHaveValue("");
  await page.getByRole("button", { name: "Bewertung entfernen" }).click();
  await expect(toast(page, "Bewertung entfernt.")).toBeVisible();
  const cleared = await (await request.get(`${fixture}/state`)).json();
  expect(cleared.libraries.alice).toContainEqual(
    expect.objectContaining({ gameId: knight, rating: null, note: null }),
  );
});

test("the first rating puts a missing game on the wishlist", async ({ page, request }) => {
  await page.goto(`/games/${celeste}`);
  await expect(
    page.getByText("Favorit, Bewertung und Notiz setzen es auf die Wunschliste."),
  ).toBeVisible();
  await ratingButton(page, 6).click();
  await expect(statusButton(page, "Wunschliste")).toHaveAttribute("aria-pressed", "true");
  await expect(toast(page, "Bewertung gespeichert.")).toBeVisible();
  await expect(ratingButton(page, 6)).toHaveAttribute("aria-pressed", "true");
  const state = await (await request.get(`${fixture}/state`)).json();
  expect(state.libraries.alice).toContainEqual(
    expect.objectContaining({ ownership: "wishlist", status: "backlog", rating: 6 }),
  );
});

test("an unsaved note survives the first rating that adds the game", async ({ page }) => {
  await page.goto(`/games/${celeste}`);
  const note = page.getByLabel("Persönliche Notiz");
  await note.fill("Ungespeicherter Entwurf");
  await ratingButton(page, 6).click();
  await expect(statusButton(page, "Wunschliste")).toHaveAttribute("aria-pressed", "true");
  await expect(toast(page, "Bewertung gespeichert.")).toBeVisible();
  await expect(ratingButton(page, 6)).toHaveAttribute("aria-pressed", "true");
  await expect(note).toHaveValue("Ungespeicherter Entwurf");
  await page.getByRole("button", { name: "Favorit" }).click();
  await expect(page.getByRole("button", { name: "Favorit" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(note).toHaveValue("Ungespeicherter Entwurf");
});

test("leaving with an unsaved note asks first", async ({ page }) => {
  await page.goto(`/games/${knight}?returnTo=/library`);
  const note = page.getByLabel("Persönliche Notiz");
  const dialog = page.getByRole("dialog", { name: "Notiz nicht gespeichert" });
  await note.fill("Entwurf");
  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await expect(dialog.getByRole("button", { name: "Weiter bearbeiten" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(note).toHaveValue("Entwurf");

  // A related game uses the same route.
  await page.getByRole("link", { name: /Voidheart Edition/ }).click();
  await dialog.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(page).toHaveURL(new RegExp(`/games/${knight}`));
  await expect(note).toHaveValue("Entwurf");

  // Reloading shows the browser's own prompt.
  const prompt = page.waitForEvent("dialog");
  const reload = page.evaluate(() => location.reload());
  expect((await prompt).type()).toBe("beforeunload");
  await (await prompt).dismiss();
  await reload;
  await expect(note).toHaveValue("Entwurf");

  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await dialog.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page).toHaveURL(/\/library$/);

  // A saved note does not hold anything back.
  await page.goto(`/games/${knight}?returnTo=/library`);
  await note.fill("Fertig");
  await page.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(toast(page, "Notiz gespeichert.")).toBeVisible();
  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await expect(page).toHaveURL(/\/library$/);
});

test("drawing the next game never changes state until the game is explicitly started", async ({
  page,
  request,
}) => {
  const knightState = async () =>
    (await (await request.get(`${fixture}/state`)).json()).libraries.alice.find(
      (item: { gameId: string }) => item.gameId === knight,
    );
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Nächstes Spiel würfeln" }).click();
  await expect(page).toHaveURL(/\/next-game$/);
  await page.getByLabel("Plattform").selectOption({ label: "PC" });
  await expect(page).toHaveURL(/platformId=/);
  await page.getByRole("button", { name: "Würfeln", exact: true }).click();
  const card = page.getByRole("article", { name: "Hollow Knight" });
  await expect(card).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "„Hollow Knight“ gewürfelt." }),
  ).toBeAttached();
  expect(await knightState()).toMatchObject({ status: "backlog", favorite: false, rating: null });

  await page.getByRole("button", { name: "Nochmal würfeln" }).click();
  await expect(
    card.getByText("Das ist das einzige passende Spiel in deinem Backlog."),
  ).toBeVisible();
  expect((await knightState()).status).toBe("backlog");

  await page.getByRole("button", { name: "Jetzt spielen" }).click();
  await expect(page.getByRole("link", { name: "Zur Übersicht" })).toBeFocused();
  await expect(card.getByText("Viel Spaß! Das Spiel steht jetzt auf „Läuft“.")).toBeVisible();
  expect((await knightState()).status).toBe("playing");

  await page.getByRole("button", { name: "Nochmal würfeln" }).click();
  await expect(
    page.getByRole("heading", { name: "Kein Spiel zum Würfeln auf dieser Plattform" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Alle Plattformen" }).click();
  await expect(page).toHaveURL(/\/next-game$/);
  await expect(page.getByRole("button", { name: "Würfeln", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Würfeln", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Kein Spiel zum Würfeln", exact: true }),
  ).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
});

test("the die and its backlog leave out the wishlist", async ({ page, request }) => {
  await request.patch(`http://127.0.0.1:9347/library/${celeste}`, {
    headers: { authorization: "Bearer alice" },
    data: { favorite: true },
  });
  await page.goto("/next-game");
  const backlog = page.getByRole("region", { name: "So lange warten sie" });
  await expect(backlog.getByRole("listitem")).toHaveCount(1);
  await expect(backlog.getByRole("link", { name: /Hollow Knight/ })).toBeVisible();
  await page.getByRole("button", { name: "Würfeln", exact: true }).click();
  await expect(page.getByRole("article", { name: "Hollow Knight" })).toBeVisible();
  await page.getByRole("button", { name: "Nochmal würfeln" }).click();
  await expect(
    page.getByText("Das ist das einzige passende Spiel in deinem Backlog.", { exact: true }),
  ).toBeVisible();
});

test("a game the catalog no longer lists can still be drawn without motion when reduced", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await request.post(`${fixture}/config`, { data: { inactive: true } });
  await page.goto("/next-game");
  const dice = page.getByRole("button", { name: "Würfeln", exact: true });
  await dice.hover();
  await expect(page.locator(".die")).toHaveCSS("transform", "none");
  await dice.click();
  const card = page.getByRole("article", { name: "Hollow Knight" });
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS("animation-name", "none");
  await expect(page.locator(".die")).toHaveCSS("transform", "none");
  await expect(page.locator(".die-cube")).toHaveCSS("transition-duration", "0s");
  await expect(page.getByText("Im Katalog nicht mehr verfügbar.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Jetzt spielen" })).toBeEnabled();
});

test("a failed draw keeps keyboard focus and does not announce the previous game", async ({
  page,
}) => {
  await page.goto("/next-game");
  await page.getByRole("button", { name: "Würfeln", exact: true }).focus();
  await page.keyboard.press("Enter");
  const status = page.getByRole("main").getByRole("status");
  await expect(status).toHaveText("„Hollow Knight“ gewürfelt.");
  await expect(page.getByRole("button", { name: "Nochmal würfeln" })).toBeFocused();
  const nextGameApi = (url: URL) => url.pathname === "/api/library/next-game";
  await page.route(nextGameApi, (route) => route.fulfill({ status: 503 }));
  await page.getByRole("button", { name: "Nochmal würfeln" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Es konnte gerade kein Spiel gewürfelt werden.",
  );
  await expect(status).toHaveText("");
  await page.unroute(nextGameApi);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Nochmal würfeln" })).toBeFocused();
  await expect(status).toContainText("„Hollow Knight“");
});

test("a draw waits for the die to land but adds no delay to slow or failed requests", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/next-game");
  // The frozen clock keeps the die in the air until the test lets time pass.
  await page.clock.pauseAt(Date.now() + 60_000);
  const nextGameApi = (url: URL) => url.pathname === "/api/library/next-game";
  const card = page.getByRole("article", { name: "Hollow Knight" });
  const status = page.getByRole("main").getByRole("status");

  await page.route(nextGameApi, (route) => route.fulfill({ status: 503 }));
  await page.getByRole("button", { name: "Würfeln", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Es konnte gerade kein Spiel gewürfelt werden.",
  );
  await page.unroute(nextGameApi);

  const answered = page.waitForResponse((response) => nextGameApi(new URL(response.url())));
  await page.getByRole("button", { name: "Würfeln", exact: true }).click();
  await (await answered).finished();
  await page.clock.runFor(600);
  await expect(status).toHaveText("Der Würfel rollt …");
  await expect(card).toHaveCount(0);
  await page.clock.runFor(100);
  await expect(card).toBeVisible();

  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(nextGameApi, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Nochmal würfeln" }).click();
  await page.clock.runFor(1000);
  await expect(status).toHaveText("Der Würfel rollt …");
  answer();
  await expect(status).toContainText("„Hollow Knight“");
});

test("status confirmations show one toast over the layout that closes manually and on its own", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await page.goto("/library");
  const select = page.getByLabel("Spielstatus für Hollow Knight");
  await expect(select).toHaveValue("backlog");
  const grid = page.getByRole("main").getByRole("list");
  const toasts = page.getByRole("region", { name: /^Benachrichtigungen/ }).getByRole("listitem");
  const before = await grid.boundingBox();
  await select.evaluate((element) => element.setAttribute("data-mounted", "original"));

  await select.selectOption("playing");
  const playing = toast(page, "„Hollow Knight“: Läuft gespeichert.");
  await expect(playing).toBeVisible();
  expect(await grid.boundingBox()).toEqual(before);
  await expect(select).toHaveAttribute("data-mounted", "original");

  // A repeated action on the same game replaces the toast instead of stacking.
  await select.selectOption("completed");
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
  await expect(toasts).toHaveCount(1);

  const close = page.getByRole("button", { name: "Benachrichtigung schließen" });
  await close.focus();
  await page.keyboard.press("Enter");
  await expect(toasts).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Bibliothek", exact: true })).toBeVisible();

  // Closing by keyboard keeps focus in the toast region, which pauses timers until focus moves on.
  await select.focus();
  await select.selectOption("paused");
  const paused = toasts.filter({ hasText: "Pausiert" });
  await expect(paused).toBeVisible();
  if (testInfo.project.name === "mobile-chromium") {
    const toastBox = (await paused.boundingBox())!;
    const tabBar = (await page.getByRole("navigation", { name: "Hauptnavigation" }).boundingBox())!;
    expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(tabBar.y);
  } else {
    // Hovering pauses the timer; leaving resumes it.
    await paused.hover();
    await page.clock.runFor(7000);
    await expect(paused).toBeVisible();
    await page.mouse.move(0, 0);
  }
  await page.clock.runFor(6000);
  await expect(toasts).toHaveCount(0);
});

test("a confirmed change is still reported after leaving the page", async ({ page, request }) => {
  await request.post(`${fixture}/config`, { data: { holdStatus: true } });
  await page.goto("/library");
  await page.getByLabel("Spielstatus für Hollow Knight").selectOption("completed");
  await expect
    .poll(async () => (await (await request.get(`${fixture}/state`)).json()).statusPending)
    .toBe(true);
  // Navigate inside the app: a full reload would drop the pending write.
  await page.getByRole("link", { name: "Übersicht", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await request.post(`${fixture}/release-status`);
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
});

const knightEntry = async (request: import("@playwright/test").APIRequestContext) =>
  (
    (await (await request.get(`${fixture}/state`)).json()).libraries.alice as {
      gameId: string;
      status: string;
      favorite: boolean;
    }[]
  ).find((item) => item.gameId === knight);

const startKnight = (request: import("@playwright/test").APIRequestContext) =>
  request.patch(`http://127.0.0.1:9347/library/${knight}`, {
    headers: { authorization: "Bearer alice" },
    data: { status: "playing" },
  });

test("the detail page changes the status and removes a library game", async ({ page, request }) => {
  await page.goto(`/games/${knight}?returnTo=/library`);
  await expect(statusButton(page, "Backlog")).toHaveAttribute("aria-pressed", "true");
  await statusButton(page, "Läuft").click();
  await expect(toast(page, "„Hollow Knight“: Läuft gespeichert.")).toBeVisible();
  expect((await knightEntry(request))?.status).toBe("playing");

  // A failed write shows the new status at once and restores the previous one.
  await request.post(`${fixture}/config`, { data: { failStatus: true } });
  const completed = statusButton(page, "Abgeschlossen");
  await completed.click();
  await expect(
    toast(
      page,
      "„Hollow Knight“: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.",
    ),
  ).toBeVisible();
  await expect(completed).toHaveAttribute("aria-pressed", "false");
  await expect(statusButton(page, "Läuft")).toHaveAttribute("aria-pressed", "true");

  await request.post(`${fixture}/config`, { data: { failStatus: false } });
  await completed.focus();
  await page.keyboard.press("Enter");
  await expect(completed).toHaveAttribute("aria-pressed", "true");
  await expect(completed).toBeFocused();
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
  expect((await knightEntry(request))?.status).toBe("completed");

  await statusButton(page, "Läuft").click();
  await expect(page.getByRole("button", { name: "Ins Tagebuch eintragen" })).toBeVisible();
  await expect.poll(async () => (await knightEntry(request))?.status).toBe("playing");
  const remove = page.getByRole("button", { name: "Aus Bibliothek entfernen" });
  await remove.click();
  await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(remove).toBeFocused();
  await request.post(`${fixture}/config`, { data: { failDelete: true } });
  await remove.press("Enter");
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).press("Enter");
  await expect(toast(page, /Die Änderung konnte nicht gespeichert werden/)).toBeVisible();
  await expect(remove).toBeFocused();
  await request.post(`${fixture}/config`, { data: { failDelete: false } });
  const review = page.locator('section[aria-labelledby="personal-review-title"]');
  await review.evaluate((element) => {
    element.addEventListener("transitionrun", (event) => {
      if (
        event.target === element &&
        event instanceof TransitionEvent &&
        event.propertyName === "transform"
      ) {
        element.setAttribute("data-moved", "true");
      }
    });
  });
  const listAction = page.getByRole("button", { name: "Zu Liste hinzufügen" });
  await listAction.evaluate((button) => {
    const action = button.parentElement;
    action?.addEventListener("transitionrun", (event) => {
      if (
        event.target === action &&
        event instanceof TransitionEvent &&
        event.propertyName === "transform"
      ) {
        button.setAttribute("data-moved", "true");
      }
    });
  });
  await remove.click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(toast(page, "„Hollow Knight“ wurde entfernt.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Zu deiner Bibliothek hinzufügen" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeFocused();
  await expect(review).toHaveAttribute("data-moved", "true");
  await expect(listAction).toHaveAttribute("data-moved", "true");
  expect(await knightEntry(request)).toBeUndefined();
});

test("a status adds a game, and the wishlist takes its place", async ({ page, request }) => {
  const celesteEntry = async () =>
    (await (await request.get(`${fixture}/state`)).json()).libraries.alice.find(
      (item: { gameId: string }) => item.gameId === celeste,
    );
  await page.goto(`/games/${celeste}`);
  await expect(page.getByLabel("Besitz")).toHaveCount(0);
  await statusButton(page, "Wunschliste").click();
  await expect(toast(page, "„Celeste“: Wunschliste gespeichert.")).toBeVisible();
  await expect(statusButton(page, "Wunschliste")).toHaveAttribute("aria-pressed", "true");
  // Only a game the user has is owned or part of a subscription.
  await expect(page.getByLabel("Plattform")).toBeVisible();
  await expect(page.getByLabel("Besitz")).toHaveCount(0);

  await page.goto("/library?status=backlog");
  const games = page.getByRole("article");
  await expect(games).toHaveCount(1);
  await expect(games).toContainText("Hollow Knight");
  const tabs = page.getByRole("navigation", { name: "Bereiche der Bibliothek" });
  await expect(tabs.getByRole("link")).toHaveText([
    /Alle\s+2/,
    /Wunschliste\s+1/,
    /Backlog\s+1/,
    /Läuft\s+0/,
    /Gespielt\s+0/,
    "Listen",
  ]);
  // Every tab is in reach in one row, also on a narrow phone.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: Math.min(viewport.width, 360), height: viewport.height });
  const rows = await tabs
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
  expect(new Set(rows).size).toBe(1);
  await page.setViewportSize(viewport);

  await tabs.getByRole("link", { name: "Wunschliste" }).click();
  await page.getByLabel("Spielstatus für Celeste").selectOption("Backlog");
  await expect(page.getByRole("heading", { name: "Noch keine Wünsche" })).toBeVisible();
  expect(await celesteEntry()).toMatchObject({ ownership: "owned", status: "backlog" });
});

test("the detail page changes ownership and platform of a library game", async ({
  page,
  request,
}) => {
  await page.goto(`/games/${knight}`);
  const ownership = page.getByLabel("Besitz");
  const platform = page.getByLabel("Plattform");
  await expect(ownership).toHaveValue("owned");
  await expect(platform.locator("option:checked")).toHaveText("PC");
  await ownership.focus();
  await ownership.selectOption("subscription");
  await expect(toast(page, "„Hollow Knight“: Abonnement gespeichert.")).toBeVisible();
  await expect(page.getByText("Abonnement · PC")).toBeVisible();
  await expect(ownership).toBeFocused();
  await platform.selectOption({ label: "Ohne Plattform" });
  await expect(toast(page, "„Hollow Knight“: Ohne Plattform gespeichert.")).toBeVisible();
  expect(await knightEntry(request)).toMatchObject({
    ownership: "subscription",
    platformId: null,
    status: "backlog",
  });

  // A failed write restores the saved value.
  const entryApi = `**/api/library/${knight}`;
  await page.route(entryApi, (route) => route.fulfill({ status: 503 }));
  await platform.selectOption({ label: "PC" });
  await expect(
    toast(
      page,
      "„Hollow Knight“: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.",
    ),
  ).toBeVisible();
  await expect(platform).toHaveValue("");
  await page.unroute(entryApi);
  await platform.selectOption({ label: "PC" });
  await expect(toast(page, "„Hollow Knight“: PC gespeichert.")).toBeVisible();
  await page.reload();
  await expect(ownership).toHaveValue("subscription");
  await expect(platform.locator("option:checked")).toHaveText("PC");
});

test("the detail page takes the library entry from the game response", async ({ page }) => {
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "GET" && request.url().includes("/api/library/")) {
      reads.push(request.url());
    }
  });
  await page.goto("/library");
  await page
    .getByRole("link", { name: /Hollow Knight/ })
    .first()
    .click();
  await expect(statusButton(page, "Backlog")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Aus Bibliothek entfernen" }).click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Zu deiner Bibliothek hinzufügen" }),
  ).toBeVisible();
  expect(reads.filter((url) => url.endsWith(`/${knight}`))).toEqual([]);
});

test("the detail page blocks removal while a personal-data write is pending", async ({ page }) => {
  // A late rating write would recreate the entry after the DELETE.
  let release: (() => void) | undefined;
  await page.route(`**/api/library/${knight}`, async (route) => {
    if (route.request().method() !== "PATCH") {
      return route.continue();
    }
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.continue();
  });
  await page.goto(`/games/${knight}`);
  const remove = page.getByRole("button", { name: "Aus Bibliothek entfernen" });
  await expect(remove).toBeEnabled();
  await ratingButton(page, 8).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await expect(remove).toBeDisabled();
  release?.();
  await expect(toast(page, "Bewertung gespeichert.")).toBeVisible();
  await expect(remove).toBeEnabled();
});

test("library cards complete a game with a quick action", async ({ page, request }, testInfo) => {
  await page.goto("/library");
  const select = page.getByLabel("Spielstatus für Hollow Knight");
  await expect(select).toHaveValue("backlog");
  const complete = page.getByRole("button", { name: "Hollow Knight abschließen" });
  if (testInfo.project.name === "mobile-chromium") {
    // Three covers share a phone's width, so the status below the cover is the way there.
    await expect(complete).toBeHidden();
    await select.selectOption("completed");
    await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
    expect((await knightEntry(request))?.status).toBe("completed");
    return;
  }
  await expect(complete).toHaveCSS("opacity", "0");
  await page.locator("article", { has: select }).hover();
  await expect(complete).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await expect(complete).toHaveCSS("opacity", "0");
  await complete.focus();
  await expect(complete).toHaveCSS("opacity", "1");
  await complete.click();
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
  await expect(select).toHaveValue("completed");
  await expect(complete).toBeHidden();
  await expect(select).toBeFocused();
  expect((await knightEntry(request))?.status).toBe("completed");
});

test("the overview completes a running game optimistically and rolls back failures", async ({
  page,
  request,
}) => {
  await startKnight(request);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Hollow Knight", level: 1 })).toBeVisible();
  const status = page.getByRole("group", { name: "Spielstatus" });
  const complete = status.getByRole("button", { name: "Abgeschlossen" });

  await request.post(`${fixture}/config`, { data: { failStatus: true } });
  await complete.click();
  await expect(
    toast(
      page,
      "„Hollow Knight“: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.",
    ),
  ).toBeVisible();
  await expect(complete).toHaveAttribute("aria-pressed", "false");
  expect((await knightEntry(request))?.status).toBe("playing");

  await request.post(`${fixture}/config`, { data: { failStatus: false } });
  await complete.click();
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Gerade läuft nichts." })).toBeFocused();
  expect((await knightEntry(request))?.status).toBe("completed");
});

test("the overview moves discovery up when the anniversary entry is removed", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startKnight(request);
  await request.post(`${fixture}/config`, { data: { showCharts: true } });
  const anniversary = new Date();
  anniversary.setDate(anniversary.getDate() - 365);
  const event = await request.post("http://127.0.0.1:9347/library/events", {
    headers: { authorization: "Bearer alice" },
    data: { gameId: knight, occurredAt: anniversary.toISOString() },
  });
  expect(event.ok()).toBe(true);
  await page.goto("/dashboard");
  const recent = page.getByRole("region", { name: "Neu erschienen" });
  await recent.evaluate((element) => {
    const rows = element.parentElement;
    rows?.addEventListener("transitionrun", (event) => {
      if (
        event.target === rows &&
        event instanceof TransitionEvent &&
        event.propertyName === "transform"
      ) {
        element.setAttribute("data-moved", "true");
      }
    });
  });
  await page
    .getByRole("region", { name: "Vor einem Jahr um diese Zeit" })
    .getByRole("button", { name: /^Eintrag löschen/ })
    .click();
  await page
    .getByRole("dialog", { name: "Eintrag löschen?" })
    .getByRole("button", { name: "Eintrag löschen" })
    .click();
  await expect(recent).toHaveAttribute("data-moved", "true");
  await expect(page.getByRole("main")).toBeFocused();
});

test("the overview offers the actions of the game page and opens listed games", async ({
  page,
  request,
}) => {
  await startKnight(request);
  await page.goto("/dashboard");
  const favorite = page.getByRole("button", { name: "Favorit", exact: true });
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await knightEntry(request))?.favorite).toBe(true);

  await page
    .getByRole("group", { name: "Spielstatus" })
    .getByRole("button", { name: "Pausiert" })
    .click();
  const paused = page.getByRole("region", { name: "Pausiert" });
  await paused.getByRole("link", { name: /Hollow Knight/ }).click();
  await expect(page).toHaveURL(new RegExp(`/games/${knight}\\?returnTo=/dashboard$`));
  await expect(page.getByRole("link", { name: "Zurück zur Übersicht" })).toBeVisible();
  expect((await knightEntry(request))?.status).toBe("paused");
});

test("the overview lists a few started games and leads to all", async ({ page, request }) => {
  await startKnight(request);
  // Six running games, copied from the one the API knows.
  await page.route("**/api/library?status=playing*", async (route) => {
    const body = (await (await route.fetch()).json()) as {
      items: { gameId: string; id: string; game: { id: string; title: string } }[];
    };
    const [first] = body.items;
    const copies = Array.from({ length: 5 }, (_, index) => {
      const id = `60000000-0000-4000-8000-00000000000${index}`;
      return { ...first!, id, gameId: id, game: { ...first!.game, id, title: `Kopie ${index}` } };
    });
    await route.fulfill({ json: { ...body, items: [first, ...copies] } });
  });
  await page.goto("/dashboard");
  const others = page.getByRole("region", { name: "Auch angefangen" });
  await expect(others.getByRole("listitem")).toHaveCount(4);

  await page.unrouteAll({ behavior: "wait" });
  await others.getByRole("link", { name: "Alle laufenden" }).click();
  await expect(page).toHaveURL(/\/library\?status=playing$/);
});

test("the overview survives a failing diary and a failing library", async ({ page, request }) => {
  await startKnight(request);
  await request.post(`${fixture}/config`, { data: { showCharts: true } });
  let failing = true;
  await page.route("**/api/library/events*", (route) =>
    failing ? route.fulfill({ status: 503, json: {} }) : route.continue(),
  );
  await page.goto("/dashboard");
  await expect(page.getByRole("alert")).toContainText("Dein Tagebuch konnte nicht geladen werden.");
  await expect(page.getByRole("heading", { name: "Hollow Knight", level: 1 })).toBeVisible();
  failing = false;
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByText("Dein Tagebuch konnte nicht geladen werden.")).toHaveCount(0);

  await request.post(`${fixture}/config`, { data: { failLibrary: true } });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Übersicht nicht verfügbar" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Neu erschienen" })).toBeVisible();
});

test("the overview asks again while the lists of games are still loading", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/games/charts", async (route) => {
    calls++;
    await route.fulfill({
      json: { recent: [], upcoming: [], played: [], refreshPending: calls < 2 },
    });
  });
  await page.goto("/dashboard");
  await expect.poll(() => calls, { timeout: 10_000 }).toBe(2);
});

test("a logged day shows on the overview, in the diary and on the game page", async ({
  page,
  request,
}) => {
  await startKnight(request);
  await page.goto("/dashboard");
  const note = "Endlich an den Mantis Lords vorbei.";
  const played = page.getByRole("button", { name: "Ins Tagebuch eintragen" });
  const dialog = page.getByRole("dialog", { name: "Ins Tagebuch eintragen" });
  const field = dialog.getByLabel("Notiz (optional)");
  await played.click();
  await field.fill(note);
  await field.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(played).toBeFocused();
  await played.click();
  await expect(field).toHaveValue(note);
  await page.route("**/api/library/events", (route) => route.abort(), { times: 1 });
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Eintragen" })).toBeFocused();
  // The note also outlasts a look at the game's page, which opens the same dialog.
  await field.press("Escape");
  await page
    .getByRole("region", { name: "Aktuelles Spiel" })
    .getByRole("link", { name: "Hollow Knight öffnen" })
    .click();
  await expect(page).toHaveURL(/\/games\//);
  await played.click();
  await expect(field).toHaveValue(note);
  await field.press("Escape");
  await page.goBack();
  await played.click();
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(toast(page, "„Hollow Knight“: Steht im Tagebuch.")).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(played).toBeFocused();
  await expect(page.getByRole("region", { name: "Aktuelles Spiel" })).toContainText(note);

  await page.getByRole("navigation").getByRole("link", { name: "Tagebuch" }).click();
  await expect(page).toHaveURL(/\/diary$/);
  await expect(page.getByText("Einen Tag gespielt.")).toBeVisible();
  const entries = page.getByRole("main").getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(entries.filter({ hasText: "Gespielt" })).toContainText(note);

  // A month on the shelf leads to its entries.
  await page
    .getByRole("navigation", { name: "Monate" })
    .getByRole("link", { name: / 1 Tag gespielt$/ })
    .click();
  await expect(page).toHaveURL(/\/diary#month-\d+$/);

  await entries.first().getByRole("link", { name: "Hollow Knight" }).click();
  const story = page.getByRole("region", { name: "Verlauf" });
  await expect(story.getByRole("listitem").filter({ hasText: note })).toBeVisible();
  await expect(story.getByRole("listitem").last()).toContainText("Hinzugefügt");
  await expect(page.getByRole("link", { name: "Zurück zum Tagebuch" })).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Hauptnavigation" })
      .getByRole("link", { name: "Tagebuch" }),
  ).toHaveAttribute("aria-current", "page");
});

test("a day played earlier is logged with its date", async ({ page, request }) => {
  await startKnight(request);
  await page.goto("/dashboard");
  const played = page.getByRole("button", { name: "Ins Tagebuch eintragen" });
  const dialog = page.getByRole("dialog", { name: "Ins Tagebuch eintragen" });
  const day = dialog.getByLabel("Gespielt am");
  const inDays = (days: number) =>
    page.evaluate((count) => {
      const date = new Date();
      date.setDate(date.getDate() + count);
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, "0"))
        .join("-");
    }, days);
  await played.click();
  await expect(day).toHaveValue(await inDays(0));
  // Tomorrow is not played yet, so the browser keeps the dialog open.
  await day.fill(await inDays(1));
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(dialog).toBeVisible();
  await day.fill("2025-12-31");
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/games/10000000-0000-4000-8000-000000000001");
  // It was played before it was added to the library.
  const story = page.getByRole("region", { name: "Verlauf" }).getByRole("listitem");
  await expect(story.last()).toContainText("Gespielt");
  await expect(story.last().locator("time")).toContainText("31");
});

test("the statistics count the collection and the year and lead into the library", async ({
  page,
  request,
}) => {
  await startKnight(request);
  await request.patch(`http://127.0.0.1:9347/library/${knight}`, {
    headers: { authorization: "Bearer alice" },
    data: { status: "completed", rating: 8 },
  });
  await page.goto("/diary");
  await page
    .getByRole("navigation", { name: "Tagebuch" })
    .getByRole("link", { name: "Statistik" })
    .click();
  await expect(page).toHaveURL(/\/diary\/stats$/);
  await expect(
    page.getByRole("heading", { name: "Ein Spiel, und das ist geschafft.", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Hauptnavigation" })
      .getByRole("link", { name: "Tagebuch" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("8, Richtig gut: 1")).toBeAttached();
  await expect(page.getByText("Im Schnitt 8, also „Richtig gut“.")).toBeVisible();

  await page
    .getByRole("region", { name: "Am meisten gespielt" })
    .getByRole("link", { name: /Hollow Knight/ })
    .click();
  await page.getByRole("link", { name: "Zurück zur Statistik" }).click();
  await page.getByRole("link", { name: /^Jahr \d+$/ }).click();
  await expect(page.getByText("Aus diesem Jahr gibt es keine gespielten Tage.")).toBeVisible();
  // The diary shows the same year.
  await page
    .getByRole("navigation", { name: "Tagebuch" })
    .getByRole("link", { name: "Einträge" })
    .click();
  await expect(page.getByText("Aus diesem Jahr gibt es keine Einträge.")).toBeVisible();

  await page.goto("/diary/stats");
  await page
    .getByRole("region", { name: "Wo deine Spiele stehen" })
    .getByRole("link", { name: "Abgeschlossen" })
    .click();
  await expect(page).toHaveURL(/\/library\?status=completed$/);
});

test("the overview shows what is new in games and leads there and back", async ({
  page,
  request,
}) => {
  await request.post(`${fixture}/config`, { data: { showCharts: true } });
  await page.goto("/dashboard");
  const recent = page.getByRole("region", { name: "Neu erschienen" });
  await expect(recent.getByRole("listitem")).toContainText("4. Dezember");
  await expect(
    page.getByRole("region", { name: "Wird gerade viel gespielt" }).getByRole("listitem"),
  ).toContainText("Hades II");
  // A chart without games leaves no empty section.
  await expect(page.getByRole("heading", { name: "Kommt bald" })).toHaveCount(0);
  await recent.getByRole("link", { name: /Silksong/ }).click();
  await expect(page.getByRole("heading", { name: "Hollow Knight: Silksong" })).toBeVisible();
  await page.getByRole("link", { name: "Zurück zur Übersicht" }).click();
  await expect(recent).toBeVisible();
});

test("a list of new games loads on while scrolling and keeps the place", async ({
  page,
  request,
}) => {
  await request.post(`${fixture}/config`, { data: { showCharts: true } });
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Mehr anzeigen: Neu erschienen" }).click();
  await expect(page.getByRole("heading", { name: "Neu erschienen", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Übersicht" }),
  ).toHaveAttribute("aria-current", "page");
  const games = page.getByRole("main").getByRole("listitem");
  await expect(games.filter({ hasText: "In deiner Bibliothek" })).toContainText("Hollow Knight");
  await games.nth(23).scrollIntoViewIfNeeded();
  await expect(games).toHaveCount(30);
  await expect(page.getByText("Spiele werden geladen")).toHaveCount(0);

  const last = page.getByRole("link", { name: /Neuheit 30/ });
  await last.click();
  await expect(page.getByRole("heading", { name: "Neuheit 30" })).toBeVisible();
  await page.getByRole("link", { name: "Zurück zu „Neu erschienen“" }).click();
  await expect(games).toHaveCount(30);
  await expect(last).toBeInViewport();
});

/** Opens one of the library's windows with settings. */
const openSettings = (page: Page, name: "Filter" | "Anzeige") =>
  page.getByRole("button", { name: new RegExp(`^${name}( \\d)?$`) }).click();

test("the wishlist shows when its games come out", async ({ page, request }) => {
  for (const [game, title] of [
    ["10000000-0000-4000-8000-000000000003", "Silksong"],
    ["10000000-0000-4000-8000-000000000004", "Hades II"],
  ]) {
    const added = await request.post("http://127.0.0.1:9347/library", {
      headers: { authorization: "Bearer alice" },
      data: { gameId: game, ownership: "wishlist" },
    });
    expect(added.status(), title).toBe(201);
  }
  await page.goto("/dashboard");
  const row = page.getByRole("region", { name: "Deine Wunschliste" });
  // Hades II has been out for long.
  await expect(row.getByRole("listitem")).toHaveCount(1);
  await expect(row.getByRole("listitem")).toContainText("1. Quartal 2099");
  await row.getByRole("link", { name: "Mehr anzeigen: Deine Wunschliste" }).click();
  const tabs = page.getByRole("navigation", { name: "Bereiche der Bibliothek" });
  await expect(tabs.getByRole("link", { name: "Wunschliste 2" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(tabs.getByRole("link", { name: "Wunschliste 2" })).toBeInViewport({ ratio: 1 });
  const games = page.getByRole("article");
  await expect(games).toHaveCount(2);
  await expect(games.first()).toContainText("1.\u00a0Quartal 2099");
  // The wishlist is one list; what to see is up to the filter.
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
  await openSettings(page, "Filter");
  await page.getByLabel("Termin").selectOption("Schon erschienen");
  await expect(games).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Filter 1", exact: true })).toBeFocused();
  await games
    .getByRole("link", { name: /Hades II/ })
    .first()
    .click();
  await expect(page.getByText("Erschienen am 25. September 2025").last()).toBeVisible();
  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await openSettings(page, "Filter");
  await expect(page.getByLabel("Termin")).toHaveValue("released");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(games).toHaveCount(2);
  await openSettings(page, "Anzeige");
  await page.getByLabel("Sortierung").selectOption("Zuletzt hinzugefügt");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/status=wishlist&sort=newest$/);
  // Another tab has its own order and no filter by release.
  await tabs.getByRole("link", { name: "Alle" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(games).toHaveCount(3);
  await expect(page.getByLabel("Termin")).toHaveCount(0);
});

/** Records for each page change whether the cover of a game flew from one page to the other. */
async function recordFlights(page: Page) {
  await page.addInitScript(() => {
    const flights: string[] = [];
    Object.assign(window, { flights });
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (update) => {
      const transition = start(update);
      void transition.ready.then(() => {
        const parts = document
          .getAnimations()
          .map(({ effect }) => (effect as KeyframeEffect).pseudoElement ?? "");
        const flown = parts
          .map((part) => /-old\((cover-.+)\)/.exec(part)?.[1])
          .filter((name) => name && parts.includes(`::view-transition-new(${name})`));
        flights.push([...new Set(flown)].join(" "));
      });
      return transition;
    };
  });
  return () => page.evaluate(() => (window as unknown as { flights: string[] }).flights);
}

const flightsFrom: {
  from: string;
  url: string;
  open: (page: Page) => Locator;
  prepare?: (page: Page) => Promise<unknown>;
  playing?: boolean;
}[] = [
  {
    from: "the current game",
    url: "/dashboard",
    playing: true,
    open: (page) => page.getByRole("link", { name: "Hollow Knight öffnen" }),
  },
  {
    from: "the search results",
    url: "/dashboard?query=Hollow",
    open: (page) =>
      page
        .getByRole("listitem")
        .getByRole("link", { name: /Hollow Knight/ })
        .first(),
  },
  {
    from: "the library",
    url: "/library",
    open: (page) => page.getByRole("link", { name: /Hollow Knight/ }).first(),
  },
  {
    from: "a list of games",
    url: "/charts/recent",
    open: (page) => page.getByRole("link", { name: /Neuheit 5/ }),
  },
  {
    from: "a title in the diary",
    url: "/diary",
    playing: true,
    open: (page) => page.getByRole("main").getByRole("link", { name: "Hollow Knight" }).first(),
  },
  {
    from: "the statistics",
    url: "/diary/stats",
    playing: true,
    open: (page) => page.getByRole("link", { name: /^Hollow Knight/ }),
  },
  {
    from: "the waiting games",
    url: "/next-game",
    open: (page) => page.getByRole("listitem").getByRole("link", { name: /Hollow Knight/ }),
  },
  {
    from: "the drawn game",
    url: "/next-game",
    prepare: (page) => page.getByRole("button", { name: "Würfeln", exact: true }).click(),
    open: (page) => page.getByRole("link", { name: "Spieldetails" }),
  },
];
for (const { from, url, open, prepare, playing } of flightsFrom) {
  test(`the cover flies from ${from} to its page and back`, async ({ page, request }) => {
    await request.post(`${fixture}/config`, { data: { showCharts: true } });
    if (playing) {
      await startKnight(request);
    }
    const flights = await recordFlights(page);
    await page.goto(url);
    await prepare?.(page);
    const game = /games\/([^?]+)/.exec((await open(page).getAttribute("href")) ?? "")?.[1];
    await open(page).click();
    await expect.poll(flights).toEqual([`cover-${game}`]);
    await expect(page.getByRole("heading", { name: "Deine Bewertung" })).toBeVisible();
    await page.getByRole("link", { name: /^Zurück/ }).click();
    await expect.poll(flights).toEqual([`cover-${game}`, `cover-${game}`]);
    await expect(open(page)).toBeVisible();
    // The browser's own buttons take the same way.
    await page.goForward();
    await expect.poll(async () => (await flights()).at(2)).toBe(`cover-${game}`);
    await page.goBack();
    await expect.poll(async () => (await flights()).at(3)).toBe(`cover-${game}`);
  });
}

test("the cover of a related game flies there and back", async ({ page }) => {
  const flights = await recordFlights(page);
  await page.goto("/library");
  await page
    .getByRole("link", { name: /Hollow Knight/ })
    .first()
    .click();
  const related = page
    .getByRole("region", { name: /Editionen/ })
    .getByRole("link")
    .first();
  const id = /games\/([^?]+)/.exec((await related.getAttribute("href")) ?? "")?.[1];
  await related.click();
  await expect.poll(async () => (await flights()).at(1)).toBe(`cover-${id}`);
  await page.goBack();
  await expect.poll(async () => (await flights()).at(2)).toBe(`cover-${id}`);
  await page.goBack();
  await expect.poll(async () => (await flights()).at(3)).toBe(`cover-${knight}`);
});

test("a discarded note is gone when the user comes back to the game", async ({ page }) => {
  await page.goto("/library");
  await page
    .getByRole("link", { name: /Hollow Knight/ })
    .first()
    .click();
  const note = page.getByRole("textbox", { name: "Persönliche Notiz" });
  await note.fill("Entwurf");
  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /verwerfen|verlassen/i })
    .click();
  await expect(page).toHaveURL(/\/library$/);
  await page.goForward();
  await expect(note).toHaveValue("");
});

test("the opened cover travels to the game page and back to its place", async ({
  page,
  request,
}) => {
  await request.post(`${fixture}/config`, { data: { showCharts: true } });
  await page.goto("/dashboard");
  // Records whether the cover was on both pages of each view transition.
  await page.evaluate((id) => {
    const travels: boolean[] = [];
    Object.assign(window, { travels });
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (update) => {
      const transition = start(update);
      void transition.ready.then(() => {
        const parts = document
          .getAnimations()
          .map(({ effect }) => (effect as KeyframeEffect).pseudoElement);
        travels.push(
          ["old", "new"].every((side) => parts.includes(`::view-transition-${side}(cover-${id})`)),
        );
      });
      return transition;
    };
  }, "10000000-0000-4000-8000-000000000004");
  const travels = () => page.evaluate(() => (window as unknown as { travels: boolean[] }).travels);
  const game = page.getByRole("link", { name: /Hades II/ });
  // The page must not need the game's details to show its cover.
  await page.route("**/api/games/10000000-*", async (route) => {
    await expect.poll(travels).toEqual([true]);
    await route.continue();
  });
  await game.click();
  await expect(page.getByRole("heading", { name: "Hades II" })).toBeVisible();
  await expect.poll(travels).toEqual([true]);
  await expect(page.getByText("Spieldetails werden geladen")).toBeHidden();

  await page.getByRole("link", { name: "Zurück zur Übersicht" }).click();
  await expect.poll(travels).toEqual([true, true]);
  await expect(game).toBeInViewport();
});

test("a list shows what changed while a game was open", async ({ page }) => {
  await page.goto("/library?status=backlog");
  await page
    .getByRole("link", { name: /Hollow Knight/ })
    .first()
    .click();
  await statusButton(page, "Pausiert").click();
  await expect(toast(page, /Pausiert gespeichert/)).toBeVisible();
  await page.getByRole("link", { name: "Zurück zur Bibliothek" }).click();
  await expect(page).toHaveURL(/\/library\?status=backlog$/);
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toHaveCount(0);
});

test("a list of games recovers from a failed page and rejects unknown lists", async ({
  page,
  request,
}) => {
  await request.post(`${fixture}/config`, { data: { showCharts: true } });
  let failing = true;
  await page.route("**/api/games/charts/recent?cursor=*", (route) =>
    failing ? route.fulfill({ status: 503, json: {} }) : route.continue(),
  );
  await page.goto("/charts/recent");
  const games = page.getByRole("main").getByRole("listitem");
  await expect(games).toHaveCount(24);
  await games.nth(23).scrollIntoViewIfNeeded();
  await expect(page.getByRole("alert")).toHaveText("Weitere Spiele konnten nicht geladen werden.");
  await expect(games).toHaveCount(24);
  failing = false;
  await page.getByRole("button", { name: "Erneut laden" }).click();
  await expect(games).toHaveCount(30);

  await page.goto("/charts/played");
  await expect(page.getByText("Gerade gibt es hier nichts zu zeigen.")).toBeVisible();
  expect((await page.goto("/charts/best"))?.status()).toBe(404);
});

test("a diary entry is only deleted after confirming it in the dialog", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startKnight(request);
  await page.goto("/diary");
  const entries = page.getByRole("main").getByRole("listitem");
  await expect(entries).toHaveCount(1);
  await page.locator("section[aria-labelledby^='month-']").evaluate((month) => {
    month.addEventListener("transitionrun", (event) => {
      if (
        event.target === month &&
        event instanceof TransitionEvent &&
        event.propertyName === "opacity"
      ) {
        document.documentElement.dataset.diaryTransition = "started";
      }
    });
  });
  await entries.hover();
  await entries.getByRole("button", { name: /^Eintrag löschen/ }).click();
  const dialog = page.getByRole("dialog", { name: "Eintrag löschen?" });
  await expect(dialog).toHaveCSS("opacity", "1");
  await dialog.evaluate((element) => {
    element.addEventListener("transitionrun", (event) => {
      if (
        event instanceof TransitionEvent &&
        event.propertyName === "opacity" &&
        !element.hasAttribute("open")
      ) {
        document.documentElement.dataset.deleteDialogTransition = "started";
      }
    });
  });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-delete-dialog-transition", "started");
  await expect(dialog).toBeHidden();
  await expect(entries).toHaveCount(1);
  await expect(entries.getByRole("button", { name: /^Eintrag löschen/ })).toBeFocused();
  await entries.getByRole("button", { name: /^Eintrag löschen/ }).click();
  await dialog.getByRole("button", { name: "Eintrag löschen" }).click();
  await expect(toast(page, "Eintrag gelöscht.")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-diary-transition", "started");
  await expect(entries).toHaveCount(0);
  await expect(page.getByRole("main")).toBeFocused();
  await page.reload();
  await expect(page.getByText("Noch steht hier nichts.")).toBeVisible();
  // Deleting the entry leaves the game as it is.
  expect((await knightEntry(request))?.status).toBe("playing");
});

test("library settings animate out and return focus to their trigger", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/library");
  for (const name of ["Filter", "Anzeige"] as const) {
    const trigger = page.getByRole("button", { name, exact: true });
    await openSettings(page, name);
    const panel = page.getByRole("dialog", { name, exact: true });
    await panel.evaluate((element) => {
      element.addEventListener("animationstart", (event) => {
        if (
          event instanceof AnimationEvent &&
          event.animationName.startsWith("toolbar-popover-out")
        ) {
          document.documentElement.dataset.closedSettings =
            element.getAttribute("aria-label") ?? "";
        }
      });
    });
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).toHaveAttribute("data-closed-settings", name);
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

test("the filter stays open when opened and traversed with the keyboard", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/library");
  const trigger = page.getByRole("button", { name: "Filter", exact: true });
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name: "Filter", exact: true });
  await expect(panel.getByLabel("Plattform")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(panel.locator(":focus")).toHaveCount(1);
  expect(await panel.evaluate((element) => element.getAnimations().length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("the last library shelf fades out with its card", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/library");
  const remove = page.getByRole("button", { name: "Hollow Knight entfernen" });
  await remove.evaluate((element) => {
    const shelf = element.closest("li")?.closest("section");
    shelf?.addEventListener("transitionrun", (event) => {
      if (
        event.target === shelf &&
        event instanceof TransitionEvent &&
        event.propertyName === "opacity"
      ) {
        document.documentElement.dataset.shelfExit = "started";
      }
    });
  });
  await remove.click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-shelf-exit", "started");
  await expect(page.getByRole("heading", { name: "Bibliothek", exact: true })).toBeFocused();
});

test("the next library year moves up without keeping its old spacing", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const response = await request.get("http://127.0.0.1:9347/library", {
    headers: { authorization: "Bearer alice" },
  });
  const {
    items: [original],
  } = (await response.json()) as import("../../shared/library").LibraryPageView;
  expect(original).toBeDefined();
  await page.route(/\/api\/library(?:\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const older = {
      ...original!,
      gameId: celeste,
      createdAt: "2001-01-01T12:00:00Z",
      game: { ...original!.game, id: celeste, title: "Celeste" },
    };
    await route.fulfill({ json: { ...body, items: [...body.items, older] } });
  });
  await page.goto("/library");
  const oldShelf = page
    .getByRole("heading", { name: "2001", exact: true })
    .locator("..")
    .locator("..");
  await oldShelf.evaluate((element) => {
    element.addEventListener("transitionrun", (event) => {
      if (
        event.target === element &&
        event instanceof TransitionEvent &&
        event.propertyName === "transform"
      ) {
        element.setAttribute("data-moved", "true");
      }
    });
  });
  await page.getByRole("button", { name: "Hollow Knight entfernen" }).click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(oldShelf).toHaveAttribute("data-moved", "true");
  await expect(oldShelf).toHaveCSS("margin-top", "0px");
});

test("a failed deletion restores the last diary entry under reduced motion", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startKnight(request);
  await page.route("**/api/library/events/*", (route) => route.fulfill({ status: 503 }));
  await page.goto("/diary");
  const entries = page.getByRole("main").getByRole("listitem");
  const remove = entries.getByRole("button", { name: /^Eintrag löschen/ });
  await remove.focus();
  await remove.press("Enter");
  await page
    .getByRole("dialog", { name: "Eintrag löschen?" })
    .getByRole("button", { name: "Eintrag löschen" })
    .press("Enter");
  await expect(
    toast(page, "Der Eintrag konnte nicht gelöscht werden. Bitte versuche es erneut."),
  ).toBeVisible();
  await expect(entries).toHaveCount(1);
  await expect(page.getByRole("main")).toBeFocused();
});

test("a game started from the next-game draw can be completed right away", async ({
  page,
  request,
}) => {
  await page.goto("/next-game");
  await page.getByRole("button", { name: "Würfeln", exact: true }).click();
  await page.getByRole("button", { name: "Jetzt spielen" }).click();
  const card = page.getByRole("article", { name: "Hollow Knight" });
  await expect(card.getByText("Viel Spaß!")).toBeVisible();
  await card.getByRole("button", { name: "Hollow Knight abschließen" }).click();
  await expect(card.getByText("Geschafft! Das Spiel ist jetzt abgeschlossen.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Zur Übersicht" })).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "„Hollow Knight“: Geschafft!" }),
  ).toBeAttached();
  expect((await knightEntry(request))?.status).toBe("completed");
});

test("related games preserve the draft and navigation context", async ({ page }) => {
  await page.goto(`/games/${knight}?query=knight&returnTo=/library`);
  const section = page.getByRole("region", { name: /Editionen & Zusatzinhalte/ });
  const cards = section.getByRole("link");
  await expect(section.getByRole("heading", { level: 3 })).toHaveText([
    "Voidheart Edition",
    "Hidden Dreams",
    "The Grimm Troupe",
    "Lifeblood",
  ]);
  await expect(section.getByRole("button", { name: /Favorit/ })).toHaveCount(0);
  const note = page.getByLabel("Persönliche Notiz");
  await note.fill("Entwurf");
  await section.getByRole("button", { name: "Alle 5 anzeigen" }).press("Enter");
  await expect(cards).toHaveCount(5);
  await expect(section.getByRole("link", { name: /Godmaster/ })).toBeFocused();
  const editions = section.getByRole("button", { name: "Editionen" });
  await editions.press("Space");
  await expect(editions).toHaveAttribute("aria-pressed", "true");
  await expect(cards).toHaveCount(1);
  await expect(note).toHaveValue("Entwurf");
  await section.getByRole("button", { name: "Alle", exact: true }).click();
  await expect(cards).toHaveCount(4);
  await editions.click();
  await cards.click();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByRole("heading", { name: "Voidheart Edition", level: 1 })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("query")).toBe("knight");
  await expect(page.getByRole("link", { name: "Zurück zur Bibliothek" })).toHaveAttribute(
    "href",
    "/library",
  );
  await expect(section).toHaveCount(0);
});

test("every page has one background, and a list takes the cover of its first game", async ({
  page,
}) => {
  const coverUrl = "https://covers.example/first.svg";
  await page.route(coverUrl, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="264" height="352"/>',
    }),
  );
  await page.route(/\/api\/library\?/, async (route) => {
    const response = await route.fetch();
    const list = await response.json();
    for (const { game } of list.items.slice(0, 1)) {
      game.coverUrl = coverUrl;
    }
    await route.fulfill({ response, json: list });
  });
  const stage = page.locator("[data-stage]");
  for (const path of [
    "/dashboard",
    "/dashboard?query=Hollow",
    "/next-game",
    "/diary",
    "/diary/stats",
    "/account",
  ]) {
    await page.goto(path);
    await expect(stage).toHaveCount(1);
  }
  await page.goto("/library");
  await expect(stage.locator("img")).toHaveAttribute("src", coverUrl);
});

test("a game page shows the picture of its game, or the cover if that fails to load", async ({
  page,
}) => {
  const coverUrl = "https://covers.example/knight.svg";
  const backdropUrl = "https://covers.example/backdrop.svg";
  const svg = {
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"/>',
  };
  await page.route(coverUrl, (route) => route.fulfill(svg));
  await page.route(backdropUrl, (route) => route.fulfill(svg));
  await page.route(/\/api\/games\/[\w-]+$/, async (route) => {
    const response = await route.fetch();
    const detail = await response.json();
    detail.game.coverUrl = coverUrl;
    await route.fulfill({ response, json: { ...detail, backdropUrl } });
  });
  const open = async () => {
    // Opening the game in the browser loads it through the route above.
    await page.goto("/library");
    await page.getByRole("link", { name: "Hollow Knight" }).first().click();
    await expect(page.getByRole("heading", { name: "Hollow Knight", level: 1 })).toBeVisible();
  };
  const stage = page.locator("[data-stage]");
  const cover = stage.locator("div").first();
  const picture = stage.locator(`img[src="${backdropUrl}"]`);
  await open();
  await expect(picture).toHaveCSS("opacity", "1");
  await expect(cover).toHaveCSS("opacity", "0");

  await page.route(backdropUrl, (route) => route.abort());
  await open();
  await expect(picture).toHaveCSS("opacity", "0");
  await expect(cover).toHaveCSS("opacity", "1");
});

test("pages arrive before their data", async ({ context }) => {
  for (const [path, loading] of [
    ["/dashboard", "Spiele werden geladen"],
    ["/library", "Bibliothek wird geladen"],
    ["/diary/stats", "Statistik wird geladen"],
    [`/games/${knight}`, "Spieldetails werden geladen"],
  ] as const) {
    const response = await context.request.get(path);
    expect(await response.text()).toContain(loading);
  }
});

test("a failed read shows its error without being repeated", async ({ page, request }) => {
  await request.post(`${fixture}/config`, { data: { failLibrary: true } });
  let reads = 0;
  page.on("request", (sent) => {
    reads += Number(new URL(sent.url()).pathname === "/api/library");
  });
  await page.goto("/library");
  await expect(page.getByText("Die Bibliothek konnte nicht geladen werden.")).toBeVisible();
  expect(reads).toBe(1);
});

/** Follows the underline of the tabs until it rests and returns every place it was seen at. */
async function underlinePath(page: Page, open: () => Promise<unknown>) {
  await page.evaluate(() => {
    const path: number[] = [];
    Object.assign(window, { path });
    const follow = () => {
      const tabs = document.querySelector(".page-tabs");
      if (tabs) {
        path.push(Number.parseFloat(getComputedStyle(tabs, "::after").left));
      }
      requestAnimationFrame(follow);
    };
    follow();
  });
  await open();
  await page.waitForFunction(() => {
    const { path } = window as unknown as { path: number[] };
    const rest = path.at(-1);
    return rest !== path[0] && path.slice(-10).every((left) => left === rest);
  });
  return page.evaluate(() => (window as unknown as { path: number[] }).path);
}

test("the underline slides between the tabs of the library while its games stay", async ({
  page,
}) => {
  await page.goto("/library?status=backlog");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.route("**/api/library?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  const path = await underlinePath(page, async () => {
    await statusTab(page, "Gespielt").click();
    await expect(statusTab(page, "Gespielt")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("article")).toHaveCount(1);
  });
  const [start, end] = [path[0]!, path.at(-1)!];
  expect(end).toBeGreaterThan(start);
  expect(path.filter((left) => left > start + 1 && left < end - 1).length).toBeGreaterThan(2);
  await expect(page.getByRole("article")).toHaveCount(0);
});

for (const [from, url, tab] of [
  ["the library to the lists", "/library", "Listen"],
  ["the lists to a part of the library", "/lists", "Gespielt"],
  ["the diary to the statistics", "/diary", "Statistik"],
] as const) {
  test(`the tabs stay and the underline slides from ${from}`, async ({ page }) => {
    await page.addInitScript(() => {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (update) => {
        const transition = start(update);
        void transition.ready.then(() => {
          const slides = document
            .getAnimations()
            .map(({ effect }) => effect as KeyframeEffect)
            .filter(({ pseudoElement }) => pseudoElement === "::view-transition-group(page-tab)");
          Object.assign(window, { slides: slides.length });
        });
        return transition;
      };
    });
    await page.goto(url);
    await page.getByRole("main").getByRole("link", { name: tab }).first().click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { slides?: number }).slides))
      .toBe(1);
  });
}

test("returning to the next-game shelf restores its horizontal position", async ({ page }) => {
  await page.route(
    /\/api\/library\?.*[?&]sort=oldest|\/api\/library\?sort=oldest/,
    async (route) => {
      const response = await route.fetch();
      const list = await response.json();
      const item = list.items[0];
      const others = Array.from({ length: 24 }, (_, index) => {
        const id = `other-${index}`;
        return { ...item, gameId: id, game: { ...item.game, id, title: id } };
      });
      await route.fulfill({ response, json: { ...list, items: [...others, item] } });
    },
  );
  await page.goto("/dashboard");
  await page
    .getByRole("navigation", { name: "Hauptnavigation" })
    .getByText("Nächstes Spiel")
    .click();
  const shelf = page.getByRole("region", { name: "So lange warten sie" }).locator("ul");
  const cover = shelf.locator(`a[href^="/games/${knight}?"]`);
  await cover.scrollIntoViewIfNeeded();
  const left = await shelf.evaluate((element) => element.scrollLeft);
  expect(left).toBeGreaterThan(0);
  await cover.click();
  await page.getByRole("link", { name: "Zurück zur Spielauswahl" }).click();
  await expect.poll(() => shelf.evaluate((element) => element.scrollLeft)).toBe(left);
  await expect(cover).toBeInViewport();
});

for (const [from, offset] of [
  ["/dashboard", 8],
  ["/dashboard/", 8],
  ["/diary/stats", -8],
] as const) {
  test(`main navigation from ${from} stays interactive while the content slides`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const start = document.startViewTransition.bind(document);
      let nativeTransitions = 0;
      document.startViewTransition = (update) => {
        nativeTransitions++;
        return start(update);
      };
      Object.assign(window, { countNativeTransitions: () => nativeTransitions });
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const animation = animate.apply(this, args);
        if (this.matches("[data-navigation-content]")) {
          animation.pause();
          animation.currentTime = 0;
        }
        return animation;
      };
    });
    await page.goto(from);
    const nativeTransitions = () =>
      page.evaluate(() =>
        (window as unknown as { countNativeTransitions: () => number }).countNativeTransitions(),
      );
    const before = await nativeTransitions();
    const tabs = page.getByRole("navigation", { name: "Hauptnavigation" });
    await tabs.getByText("Bibliothek").click();
    const main = page.locator("main");
    const content = main.locator("[data-navigation-content]");
    await expect(content).toHaveCSS("margin-left", `${offset}px`);
    const stage = main.locator("[data-stage]");
    await expect(stage).toHaveCount(1);
    expect(
      await stage.evaluate((element) => {
        const shell = element.closest("[data-tab-bar]")!.getBoundingClientRect();
        const backdrop = element.getBoundingClientRect();
        return {
          top: backdrop.top - shell.top,
          left: backdrop.left - shell.left,
          width: backdrop.width - shell.width,
        };
      }),
    ).toEqual({ top: 0, left: 0, width: 0 });
    await expect(main).toHaveCSS("opacity", "1");
    const input = main.locator("input").first();
    await input.click();
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => innerWidth),
    );
    await tabs.getByText("Tagebuch").click();
    await expect(page).toHaveURL(/\/diary$/);
    await expect(content).toHaveCSS("margin-left", "8px");
    expect(await nativeTransitions()).toBe(before);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await tabs.getByText("Übersicht").click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(content).toHaveCSS("margin-left", "0px");
  });
}
