import { expect, type Page } from "@playwright/test";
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
  page.getByRole("navigation", { name: "Nach Status filtern" }).getByRole("link", { name });

test.beforeEach(async ({ context, request }) => {
  await request.post(`${fixture}/reset`);
  await context.addCookies([
    { name: "fixture-user", value: "alice", url: "http://127.0.0.1:9346" },
  ]);
});

test("keyboard suggestion navigation retains the draft through details and return", async ({
  page,
}) => {
  await page.goto("/?query=Celeste");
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
  await expect(page.getByRole("combobox", { name: "Spiele suchen" })).toHaveValue("Hollow Knight");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Spiele suchen" })).toHaveValue("Hollow Knight");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
});

test("the suggestion popover stays inside the viewport and opens all results", async ({
  page,
}, testInfo) => {
  await page.goto("/");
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
  await page.goto("/");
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
      await page.goto("/?query=Hollow+Knight");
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
    return url.pathname === "/api/library" && url.searchParams.get("status") === "completed";
  });
  await statusTab(page, "Abgeschlossen").click();
  await expect(page).toHaveURL(/status=completed/);
  await expect((await filtered).json()).resolves.toMatchObject({ items: [] });
  await request.post(`${fixture}/release-status`);
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeVisible();
  await expect(page.getByLabel("Spielstatus für Hollow Knight")).toHaveValue("completed");
  await page.reload();
  await expect(statusTab(page, "Abgeschlossen")).toHaveAttribute("aria-current", "page");
  await expect(statusTab(page, "Abgeschlossen")).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("Spielstatus für Hollow Knight")).toHaveValue("completed");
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
  await statusTab(page, "Backlog").click();
  await expect(page).toHaveURL(/query=cele/);
  await expect(page).toHaveURL(/status=backlog/);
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
    "/?query=zelda",
  );
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(field).toHaveValue("");
  await expect(knightTitle).toBeVisible();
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
  await page.goto(`/games/${knight}`);
  await expect(statusButton(page, "Backlog")).toBeVisible();
  await page.getByRole("link", { name: "Konto", exact: true }).click();
  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:9346/");
  await page.getByRole("link", { name: "Anmelden", exact: true }).first().click();
  await page.getByLabel("E-Mail-Adresse").fill("bob@example.com");
  await page.getByLabel("Passwort", { exact: true }).fill("test-password-only");
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page).toHaveURL("http://127.0.0.1:9346/dashboard");
  await page.getByRole("link", { name: "Bibliothek", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).not.toBeVisible();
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

test("favorites from search and the library stay separate from library state", async ({
  page,
  request,
}) => {
  await page.goto("/?query=Celeste");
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
  const onlyFavorites = page.getByRole("button", { name: "Nur Favoriten" });
  await onlyFavorites.click();
  await expect(page).toHaveURL(/favorite=true/);
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Celeste als Favorit markieren" }).click();
  await expect(toast(page, "„Celeste“ aus Favoriten entfernt.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Celeste", exact: true })).toBeHidden();
  await onlyFavorites.click();
  await expect(page.getByLabel("Spielstatus für Celeste")).toHaveValue("backlog");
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

test("the first rating adds a missing game to the library as wishlist backlog", async ({
  page,
  request,
}) => {
  await page.goto(`/games/${celeste}`);
  await expect(page.getByText("Favorit, Bewertung und Notiz fügen das Spiel")).toBeVisible();
  await ratingButton(page, 6).click();
  await expect(statusButton(page, "Backlog")).toBeVisible();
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
  await expect(statusButton(page, "Backlog")).toBeVisible();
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
  await expect(
    card.getByText("Viel Spaß! Das Spiel steht jetzt auf „Spiele ich gerade“."),
  ).toBeVisible();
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
  await expect(backlog.getByRole("link")).toHaveCount(1);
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
  const status = page.getByRole("status");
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
  const status = page.getByRole("status");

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
  const playing = toast(page, "„Hollow Knight“: Spiele ich gerade gespeichert.");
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
  await statusButton(page, "Spiele ich gerade").click();
  await expect(toast(page, "„Hollow Knight“: Spiele ich gerade gespeichert.")).toBeVisible();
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
  await expect(statusButton(page, "Spiele ich gerade")).toHaveAttribute("aria-pressed", "true");

  await request.post(`${fixture}/config`, { data: { failStatus: false } });
  await completed.focus();
  await page.keyboard.press("Enter");
  await expect(completed).toHaveAttribute("aria-pressed", "true");
  await expect(completed).toBeFocused();
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
  expect((await knightEntry(request))?.status).toBe("completed");

  const remove = page.getByRole("button", { name: "Aus Bibliothek entfernen" });
  await remove.click();
  await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(remove).toBeFocused();
  await remove.click();
  await page.getByRole("button", { name: "Spiel entfernen", exact: true }).click();
  await expect(toast(page, "„Hollow Knight“ wurde entfernt.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Zu deiner Bibliothek hinzufügen" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hollow Knight", exact: true })).toBeFocused();
  expect(await knightEntry(request)).toBeUndefined();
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
  const complete = page.getByRole("button", { name: "Hollow Knight abschließen" });

  await request.post(`${fixture}/config`, { data: { failStatus: true } });
  await complete.click();
  await expect(
    toast(
      page,
      "„Hollow Knight“: Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.",
    ),
  ).toBeVisible();
  await expect(complete).toBeVisible();
  expect((await knightEntry(request))?.status).toBe("playing");

  await request.post(`${fixture}/config`, { data: { failStatus: false } });
  await complete.click();
  await expect(toast(page, "„Hollow Knight“: Abgeschlossen gespeichert.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Gerade läuft nichts." })).toBeFocused();
  expect((await knightEntry(request))?.status).toBe("completed");
});

test("the overview pauses a running game and picks it up again", async ({ page, request }) => {
  await startKnight(request);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Hollow Knight pausieren" }).click();
  const paused = page.getByRole("region", { name: "Liegt gerade" });
  await expect(paused.getByRole("link", { name: /Hollow Knight/ })).toBeVisible();
  await paused.getByRole("button", { name: "Hollow Knight weiterspielen" }).click();
  await expect(paused).toBeHidden();
  await expect(page.getByRole("heading", { name: "Hollow Knight", level: 1 })).toBeVisible();
  expect((await knightEntry(request))?.status).toBe("playing");
});

test("a logged evening shows on the overview, in the diary and on the game page", async ({
  page,
  request,
}) => {
  await startKnight(request);
  await page.goto("/dashboard");
  const note = "Endlich an den Mantis Lords vorbei.";
  await page.getByLabel("Ein Satz zu Hollow Knight").fill(note);
  await page.getByRole("button", { name: "Eintragen" }).click();
  await expect(toast(page, "„Hollow Knight“: Steht im Tagebuch.")).toBeVisible();
  await expect(page.getByLabel("Ein Satz zu Hollow Knight")).toHaveValue("");
  await expect(page.getByRole("heading", { name: note, level: 1 })).toBeVisible();

  await page.getByRole("navigation").getByRole("link", { name: "Tagebuch" }).click();
  await expect(page).toHaveURL(/\/diary$/);
  await expect(page.getByText("Ein Abend gespielt.")).toBeVisible();
  const entries = page.getByRole("main").getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(entries.filter({ hasText: "Gespielt" })).toContainText(note);

  await entries.first().getByRole("link", { name: "Hollow Knight" }).click();
  const story = page.getByRole("region", { name: "Verlauf" });
  await expect(story.getByRole("listitem").filter({ hasText: note })).toBeVisible();
  await expect(story.getByRole("listitem").last()).toContainText("Hinzugefügt");
  await expect(page.getByRole("link", { name: "Zurück zum Tagebuch" })).toBeVisible();
});

test("a diary entry is only deleted after a second click", async ({ page, request }) => {
  await startKnight(request);
  await page.goto("/diary");
  const entries = page.getByRole("main").getByRole("listitem");
  await expect(entries).toHaveCount(1);
  await entries.hover();
  await entries.getByRole("button", { name: /^Eintrag löschen/ }).click();
  await expect(entries).toHaveCount(1);
  await entries.getByRole("button", { name: /^Eintrag wirklich löschen/ }).click();
  await expect(toast(page, "Eintrag gelöscht.")).toBeVisible();
  await expect(entries).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Noch steht hier nichts.")).toBeVisible();
  // Deleting the entry leaves the game as it is.
  expect((await knightEntry(request))?.status).toBe("playing");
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
  await expect(page.getByRole("heading", { name: "Voidheart Edition" })).toBeVisible();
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
  for (const path of ["/dashboard", "/next-game", "/diary", "/", "/account"]) {
    await page.goto(path);
    await expect(stage).toHaveCount(1);
  }
  await page.goto("/library");
  await expect(stage.locator("img")).toHaveAttribute("src", coverUrl);
});
