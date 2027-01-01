import { gunzipSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";
import { test } from "./hydrated-test";

const origin = "http://127.0.0.1:9346";

test.beforeEach(async ({ context, request }) => {
  await request.post("http://127.0.0.1:9347/control/reset");
  await context.addCookies([{ name: "fixture-user", value: "alice", url: origin }]);
});

/** Collects the events the page sends; nothing reaches the relay or PostHog. */
async function captureEvents(page: Page) {
  const events: { event: string; properties: Record<string, unknown> }[] = [];
  await page.route("**/ingest/**", async (route) => {
    const request = route.request();
    expect(new URL(request.url()).pathname).toBe("/ingest/e/");
    const raw = request.postDataBuffer()!;
    const body = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
    const parsed = JSON.parse(body.toString("utf8"));
    events.push(...(parsed.batch ?? [parsed]));
    await route.fulfill({ status: 200 });
  });
  return events;
}

test("records only consented events without search terms or analytics storage", async ({
  page,
  context,
}) => {
  await enableToken(page);
  const events = await captureEvents(page);
  const foreign: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(origin) && !request.url().startsWith("data:")) {
      foreign.push(request.url());
    }
  });
  await page.goto("/dashboard?query=Hollow");
  await expect(page.getByRole("heading", { name: /Suchergebnisse/ })).toBeVisible();
  await page.getByRole("button", { name: "Alle erlauben" }).click();
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error(
        "Failed to fetch dynamically imported module: https://example.com/private-module",
      );
    });
  });
  const names = () => events.map((event) => event.event);
  await expect
    .poll(names, { timeout: 15_000 })
    .toEqual(expect.arrayContaining(["$pageview", "$exception"]));

  // Never replay a search from before consent.
  expect(names().filter((name) => name === "search_performed")).toHaveLength(0);
  expect(JSON.stringify(events)).not.toContain("Hollow");
  const exception = events.find((event) => event.event === "$exception");
  expect(exception?.properties).toMatchObject({
    errorSource: "browser",
    route: "/dashboard",
    $exception_list: [{ value: "Failed to fetch dynamically imported module" }],
  });
  expect(JSON.stringify(events)).not.toContain("private-module");
  expect(events.every((event) => !("title" in event.properties))).toBe(true);
  expect(foreign).toEqual([]);
  expect((await context.cookies()).map((cookie) => cookie.name)).toEqual(["fixture-user"]);
  const stored = await page.evaluate(() => [
    ...Object.keys(localStorage),
    ...Object.keys(sessionStorage),
  ]);
  expect(stored.filter((name) => /^(ph_|__ph|posthog)/i.test(name))).toEqual([]);
});

test("loads and sends nothing without a project token", async ({ page }) => {
  const events = await captureEvents(page);
  await page.goto("/dashboard?query=Hollow");
  await expect(page.getByRole("heading", { name: /Suchergebnisse/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(events).toEqual([]);
});

async function enableToken(page: Page) {
  // posthog-js ignores automated browsers.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
  });
  // The token is runtime configuration in the page; the shared test server runs without one.
  await page.route(`${origin}/dashboard?query=*`, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    expect(html).toContain('posthogKey:""');
    await route.fulfill({
      response,
      body: html.replace('posthogKey:""', 'posthogKey:"phc_test"'),
    });
  });
}

test("diagnostics work independently and can be withdrawn", async ({ page }) => {
  await enableToken(page);
  const events = await captureEvents(page);
  const fail = () =>
    page.evaluate(() => {
      setTimeout(() => {
        throw new Error("private");
      });
    });

  await page.goto("/dashboard?query=Hollow");
  await page.getByRole("checkbox", { name: /Fehlerdiagnose/ }).check();
  await page.getByRole("button", { name: "Auswahl speichern" }).click();
  await fail();
  await expect.poll(() => events.map((e) => e.event)).toEqual(["$exception"]);
  await expect(page.locator("footer")).not.toContainText("Datenschutzeinstellungen");
  await page.getByRole("link", { name: "Konto", exact: true }).click();
  const choice = page.getByRole("checkbox", { name: /Fehlerdiagnose/ });
  await expect(choice).toBeChecked();
  await choice.uncheck();
  await page.locator("footer").getByRole("link", { name: "Datenschutz" }).click();
  await expect(choice).not.toBeChecked();
  await fail();
  await page.waitForLoadState("networkidle");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "Alle erlauben" })).toHaveCount(0);
  expect(events).toHaveLength(1);
});

test("statistics alone exclude errors and persist across reloads", async ({ page }) => {
  await enableToken(page);
  const events = await captureEvents(page);
  await page.goto("/dashboard?query=Hollow");
  await page.waitForLoadState("networkidle");
  expect(events).toEqual([]);
  await page.getByRole("checkbox", { name: /Nutzungsstatistik/ }).check();
  await page.getByRole("button", { name: "Auswahl speichern" }).click();
  await expect.poll(() => events.length).toBe(1);
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("private");
    });
  });
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(events.filter((e) => e.event === "$pageview")).toHaveLength(2);
  expect(events.some((e) => e.event === "$exception")).toBe(false);
  expect(events.some((e) => e.event === "search_performed")).toBe(true);
});
