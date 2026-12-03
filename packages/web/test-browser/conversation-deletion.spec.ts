import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { expect, test } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

test("confirm or cancel permanent deletion, then remove the conversation and its threads", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { workspaces } = await (await request.get(`${api}/workspaces`)).json();
  const workspace = workspaces[0];
  const { members } = await (await request.get(`${api}/workspaces/${workspace.id}/members`)).json();
  const owner = members.find((member: { mentionHandle: string }) => member.mentionHandle === "david").identityId;
  const { conversation } = await (await request.post(`${api}/conversations`, { data: {
    workspaceId: workspace.id, actorIdentityId: owner, participantIds: [owner], name: "Disposable conversation",
  } })).json();
  const { message } = await (await request.post(`${api}/conversations/${conversation.id}/messages`, {
    data: { participantId: owner, body: "Delete this scratchpad" },
  })).json();
  const { thread } = await (await request.post(`${api}/conversations/${conversation.id}/threads`, {
    data: { actorIdentityId: owner, rootMessageId: message.id },
  })).json();
  const destination = conversationBrowserPath(workspace.id, conversation.id);
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  // Wait for the identically titled thread link too, so this assertion exercises
  // the fully loaded timeline rather than passing before the thread list arrives.
  await expect(page.getByRole("button", { name: `Open thread for message ${message.sequence}`, exact: true })).toContainText("Delete this scratchpad");
  await expect(page.getByRole("log", { name: "Conversation messages" }).locator(".message-markdown").getByText("Delete this scratchpad", { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(destination);
  const openDelete = async () => {
    await page.getByRole("button", { name: "Conversation actions for Disposable conversation", exact: true }).click();
    await page.getByRole("button", { name: "Delete conversation…", exact: true }).click();
  };
  await openDelete();
  const dialog = page.getByRole("dialog", { name: "Delete conversation", exact: true });
  const confirm = dialog.getByRole("button", { name: "Delete permanently", exact: true });
  await expect(confirm).toBeDisabled();
  await expect(dialog).toContainText("This cannot be undone.");
  await dialog.getByLabel("Conversation name confirmation").fill("Wrong name");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await request.get(`${api}/conversations/${conversation.id}`)).status()).toBe(200);
  await openDelete();
  await dialog.getByLabel("Conversation name confirmation").fill(conversation.name);
  await expect(confirm).toBeEnabled();
  await page.screenshot({ path: info.outputPath("delete-confirmation-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(confirm).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("delete-confirmation-mobile.png"), fullPage: true });
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).pathname).not.toBe(destination);
  await expect(page.getByRole("button", { name: "Conversation actions for Disposable conversation", exact: true })).toHaveCount(0);
  expect((await request.get(`${api}/conversations/${conversation.id}`)).status()).toBe(410);
  expect((await request.get(`${api}/conversations/${thread.id}`)).status()).toBe(410);
  await page.reload();
  await expect(page.getByText("Delete this scratchpad", { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: info.outputPath("after-conversation-deletion.png"), fullPage: true });
});
