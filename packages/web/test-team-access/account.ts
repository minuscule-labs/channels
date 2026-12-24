import type { Page } from "@playwright/test";

export async function fillAccount(page: Page, mode: "setup" | "register", username: string, displayName: string, password: string) {
  await page.getByLabel("Email", { exact: true }).fill(username + "@example.com");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Display name", { exact: true }).fill(displayName);
  await page.getByLabel("Username", { exact: true }).fill(username);
  if (mode === "setup") await page.getByRole("button", { name: "Continue", exact: true }).click();
}

export async function acknowledgeCode(page: Page) {
  await page.getByRole("button", { name: "I’ve saved my code", exact: true }).click();
}
