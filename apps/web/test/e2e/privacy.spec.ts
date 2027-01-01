import { expect } from "@playwright/test";
import { test } from "./hydrated-test";

test("the privacy policy is public and linked before registration", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Datenschutz", exact: true })
    .click();
  await expect(page).toHaveURL(/\/datenschutz$/);
  await expect(
    page.getByRole("heading", { name: "Datenschutzerklärung", exact: true }),
  ).toBeVisible();

  await page.goto("/sign-up");
  await page.getByRole("link", { name: "Datenschutzerklärung", exact: true }).click();
  await expect(page).toHaveURL(/\/datenschutz$/);
  await expect(
    page.getByRole("heading", { name: "Datenschutzerklärung", exact: true }),
  ).toBeVisible();
});
