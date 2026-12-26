import type { Page } from "@playwright/test";

export async function showParticipants(page: Page) {
  const panel = page.getByRole("dialog", { name: "Participants", exact: true });
  if (!await panel.isVisible()) await page.getByRole("button", { name: "Show participants", exact: true }).click();
  return panel;
}

export async function openParticipantSection(page: Page, section: "Agent" | "Inspect" | "New session") {
  const trigger = page.getByRole("menuitem", { name: section, exact: true });
  if (await trigger.isVisible() && await trigger.getAttribute("aria-expanded") !== "true") await trigger.click();
}
