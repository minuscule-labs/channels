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
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test.afterEach(async ({ request }) => {
  expect((await request.post(`${fixture}/steering-fixture?action=disable`)).ok()).toBe(true);
});

test("steers the reviewed turn and looks up a lost response without redispatch", async ({ page, request }, info) => {
  const data = await open(page, request);
  // The message menu keeps thread/task, copy and edit/cancel actions; conversion lives on the Queued status.
  const queuedResponse = await request.post(`${api}/conversations/${data.conversationId}/messages`, {
    data: { participantId: data.authorId, to: [data.agentId], body: "Queued guidance to convert" },
  });
  expect(queuedResponse.ok()).toBe(true);
  const queued = (await queuedResponse.json()).message as { sequence: number };
  const queuedRow = page.getByRole("log").locator(`article[data-message-sequence="${queued.sequence}"]`);
  await expect(queuedRow.getByText("Queued", { exact: true })).toBeVisible();
  await expect(queuedRow.getByRole("button", { name: /Steer/ })).toHaveCount(0);
  const queuedActions = queuedRow.getByRole("button", { name: `Open actions for message ${queued.sequence}`, exact: true });
  await queuedActions.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Start thread", "Start focused task…", "Copy link", "Copy message", "Edit message", "Cancel message"]);
  await expect(page.getByRole("menu")).not.toContainText("Steer");
  await page.screenshot({ path: info.outputPath("queued-message-steering-menu.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // The author's Queued status opens a delivery popup with one explicit action.
  const deliveryStatus = queuedRow.getByRole("button", { name: `Queued: delivery options for message ${queued.sequence}`, exact: true });
  await expect(deliveryStatus).toHaveText("Queued");
  // Delivery state shares metadata instead of reserving a separate text column.
  const metadataBox = (await queuedRow.locator("[data-message-metadata]").boundingBox())!;
  const statusBox = (await deliveryStatus.boundingBox())!;
  expect(statusBox.x).toBeGreaterThanOrEqual(metadataBox.x);
  expect(statusBox.x + statusBox.width).toBeLessThanOrEqual(metadataBox.x + metadataBox.width);
  expect(statusBox.y).toBeGreaterThanOrEqual(metadataBox.y);
  expect(statusBox.y + statusBox.height).toBeLessThanOrEqual(metadataBox.y + metadataBox.height);
  await deliveryStatus.click();
  const steerQueued = page.getByRole("menuitem", { name: "Steer @builder", exact: true });
  await expect(steerQueued).toBeEnabled();
  await expect(page.getByRole("menu")).toHaveText("Steer @builder");
  // The popup hugs its one action instead of the shared menu minimum, right-aligned to the status.
  const [menuBox, steerBox] = [await page.getByRole("menu").boundingBox(), await steerQueued.boundingBox()];
  expect(menuBox!.width).toBeLessThan(160);
  expect(menuBox!.width - steerBox!.width).toBeLessThanOrEqual(12);
  expect(await steerQueued.evaluate(item => item.scrollWidth <= item.clientWidth)).toBe(true);
  expect(Math.abs(menuBox!.x + menuBox!.width - (statusBox!.x + statusBox!.width))).toBeLessThanOrEqual(2);
  await page.screenshot({ path: info.outputPath("queued-by-actions.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(deliveryStatus).toBeFocused();

  // While the agent works the primary action is visibly Queue; the chevron menu holds one-shot Queue and Steer.
  const composer = page.getByRole("combobox", { name: "Conversation message", exact: true });
  await composer.fill("@builder First browser steering guidance");
  const queueButton = page.getByRole("button", { name: "Queue message", exact: true });
  await expect(queueButton).toHaveText("Queue");
  await page.getByRole("button", { name: /More send options/ }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/Queue message/, /Steer @builder now/]);
  await expect(page.getByRole("menuitem", { name: /Steer @builder now/ })).toBeEnabled();
  // A healthy menu holds only its two actions and shortcuts, no explanatory text.
  await expect(page.getByRole("menu")).toHaveText(/^Queue message↵Steer @builder now(⌘⇧↵|Ctrl\+Shift\+Enter)$/);
  await page.screenshot({ path: info.outputPath("composer-steering-menu.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await composer.press("Control+Shift+Enter");
  // Success is quiet: the steered message's status says it, with no duplicate notice in the composer.
  const firstSteered = page.getByRole("log").locator("article", { hasText: "First browser steering guidance" });
  // The compact status is itself the polite announcement.
  const firstStatus = firstSteered.getByRole("status");
  await expect(firstStatus).toHaveText("Accepted by Runtime");
  await expect(firstStatus).toHaveAttribute("data-delivery-status");
  await expect(firstStatus).toHaveAttribute("aria-atomic", "true");
  await expect(firstStatus).not.toHaveAttribute("title");
  await expect(composer).toHaveValue("");
  await expect(page.getByLabel("Steering status")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("steering-success.png") });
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
  // Only an unavailable Steer explains itself, concisely.
  await page.getByRole("button", { name: /More send options/ }).click();
  const unavailable = page.getByRole("menuitem", { name: /Steer @builder now/ });
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toHaveAccessibleDescription("Check the earlier steering status before steering again.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await status.getByRole("button", { name: "Check status" }).click();
  // A lookup that resolves to accepted clears the recovery notice; the message status carries the result.
  await expect(page.getByRole("log").locator("article", { hasText: "Guidance for the next reviewed turn" })
    .locator("[data-delivery-status]")).toHaveText("Accepted by Runtime");
  await expect(status).toHaveCount(0);
  expect(submissions).toBe(1);
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toHaveLength(2);
  await page.unroute("**/steering");
  // Composer steering never consumed the queued message.
  await expect(deliveryStatus).toHaveText("Queued");

  // A turn change before submit rejects the conversion; the record stays queued and nothing is sent.
  await deliveryStatus.click();
  await expect(steerQueued).toBeEnabled();
  await page.route("**/steering-eligibility", async route => {
    await request.post(`${fixture}/steering-fixture?action=turn`);
    await route.continue();
  }, { times: 1 });
  await steerQueued.click();
  const queuedStatus = queuedRow.getByLabel("Steering status");
  await expect(queuedStatus).toContainText("turn changed");
  await expect(deliveryStatus).toHaveText("Queued");
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toHaveLength(2);
  await queuedStatus.getByRole("button", { name: "Dismiss" }).click();

  // Converting reuses the existing record rather than posting a new message.
  await deliveryStatus.click();
  await expect(steerQueued).toBeEnabled();
  await steerQueued.click();
  await expect(queuedRow.locator("[data-delivery-status]")).toHaveText("Accepted by Runtime");
  await expect(queuedStatus).toHaveCount(0);
  await expect(queuedRow.getByRole("button", { name: /delivery options/ })).toHaveCount(0);
  await expect(page.getByRole("log").locator("article", { hasText: "Queued guidance to convert" })).toHaveCount(1);
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toEqual([
    "@builder First browser steering guidance", "@builder Guidance for the next reviewed turn", "Queued guidance to convert"]);

  // Delivery that wins the race rejects the conversion with an honest reason; nothing is steered.
  const racingResponse = await request.post(`${api}/conversations/${data.conversationId}/messages`, {
    data: { participantId: data.authorId, to: [data.agentId], body: "Queued guidance admitted first" },
  });
  expect(racingResponse.ok()).toBe(true);
  const racing = (await racingResponse.json()).message as { id: string; sequence: number };
  const racingRow = page.getByRole("log").locator(`article[data-message-sequence="${racing.sequence}"]`);
  await racingRow.getByRole("button", { name: `Queued: delivery options for message ${racing.sequence}`, exact: true }).click();
  await expect(steerQueued).toBeEnabled();
  await page.route("**/steering", async route => {
    if (route.request().method() === "POST") expect((await request.post(`${fixture}/steering-fixture?action=admit&messageId=${racing.id}`)).ok()).toBe(true);
    await route.continue();
  }, { times: 1 });
  await steerQueued.click();
  await expect(racingRow.getByLabel("Steering status")).toContainText(/Nothing was sent: the queued message (was already delivered|changed)/);
  await expect(racingRow.getByText(/Accepted by Runtime|Steering pending/)).toHaveCount(0);
  expect((await (await request.get(`${fixture}/steering-fixture`)).json()).calls).toHaveLength(3);
});

test("edits and cancels pending messages and preserves an edit when dispatch wins", async ({ page, request }, info) => {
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
  // Editing in place replaces the body text, so rows are located by sequence.
  const messageRow = (sequence: number) => page.getByRole("log").locator(`article[data-message-sequence="${sequence}"]`);
  const row = messageRow(queued.sequence);
  await expect(row).toContainText("Pending browser message to edit and cancel");
  const observer = await page.context().newPage();
  await observer.goto(`/app/workspaces/${data.workspaceId}/conversations/${data.conversationId}`);
  // Allow the shared stream's ten-second handshake budget; report its actual state on failure.
  const observerStatus = observer.locator('[role="status"][aria-label^="Live updates "]');
  await expect(observerStatus).toHaveAttribute("aria-label", "Live updates live", { timeout: 15_000 });
  await expect(observerStatus).toBeVisible();
  const observerRow = observer.getByRole("log").locator(`article[data-message-sequence="${queued.sequence}"]`);
  await expect(observerRow).toContainText("Pending browser message to edit and cancel");
  const actions = page.getByRole("log").getByRole("button", { name: `Open actions for message ${queued.sequence}`, exact: true });
  await expect(row.getByText("Queued", { exact: true })).toBeVisible();
  // Up from an empty composer opens the latest own pending message in place; Escape returns to the composer.
  await composer.click();
  await composer.press("ArrowUp");
  const firstEdit = row.getByRole("textbox", { name: `Edit queued message ${queued.sequence}` });
  await expect(firstEdit).toBeFocused();
  await expect(firstEdit).toHaveValue("Pending browser message to edit and cancel");
  await page.screenshot({ path: info.outputPath("pending-inline-edit.png") });
  await firstEdit.fill("Discarded by Escape");
  await firstEdit.press("Escape");
  await expect(firstEdit).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(row).toContainText("Pending browser message to edit and cancel");
  await actions.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Start thread", "Start focused task…", "Copy link", "Copy message", "Edit message", "Cancel message"]);
  await page.screenshot({ path: info.outputPath("pending-message-actions.png") });
  await page.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  await expect(firstEdit).toBeFocused();
  await firstEdit.fill("Updated pending browser message");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  const updated = row;
  await expect(updated).toContainText("Updated pending browser message");
  await expect(observerRow).toContainText("Updated pending browser message");
  await expect(actions).toBeFocused();
  await actions.click();
  await page.getByRole("menuitem", { name: "Cancel message", exact: true }).click();
  await expect(updated.getByRole("button", { name: "Keep", exact: true })).toBeFocused();
  await updated.getByRole("button", { name: "Cancel message", exact: true }).click();
  await expect(updated.getByText("Canceled", { exact: true })).toBeVisible();

  const racing = await post("Pending browser message before dispatch");
  const conflict = messageRow(racing.sequence);
  await expect(conflict).toContainText("Pending browser message before dispatch");
  await composer.fill("Independent composer draft");
  await conflict.getByRole("button", { name: `Open actions for message ${racing.sequence}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  const edit = conflict.getByRole("textbox", { name: `Edit queued message ${racing.sequence}` });
  await edit.fill("Keep this edit after dispatch begins");
  await page.route(`**/local/conversations/${data.conversationId}/messages/${racing.id}`, async route => {
    expect((await request.post(`${fixture}/steering-fixture?action=admit&messageId=${racing.id}`)).ok()).toBe(true);
    await route.continue();
  }, { times: 1 });
  await conflict.getByRole("button", { name: "Save", exact: true }).click();
  await expect(conflict.getByRole("status")).toContainText("Delivery began before your edit");
  await expect(edit).toHaveValue("Keep this edit after dispatch begins");
  await expect(composer).toHaveValue("Independent composer draft");
});

test("keeps pending thread edits and unavailable steering in the thread pane", async ({ page, request }, info) => {
  const data = await open(page, request);
  const rootResponse = await request.post(`${api}/conversations/${data.conversationId}/messages`, {
    data: { participantId: data.authorId, to: [], body: "Thread editing context" },
  });
  expect(rootResponse.ok()).toBe(true);
  const root = (await rootResponse.json()).message as { id: string };
  const threadResponse = await request.post(`${api}/conversations/${data.conversationId}/threads`, {
    data: { actorIdentityId: data.authorId, rootMessageId: root.id },
  });
  expect(threadResponse.ok()).toBe(true);
  const threadData = await threadResponse.json();
  const threadId = threadData.thread?.id ?? threadData.conversation?.id;
  expect(threadId).toBeTruthy();
  // Open as the thread pane beside the parent, where Escape would otherwise dismiss the pane.
  await page.goto(`/app/workspaces/${data.workspaceId}/conversations/${data.conversationId}?threadId=${threadId}`);
  const reply = page.getByRole("combobox", { name: "Thread reply", exact: true });
  // Escape in a thread's inline editor ends the edit without closing the thread pane.
  const threadQueued = await request.post(`${api}/conversations/${threadId}/messages`, {
    data: { participantId: data.authorId, to: [data.agentId], body: "Queued thread reply" },
  });
  expect(threadQueued.ok()).toBe(true);
  const threadSequence = (await threadQueued.json()).message.sequence as number;
  const threadPane = page.getByRole("dialog", { name: "Thread", exact: true });
  const threadRow = threadPane.locator(`article[data-message-sequence="${threadSequence}"]`);
  await expect(threadRow.getByText("Queued", { exact: true })).toBeVisible();
  await reply.click();
  await reply.press("ArrowUp");
  const threadEdit = threadRow.getByRole("textbox", { name: `Edit queued message ${threadSequence}` });
  await expect(threadEdit).toBeFocused();
  await threadEdit.press("Escape");
  await expect(threadEdit).toHaveCount(0);
  await expect(threadPane).toBeVisible();
  await expect(reply).toBeFocused();
  // No working target here: the delivery popup states why, concisely, and stays queued.
  await threadRow.getByRole("button", { name: `Queued: delivery options for message ${threadSequence}`, exact: true }).click();
  const unavailableSteer = page.getByRole("menuitem", { name: "Steer @builder", exact: true });
  await expect(unavailableSteer).toBeDisabled();
  await expect(unavailableSteer).toHaveAccessibleDescription("@builder isn’t working right now. This message stays queued.");
  await page.screenshot({ path: info.outputPath("queued-delivery-unavailable.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(threadPane).toBeVisible();
  await reply.click();
  await reply.fill("@builder Thread scope guidance");
  await reply.press("Control+Shift+Enter");
  await expect(page.getByLabel("Steering status")).toContainText("No recipient agent is working");
  await expect(reply).toHaveValue("@builder Thread scope guidance");
});
