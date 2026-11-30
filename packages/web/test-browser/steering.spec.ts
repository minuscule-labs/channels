import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

async function open(page: Page, request: APIRequestContext) {
  const enabled = await request.post(`${fixture}/steering-fixture?action=enable`);
  expect(enabled.ok()).toBe(true);
  const data = await enabled.json() as { workspaceId: string; conversationId: string; authorId: string; agentId: string };
  const destination = `/app/workspaces/${data.workspaceId}/conversations/${data.conversationId}`;
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  return data;
}

async function ready(page: Page) {
  await page.getByRole("button", { name: /More send options/ }).click();
  await expect(page.getByRole("menuitem", { name: /Steer @builder now/ })).toBeEnabled();
  await page.keyboard.press("Escape");
}

test.afterEach(async ({ request }) => {
  expect((await request.post(`${fixture}/steering-fixture?action=disable`)).ok()).toBe(true);
});

test("steers the reviewed turn and looks up a lost response without redispatch", async ({ page, request }) => {
  await open(page, request);
  const composer = page.getByRole("combobox", { name: "Conversation message", exact: true });
  await composer.fill("@builder First browser steering guidance");
  await ready(page);
  await composer.press("Control+Shift+Enter");
  await expect(page.getByLabel("Steering status")).toContainText("Accepted by Runtime");
  await expect(composer).toHaveValue("");
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toEqual(["@builder First browser steering guidance"]);

  await composer.fill("@builder Guidance for the next reviewed turn");
  await ready(page);
  await page.route("**/steering-eligibility", async route => {
    await request.post(`${fixture}/steering-fixture?action=turn`);
    await route.continue();
  }, { times: 1 });
  await composer.press("Control+Shift+Enter");
  await expect(page.getByLabel("Steering status")).toContainText("turn changed");
  await expect(composer).toHaveValue("@builder Guidance for the next reviewed turn");
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toHaveLength(1);

  await ready(page);
  let submissions = 0;
  await page.route("**/steering", async route => {
    if (route.request().method() !== "POST") { await route.continue(); return; }
    submissions += 1;
    // Chromium resolves reserved .localhost names; the Node-side request helper
    // needs loopback explicitly while preserving the product Host and Origin.
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: route.request().url().replace("minu-channels.localhost", "127.0.0.1"),
      headers: { ...route.request().headers(), host: url.host } });
    expect(response.ok()).toBe(true);
    await route.abort("failed");
  });
  await composer.press("Control+Shift+Enter");
  const status = page.getByLabel("Steering status");
  await expect(status).toContainText("Couldn’t confirm");
  await status.getByRole("button", { name: "Check status" }).click();
  await expect(status).toContainText("Accepted by Runtime");
  expect(submissions).toBe(1);
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toHaveLength(2);
});

test("edits and cancels pending messages and preserves an edit when dispatch wins", async ({ page, request }) => {
  const data = await open(page, request);
  // Mutation reconciliation must keep the edited row beyond the background observer's 100-message page.
  for (let i = 0; i < 2; i++) expect((await request.post(`${fixture}/peer-message?author=human&count=50&body=History`)).ok()).toBe(true);
  const post = async (body: string) => {
    const response = await request.post(`${api}/conversations/${data.conversationId}/messages`, {
      data: { participantId: data.authorId, to: [data.agentId], body },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).message as { id: string; sequence: number };
  };
  const composer = page.getByRole("combobox", { name: "Conversation message", exact: true });
  const queued = await post("Pending browser message to edit and cancel");
  const row = page.getByRole("log").locator("article").filter({ hasText: "Pending browser message to edit and cancel" });
  await row.getByRole("button", { name: `Edit queued message ${queued.sequence}` }).click();
  await row.getByRole("textbox", { name: `Edit queued message ${queued.sequence}` }).fill("Updated pending browser message");
  await row.getByRole("button", { name: "Save edit", exact: true }).click();
  const updated = page.getByRole("log").locator("article").filter({ hasText: "Updated pending browser message" });
  await updated.getByRole("button", { name: `Cancel queued message ${queued.sequence}` }).click();
  await updated.getByRole("button", { name: "Cancel message", exact: true }).click();
  await expect(updated.getByText("Canceled", { exact: true })).toBeVisible();

  const racing = await post("Pending browser message before dispatch");
  const conflict = page.getByRole("log").locator("article").filter({ hasText: "Pending browser message before dispatch" });
  await composer.fill("Independent composer draft");
  await conflict.getByRole("button", { name: `Edit queued message ${racing.sequence}` }).click();
  const edit = conflict.getByRole("textbox", { name: `Edit queued message ${racing.sequence}` });
  await edit.fill("Keep this edit after dispatch begins");
  await page.route(`**/local/conversations/${data.conversationId}/messages/${racing.id}`, async route => {
    expect((await request.post(`${fixture}/steering-fixture?action=admit&messageId=${racing.id}`)).ok()).toBe(true);
    await route.continue();
  }, { times: 1 });
  await conflict.getByRole("button", { name: "Save edit", exact: true }).click();
  await expect(conflict.getByRole("status")).toContainText("Delivery began before your edit");
  await expect(edit).toHaveValue("Keep this edit after dispatch begins");
  await expect(composer).toHaveValue("Independent composer draft");

  const threadResponse = await request.post(`${api}/conversations/${data.conversationId}/threads`, {
    data: { actorIdentityId: data.authorId, rootMessageId: racing.id },
  });
  expect(threadResponse.ok()).toBe(true);
  const threadData = await threadResponse.json();
  const threadId = threadData.thread?.id ?? threadData.conversation?.id;
  expect(threadId).toBeTruthy();
  await page.goto(`/app/workspaces/${data.workspaceId}/conversations/${threadId}`);
  const reply = page.getByRole("combobox", { name: "Thread reply", exact: true });
  await reply.fill("@builder Thread scope guidance");
  await reply.press("Control+Shift+Enter");
  await expect(page.getByLabel("Steering status")).toContainText("No recipient agent is working");
  await expect(reply).toHaveValue("@builder Thread scope guidance");
});
