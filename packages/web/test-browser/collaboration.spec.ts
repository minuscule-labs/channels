import { canonicalBrowserPath, encodeBrowserId, decodeBrowserId } from "@minu/channels-core/browser-urls";
import { openParticipantSection, showParticipants } from "./participant-menu";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { mockActionRequests } from "./agent-action-fixtures";
import { installNotificationAudioMock } from "./notification-audio";

const conversationsBase = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const controlBase = `http://127.0.0.1:${process.env.MINU_TEST_CONTROL_PORT ?? 58411}`;
const fixtureBase = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

async function launchAuthenticated(
  page: Page,
  request: APIRequestContext,
  destination: string,
  actor: "owner" | "member" = "owner",
): Promise<void> {
  const response = await request.get(
    `${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}&actor=${actor}`,
  );
  expect(response.ok()).toBe(true);
  const { launchUrl } = await response.json() as { launchUrl: string };
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
}

async function openParticipantActions(page: Page, participantName: string): Promise<void> {
  await showParticipants(page);
  await page.getByRole("button", { name: `Open actions for ${participantName}` }).first().click();
}

async function openWorkspaceActions(page: Page, workspaceName: string): Promise<void> {
  const trigger = page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true });
  await expect(trigger.locator("svg")).toHaveClass(/lucide-settings/);
  await trigger.click();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Agents", exact: true })).toBeVisible();
}

async function openWorkspaceSettings(page: Page, workspaceName: string): Promise<void> {
  const settingsNavigation = page.getByRole("navigation", { name: "Workspace settings", exact: true });
  await expect(settingsNavigation.or(page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true }))).toBeVisible();
  if (await settingsNavigation.isVisible()) {
    await settingsNavigation.getByRole("link", { name: "General", exact: true }).click();
    return;
  }
  await openWorkspaceActions(page, workspaceName);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
}

async function changeNotificationSound(page: Page, workspaceName: string, sound: "off" | "mentions" | "all"): Promise<void> {
  await openWorkspaceSettings(page, workspaceName);
  const settings = page.getByRole("main", { name: "Workspace Settings", exact: true });
  await settings.getByLabel("Notification sound").selectOption(sound);
  await page.goBack();
}

async function openAgentEditor(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: `Agent actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
}

async function openWorkspaceAgents(page: Page, workspaceName: string): Promise<void> {
  const settingsNavigation = page.getByRole("navigation", { name: "Workspace settings", exact: true });
  await expect(settingsNavigation.or(page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true }))).toBeVisible();
  if (await settingsNavigation.isVisible()) {
    await settingsNavigation.getByRole("link", { name: "Agents", exact: true }).click();
    return;
  }
  await openWorkspaceActions(page, workspaceName);
  await page.getByRole("link", { name: "Agents", exact: true }).click();
}

test("redirects an authenticated legacy Channel link to its Conversation", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string }>;
  };
  const conversationId = conversations[0]!.id;

  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/channels/${conversationId}`);

  await expect(page).toHaveURL(new RegExp(`${canonicalBrowserPath(`/app/workspaces/${workspaceId}/conversations/${conversationId}`)}$`));
  await expect(page.getByLabel("Live updates live")).toBeVisible();
});

test("hides sidebar lifecycle controls from an active Workspace member", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversation = conversations[0]!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversation.id}`, "member");
  await expect(page.getByRole("heading", { name: `${conversation.name}` })).toBeVisible();
  await expect(page.getByLabel(`Conversation actions for ${conversation.name}`)).toHaveCount(0);
});

test("shows brief turn issue notices in chat while keeping detailed diagnostics owner/admin-only", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspaceId = workspaces.find(({ name }) => name === "Browser Test")!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversation = conversations.find(({ name }) => name === "browser-collaboration")!;
  await request.post(`${fixtureBase}/member-participant?value=true`);
  await request.post(`${fixtureBase}/turn-failures?value=true`);
  try {
    await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversation.id}`);
    await expect(page.getByRole("button", { name: "View Runtime issue details for Builder Agent", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "View issue details for Builder Agent", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Issues:/ })).toHaveCount(0);
    await page.getByRole("button", { name: "View Runtime issue details for Builder Agent", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "Details for Builder Agent", exact: true });
    const href = await modal.getByRole("link", { name: "Open diagnostics", exact: true }).getAttribute("href");
    await page.goto(href!);
    const diagnostics = page.getByRole("main", { name: "Participant diagnostics", exact: true });
    const failures = diagnostics.getByLabel("Issue diagnostics");
    await expect(failures).toContainText("Runtime request timed out");
    await expect(failures).toContainText("Builder Agent");
    await expect(failures).toContainText("2 attempts");
    await expect(failures).toContainText("Recommended: Retry request");
    await expect(failures.getByRole("button", { name: "Open diagnostic", exact: true })).toHaveCount(0);
    await expect(failures.getByRole("button", { name: "View triggering message #1", exact: true })).toBeVisible();
    expect(await failures.innerText()).not.toMatch(/triggerMessageId|binding|session|fixture-turn-failure-token/i);

    await diagnostics.getByRole("link", { name: "Back to conversation", exact: true }).click();
    await openParticipantActions(page, "Builder Agent");
    await openParticipantSection(page, "Inspect");
    await page.getByRole("menuitem", { name: "Details", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Details for Builder Agent", exact: true }).getByLabel("Issue diagnostics")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Open diagnostics", exact: true })).toBeVisible();

    await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversation.id}`, "member");
    await expect(page.getByRole("status", { name: "Issue notice for Builder Agent", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "View issue details for Builder Agent", exact: true })).toHaveCount(0);
    await showParticipants(page);
    const memberDetails = page.getByRole("button", { name: "Open actions for Builder Agent", exact: true });
    await memberDetails.click();
    await openParticipantSection(page, "Inspect");
    await page.getByRole("menuitem", { name: "Details", exact: true }).click();
    await expect(page.getByLabel("Issue diagnostics")).toHaveCount(0);
  } finally {
    await request.post(`${fixtureBase}/turn-failures?value=false`);
    await request.post(`${fixtureBase}/member-participant?value=false`);
  }
});

test("sidebar lifecycle controls offer snooze schedules and surface a blocked settlement", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversation = conversations[0]!;
  await request.post(`${fixtureBase}/agent-activity?phase=running`);
  try {
    await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversation.id}`);
    const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: conversation.name, exact: true }) }).first();
    const actions = row.getByLabel(`Conversation actions for ${conversation.name}`);
    await actions.click();
    const snooze = page.getByRole("button", { name: /^Snooze/ });
    expect((await snooze.boundingBox())!.x).toBeGreaterThan((await actions.boundingBox())!.x);
    await snooze.click();
    await expect(page.getByText("In 1 hour", { exact: true })).toBeVisible();
    await expect(page.getByText("In 3 hours", { exact: true })).toBeVisible();
    await expect(page.getByText(/^(This|Tomorrow) evening$/)).toBeVisible();
    await expect(page.getByText("Tomorrow", { exact: true })).toBeVisible();
    await expect(page.getByText("Next week", { exact: true })).toBeVisible();
    await expect(page.getByLabel(`Snooze ${conversation.name} until`)).toBeVisible();
    await page.getByRole("button", { name: "Settled", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("must be idle or stopped");
  } finally {
    await request.post(`${fixtureBase}/agent-activity?phase=idle`);
  }
});

test("sends idempotently, refreshes rosters, and catches up after reconnect", async ({ page, request }) => {
  const workspacesResponse = await request.get(`${conversationsBase}/workspaces`);
  const { workspaces } = await workspacesResponse.json() as { workspaces: Array<{ id: string }> };
  const workspaceId = workspaces[0]!.id;
  const conversationsResponse = await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`);
  const { conversations } = await conversationsResponse.json() as { conversations: Array<{ id: string }> };
  const conversationId = conversations[0]!.id;
  const membersResponse = await request.get(`${conversationsBase}/workspaces/${workspaceId}/members`);
  const { members } = await membersResponse.json() as {
    members: Array<{ identityId: string; mentionHandle: string }>;
  };
  const human = members.find(({ mentionHandle }) => mentionHandle === "david")!;
  const agent = members.find(({ mentionHandle }) => mentionHandle === "builder")!;

  const idempotencyKeys: string[] = [];
  const messageAuthors: string[] = [];
  page.on("request", (outgoing) => {
    if (outgoing.method() === "POST" && outgoing.url().endsWith(`/conversations/${conversationId}/messages`)) {
      const key = outgoing.headers()["idempotency-key"];
      if (key) idempotencyKeys.push(key);
      const body = outgoing.postDataJSON() as { participantId?: string };
      if (body.participantId) messageAuthors.push(body.participantId);
    }
  });

  await launchAuthenticated(
    page,
    request,
    `/app/workspaces/${workspaceId}/conversations/${conversationId}`,
  );
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  await expect(page.getByRole("heading", { name: "browser-collaboration" })).toBeVisible();
  await expect(page.locator("#workspace-switcher")).toHaveValue(workspaceId);
  await expect(page.locator(".connection-pill")).toHaveCount(0);
  await expect(page.getByText(/Conversation ID|roster \d+/)).toHaveCount(0);
  await expect(page.getByText("Verify the browser collaboration flow.", { exact: false })).toBeVisible();
  await showParticipants(page);
  await expect(page.getByTitle("Runtime: Idle")).toBeVisible();
  const composer = page.getByRole("combobox", { name: "Conversation message" });
  await expect(composer).toHaveAttribute("rows", "1");
  await expect(composer).toHaveAttribute("placeholder", "Message #browser-collaboration");
  const sendButton = page.getByRole("button", { name: "Send message", exact: true });
  await expect(sendButton).toHaveText("");
  await expect(page.getByText(/@mention wakes an agent|Sending as @david/)).toHaveCount(0);
  await expect(page.getByText("Send as", { exact: true })).toHaveCount(0);

  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
    key: `minu.conversations.author.${workspaceId}`,
    value: agent.identityId,
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(composer).toHaveAttribute("placeholder", "Message #browser-collaboration");
  await expect(page.getByText("Sending as @david", { exact: true })).toHaveCount(0);

  const compactHeight = await composer.evaluate((element) => element.clientHeight);
  const expectedCompactHeight = await composer.evaluate((element) => {
    const style = getComputedStyle(element);
    return Number.parseFloat(style.lineHeight) + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
  });
  expect(Math.abs(compactHeight - expectedCompactHeight)).toBeLessThanOrEqual(1);
  const sendBounds = await sendButton.boundingBox();
  expect(sendBounds).not.toBeNull();
  expect(Math.abs(sendBounds!.width - sendBounds!.height)).toBeLessThanOrEqual(1);
  await composer.fill(Array.from({ length: 20 }, (_, index) => `visual line ${index + 1}`).join("\n"));
  await expect.poll(() => composer.evaluate((element) => ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight, overflowY: getComputedStyle(element).overflowY })))
    .toMatchObject({ overflowY: "auto" });
  expect(await composer.evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(340);
  await composer.fill("");
  await expect.poll(() => composer.evaluate((element) => element.clientHeight)).toBe(compactHeight);
  await composer.fill("@b");
  await expect(page.getByRole("listbox", { name: "Mention suggestions", exact: true }).getByRole("option", { name: /@builder/ })).toBeVisible();
  await composer.press("Enter");
  await composer.pressSequentially("Browser reply.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("log").getByText("@builder Browser reply.", { exact: true })).toBeVisible();
  expect(idempotencyKeys[0]).toBeTruthy();
  await expect(composer).toHaveValue("");
  await expect.poll(() => composer.evaluate((element) => element.clientHeight)).toBe(compactHeight);

  await composer.fill("First line");
  await composer.press("Control+Enter");
  await expect(composer).toHaveValue("First line\n");
  await composer.pressSequentially("Second line");
  await composer.press("Enter");
  await expect(composer).toHaveValue("");
  await expect(page.getByRole("log").getByText(/First line\s+Second line/)).toBeVisible();

  const update = await request.patch(
    `${conversationsBase}/workspaces/${workspaceId}/members/${agent.identityId}`,
    { data: { actorIdentityId: human.identityId, roleLabel: "principal builder" } },
  );
  expect(update.ok()).toBe(true);
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Details", exact: true }).click();
  const participantDetails = page.getByRole("dialog", { name: "Details for Builder Agent", exact: true });
  await expect(participantDetails.getByText("principal builder", { exact: true })).toBeVisible();
  await expect(participantDetails.getByText("Implements features and verifies changes.", { exact: true })).toBeVisible();
  await participantDetails.getByRole("button", { name: "Close participant details" }).click();
  await expect(page.locator("#workspace-switcher")).toHaveValue(workspaceId);
  await expect(page.getByText(/Conversation ID|roster \d+/)).toHaveCount(0);

  const disconnect = await request.post(`${fixtureBase}/disconnect`);
  expect(disconnect.ok()).toBe(true);
  await expect(page.getByLabel("Live updates disconnected")).toBeVisible({ timeout: 10_000 });

  await composer.fill("@builder Preserve and retry this draft.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Your draft was preserved");
  await expect(composer).toHaveValue("@builder Preserve and retry this draft.");
  const failedKey = idempotencyKeys.at(-1);

  await expect(page.getByLabel("Live updates live")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Retry same message" }).click();
  await expect(page.getByRole("log").getByText("@builder Preserve and retry this draft.", { exact: true })).toBeVisible();
  expect(idempotencyKeys.at(-1)).toBe(failedKey);
  await expect(composer).toHaveValue("");
  await expect(page.getByText("Message created while the browser was offline.", { exact: true })).toBeVisible();
  expect(messageAuthors.length).toBeGreaterThan(0);
  expect(new Set(messageAuthors)).toEqual(new Set([human.identityId]));
});

test("signing in again after an unconfirmed authentication failure retains the draft and exact send key", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json();
  const workspaceId = workspaces[0].id;
  const { members } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/members`)).json();
  const human = members.find((member: { mentionHandle: string }) => member.mentionHandle === "david");
  const agent = members.find((member: { mentionHandle: string }) => member.mentionHandle === "builder");
  const created = await request.post(`${conversationsBase}/conversations`, { data: {
    workspaceId, name: "browser-session-expiry", participantIds: [human.identityId, agent.identityId], actorIdentityId: human.identityId,
  } });
  expect(created.ok()).toBe(true);
  const { conversation } = await created.json();
  const destination = `/app/workspaces/${workspaceId}/conversations/${conversation.id}`;
  const body = "@builder Browser session expiry original question.";
  const keys: string[] = [], actions: string[] = [];
  page.on("request", outgoing => {
    if (outgoing.method() !== "POST") return;
    if (outgoing.url().endsWith(`/conversations/${conversation.id}/messages`)) keys.push(outgoing.headers()["idempotency-key"]!);
    if (outgoing.url().endsWith("/agent-actions")) actions.push(outgoing.postDataJSON().action);
  });
  await launchAuthenticated(page, request, destination);
  const composer = page.getByRole("combobox", { name: "Conversation message" });
  await expect(composer).toBeEnabled();
  await page.route(`**/local/conversations/${conversation.id}/messages`, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch({ url: `${controlBase}/local/conversations/${conversation.id}/messages` });
    expect(response.status()).toBe(201);
    // Model a committed send whose response arrives after authentication is lost.
    // Real server-side expiry before/after persistence is covered by the HTTP tests.
    await page.context().clearCookies();
    await route.fulfill({ status: 401, json: { error: "Local browser session required" } });
  }, { times: 1 });
  await composer.fill(body);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Your draft was preserved");
  await expect(composer).toHaveValue(body);
  expect(keys).toHaveLength(1); expect(keys[0]).toBeTruthy();
  const saved = (await (await request.get(`${conversationsBase}/conversations/${conversation.id}/messages`)).json()).messages
    .filter((message: { body: string }) => message.body === body);
  expect(saved).toHaveLength(1);

  await launchAuthenticated(page, request, destination);
  await expect(composer).toHaveValue(body);
  expect(keys).toHaveLength(1); // Restoring authentication never automatically replays a mutation.
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(composer).toHaveValue("");
  expect(keys).toEqual([keys[0], keys[0]]);
  const observed = (await (await request.get(`${conversationsBase}/conversations/${conversation.id}/messages`)).json()).messages
    .filter((message: { body: string }) => message.body === body);
  expect(observed).toHaveLength(1); expect(observed[0].id).toBe(saved[0].id);
  expect(actions).toEqual([]);
});

test("keeps Workspace navigation responsive with more Conversations than the browser connection limit", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const primary = workspaces.find(({ name }) => name === "Browser Test")!;
  const secondary = workspaces.find(({ name }) => name === "Browser Secondary")!;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${primary.id}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  expect(conversations.length).toBeGreaterThan(6);
  const active = conversations.find(({ name }) => name === "browser-collaboration")!;
  await launchAuthenticated(page, request, `/app/workspaces/${primary.id}/conversations/${active.id}`);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  // SharedWorker requests are not owned by an individual page's network session.
  await expect.poll(async () => (await (await request.get(`${fixtureBase}/stream-metrics`)).json()).active).toBe(1);

  const fetchDuration = await page.evaluate(async () => {
    const startedAt = performance.now();
    const response = await fetch("/workspaces");
    if (!response.ok) throw new Error(`Workspace request failed (${response.status})`);
    return performance.now() - startedAt;
  });
  expect(fetchDuration).toBeLessThan(1_000);

  await page.getByLabel("Selected Workspace").first().selectOption(secondary.id);
  await expect(page.getByRole("heading", { name: "secondary-collaboration" })).toBeVisible({ timeout: 2_000 });
  await page.getByLabel("Selected Workspace").first().selectOption(primary.id);
  await expect(page.getByRole("heading", { name: "browser-collaboration" })).toBeVisible({ timeout: 2_000 });
});

test("tracks durable unread mentions and plays only opt-in contextual sound", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces[0]!;
  const workspaceId = workspace.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversationId = conversations[0]!.id;
  await page.addInitScript(installNotificationAudioMock);
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversationId}`);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);

  await page.getByRole("link", { name: /alternate-collaboration/ }).first().click();
  await request.post(`${fixtureBase}/peer-message?mention=true&body=Unread%20mention`);
  const unread = page.getByLabel(/1 unread message, 1 direct mention/).first();
  await expect(unread).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel("Selected Workspace").first().locator("option:checked")).toContainText("1 unread");
  await expect(page).toHaveTitle(/\(1\) MinuCrew/);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);

  await changeNotificationSound(page, workspace.name, "mentions");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);
  await request.post(`${fixtureBase}/peer-message?duplicate=true&body=Agent%20reply`);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount), { timeout: 10_000 }).toBe(2);

  await page.getByRole("link", { name: /browser-collaboration/ }).first().click();
  await expect(page.getByText("Agent reply", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/unread message/)).toHaveCount(0);
  await expect(page).toHaveTitle("MinuCrew");
  await changeNotificationSound(page, workspace.name, "off");
  await page.getByRole("link", { name: /alternate-collaboration/ }).first().click();
  await request.post(`${fixtureBase}/peer-message?body=Muted%20agent%20reply`);
  await expect(page.getByLabel(/1 unread message/).first()).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);
  await page.getByRole("link", { name: /browser-collaboration/ }).first().click();
  await expect(page.getByText("Muted agent reply", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/unread message/)).toHaveCount(0);

  await page.getByRole("link", { name: /alternate-collaboration/ }).first().click();
  await request.post(`${fixtureBase}/peer-message?author=human&body=Own%20message`);
  await page.waitForTimeout(5_500);
  await expect(page.getByLabel(/unread message/)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openWorkspaceSettings(page, workspace.name);
  await expect(page.getByLabel("Notification sound")).toHaveValue("off");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);
});

test("restored sound unlocks on pointer and keyboard interaction without changing the preference", async ({ page, request, context }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces.find(({ name }) => name === "Browser Test")!;
  await page.addInitScript(installNotificationAudioMock);
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/agents`);
  await changeNotificationSound(page, workspace.name, "all");
  // Reloading an Agents page alone does not subscribe to remembered history.
  // A viewed peer keeps this Conversation eligible while the preference is restored.
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspace.id}/conversations`)).json();
  const primary = conversations.find(({ name }: { name: string }) => name === "browser-collaboration");
  const peer = await context.newPage();
  await peer.goto(`/app/workspaces/${workspace.id}/conversations/${primary.id}`, { waitUntil: "domcontentloaded" });
  await expect(peer.getByLabel("Live updates live")).toBeVisible();
  const savedSound = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("minu-channels:sound:"))?.[1]);

  for (const interaction of ["pointer", "keyboard"] as const) {
    await page.reload({ waitUntil: "domcontentloaded" });
    // Storage and init-mock counters exist before the authenticated app has restored sound.
    await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
    await expect.poll(savedSound).toBe("all");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __audioContextCount: number }).__audioContextCount)).toBe(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);
    if (interaction === "pointer") await page.getByRole("heading", { name: "Workspace agents", exact: true }).click();
    else await page.keyboard.press("Shift");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __audioResumeCount: number }).__audioResumeCount)).toBe(1);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);
    const result = await request.post(`${fixtureBase}/peer-message?body=Restored%20${interaction}%20sound`);
    expect(result.ok()).toBe(true);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount), { timeout: 10_000 }).toBe(2);
  }

  await changeNotificationSound(page, workspace.name, "off");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
  await expect.poll(savedSound).toBe("off");
  await page.keyboard.press("Shift");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __audioContextCount: number }).__audioContextCount)).toBe(0);
  await peer.close();
});

test("tracks an inactive visited Workspace incrementally with cursor-bounded requests", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const primary = workspaces.find(({ name }) => name === "Browser Test")!;
  const secondary = workspaces.find(({ name }) => name === "Browser Secondary")!;
  const { conversations: secondaryConversations } = await (await request.get(`${conversationsBase}/workspaces/${secondary.id}/conversations`)).json() as {
    conversations: Array<{ id: string }>;
  };
  const secondaryConversationId = secondaryConversations[0]!.id;
  const messageRequests: string[] = [];
  page.on("request", (outgoing) => {
    if (outgoing.url().includes(`/conversations/${secondaryConversationId}/messages`)) messageRequests.push(outgoing.url());
  });
  await page.addInitScript(installNotificationAudioMock);
  await launchAuthenticated(page, request, `/app/workspaces/${secondary.id}/conversations/${secondaryConversationId}`);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  messageRequests.length = 0;
  await page.getByLabel("Selected Workspace").first().selectOption(primary.id);
  await expect(page.getByRole("heading", { name: "browser-collaboration" })).toBeVisible();
  await changeNotificationSound(page, primary.name, "all");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);

  await request.post(`${fixtureBase}/disconnect?workspace=inactive`);
  await expect(page.getByLabel("Selected Workspace").first().locator(`option[value="${secondary.id}"]`)).toContainText("1 unread", { timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);
  await request.post(`${fixtureBase}/peer-message?workspace=inactive&body=Subsequent%20live`);
  await expect(page.getByLabel("Selected Workspace").first().locator(`option[value="${secondary.id}"]`)).toContainText("2 unread", { timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);
  await expect(page).toHaveTitle(/\(2\) MinuCrew/);
  await expect.poll(() => messageRequests.some((requestUrl) => {
    const url = new URL(requestUrl);
    return url.searchParams.has("afterSequence") && url.searchParams.get("limit") === "100";
  })).toBe(true);
  expect(messageRequests.filter((requestUrl) => !new URL(requestUrl).searchParams.has("limit"))).toHaveLength(0);
  expect(messageRequests.filter((requestUrl) => new URL(requestUrl).searchParams.has("limit"))
    .every((requestUrl) => new URL(requestUrl).searchParams.get("limit") === "100")).toBe(true);
});

test("resets near-end and unseen state across parameter-only Conversation navigation", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspaceId = workspaces.find(({ name }) => name === "Browser Test")!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const primary = conversations.find(({ name }) => name === "browser-collaboration")!;
  const alternate = conversations.find(({ name }) => name === "alternate-collaboration")!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${primary.id}`);
  await request.post(`${fixtureBase}/peer-message?count=35&body=Navigation%20scroll`);
  await expect(page.getByText("Navigation scroll 35", { exact: true })).toBeVisible();
  const timeline = page.locator(".minu-scroll.absolute");
  await timeline.evaluate((element) => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await page.getByRole("link", { name: "alternate-collaboration" }).first().click();
  await expect(page.getByRole("heading", { name: "alternate-collaboration" })).toBeVisible();
  await request.post(`${fixtureBase}/peer-message?conversation=alternate&body=Alternate%20fresh`);
  await expect(page.getByText("Alternate fresh", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /new message/ })).toHaveCount(0);
  await expect(page.getByLabel(/unread message/)).toHaveCount(0);
  expect(alternate.id).toBeTruthy();
});

test("advances the durable read cursor only when a real visible timeline is near its end", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspace = workspaces[0]!;
  const workspaceId = workspace.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as { conversations: Array<{ id: string }> };
  const conversationId = conversations[0]!.id;
  const { members } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/members`)).json() as {
    members: Array<{ identityId: string; mentionHandle: string }>;
  };
  const humanId = members.find(({ mentionHandle }) => mentionHandle === "david")!.identityId;
  await page.addInitScript(installNotificationAudioMock);
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversationId}`);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  await changeNotificationSound(page, workspace.name, "mentions");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);
  await request.post(`${fixtureBase}/peer-message?count=35&body=Scroll%20fixture`);
  await expect(page.getByText("Scroll fixture 35", { exact: true })).toBeVisible();
  const cursorKey = `minu-channels:last-read:${humanId}:${conversationId}`;
  await expect.poll(() => page.evaluate((key) => Number(localStorage.getItem(key) ?? 0), cursorKey)).toBeGreaterThan(0);

  const timeline = page.locator(".minu-scroll.absolute");
  await expect.poll(() => timeline.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await timeline.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await page.waitForTimeout(100);
  await request.post(`${fixtureBase}/peer-message?body=Held%20unread`);
  await expect(page.getByRole("button", { name: "1 new message" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);
  const heldCursor = await page.evaluate((key) => Number(localStorage.getItem(key) ?? 0), cursorKey);
  await page.waitForTimeout(250);
  expect(await page.evaluate((key) => Number(localStorage.getItem(key) ?? 0), cursorKey)).toBe(heldCursor);

  await page.getByRole("button", { name: "1 new message" }).click();
  await expect.poll(() => page.evaluate((key) => Number(localStorage.getItem(key) ?? 0), cursorKey)).toBeGreaterThan(heldCursor);
});

test("sounds for an unfocused visible window but stays quiet at the end of a focused chat", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces.find(({ name }) => name === "Browser Test")!;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspace.id}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversation = conversations.find(({ name }) => name === "browser-collaboration")!;
  await page.addInitScript(installNotificationAudioMock);
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/conversations/${conversation.id}`);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  await page.bringToFront();
  await changeNotificationSound(page, workspace.name, "all");
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);

  await request.post(`${fixtureBase}/peer-message?body=Focused%20reply`);
  await expect(page.getByText("Focused reply", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(0);

  // Headless tab switching also changes visibility. Isolate the case of a still-
  // visible browser window losing focus to another application instead.
  await page.evaluate(() => Object.defineProperty(document, "hasFocus", { value: () => false, configurable: true }));
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("visible");
  await request.post(`${fixtureBase}/peer-message?duplicate=true&body=Unfocused%20reply`);
  await expect(page.getByText("Unfocused reply", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);

  await request.post(`${fixtureBase}/peer-message?author=human&body=Unfocused%20own%20message`);
  await expect(page.getByText("Unfocused own message", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);

  await page.evaluate(() => Reflect.deleteProperty(document, "hasFocus"));
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  await request.post(`${fixtureBase}/peer-message?body=Refocused%20reply`);
  await expect(page.getByText("Refocused reply", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __soundCount: number }).__soundCount)).toBe(2);
});

test("hides identity-scoped notification preferences when session capability is unavailable", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspace = workspaces[0]!;
  const workspaceId = workspace.id;
  await page.route("**/local/session", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "Session unavailable" }),
  }));
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/agents`);
  await expect(page.getByRole("navigation", { name: "Workspace settings", exact: true })).toBeVisible();
  await openWorkspaceSettings(page, workspace.name);
  await expect(page.getByRole("main", { name: "Workspace Settings", exact: true })).toBeVisible();
  await expect(page.getByLabel("Notification sound")).toHaveCount(0);
});

test("summarizes Conversation-wide agent activity below the composer", async ({ page, request }) => {
  // Seven sequential activity changes can each wait for the five-second Runtime poll.
  test.setTimeout(60_000);
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspaceId = workspaces.find(({ name }) => name === "Browser Test")!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversationId = conversations.find(({ name }) => name === "browser-collaboration")!.id;
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversationId}`);
  const strip = page.getByRole("region", { name: "Conversation agent activity" });
  try {
    await request.post(`${fixtureBase}/agent-activity?phase=running&queued=2`);
    await expect(strip).toContainText(/@builder is working · 1m \d+s · 2 pending messages/, { timeout: 10_000 });
    await showParticipants(page);
    await expect(page.getByTitle("Runtime: Working · activity unavailable")).toBeVisible();
    await expect(strip).not.toContainText(/Verify the browser collaboration flow|message_|tool|prompt|error/i);
    expect((await strip.boundingBox())!.y).toBeGreaterThan((await page.getByRole("combobox", { name: "Conversation message" }).boundingBox())!.y);

    await request.post(`${fixtureBase}/agent-activity?phase=running&queued=2&exact=false`);
    await expect(strip).toContainText("At least 2 pending messages", { timeout: 10_000 });
    await request.post(`${fixtureBase}/agent-activity?phase=running&queued=0&exact=false`);
    await expect(strip.locator("li")).toHaveText(/@builder is working · 1m \d+s$/, { timeout: 10_000 });
    await request.post(`${fixtureBase}/agent-activity?phase=using_tools&queued=1`);
    await expect(strip).toContainText(/@builder is using tools.*1 pending message/, { timeout: 10_000 });
    await request.post(`${fixtureBase}/agent-activity?phase=responding&queued=1`);
    await expect(strip).toContainText(/@builder is responding.*1 pending message/, { timeout: 10_000 });
    await request.post(`${fixtureBase}/agent-activity?phase=retrying&queued=1`);
    await expect(strip).toContainText(/@builder is retrying \(attempt 2\).*1 pending message/, { timeout: 10_000 });
    await openParticipantActions(page, "Builder Agent");
    await openParticipantSection(page, "Agent");
    await page.getByRole("menuitem", { name: "Cancel current", exact: true }).click();
    await expect(strip).toContainText("@builder is canceling", { timeout: 10_000 });
  } finally {
    await request.post(`${fixtureBase}/agent-activity?phase=idle`);
  }
  await expect(strip).toHaveCount(0, { timeout: 10_000 });
});

test("reconnects an existing reachable session and exposes only safe diagnostic capabilities", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspaceId = workspaces.find(({ name }) => name === "Browser Test")!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversationId = conversations.find(({ name }) => name === "browser-collaboration")!.id;
  const lifecycleRequests: Array<{ action: string; identityId: string }> = [];
  page.on("request", outgoing => {
    if (outgoing.method() === "POST" && outgoing.url().endsWith(`/local/conversations/${conversationId}/agent-actions`)) lifecycleRequests.push(outgoing.postDataJSON());
  });
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversationId}`);
  await request.post(`${fixtureBase}/detach-agent`);
  await showParticipants(page);
  await expect(page.getByTitle("Runtime: Disconnected")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Open actions for Builder Agent" }).first()).toBeVisible();
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Reconnect", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Resume/ })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "New session", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Diagnostics", exact: true }).click();
  await expect(page.getByText("disconnected", { exact: true })).toBeVisible();
  await expect(page.locator("dt", { hasText: "Safe activity" }).locator("+ dd")).toHaveText("Unavailable");
  await expect(page.locator("dt", { hasText: "Interrupt" }).locator("+ dd")).toHaveText("Available");
  await expect(page.locator("dt", { hasText: "Reconnect existing" }).locator("+ dd")).toHaveText("Available");
  expect(await page.locator("body").innerText()).not.toMatch(/private-browser-session|runtimeSessionId|\/tmp|SECRET_DIAGNOSTIC/);

  await request.post(`${fixtureBase}/runtime-capabilities?mode=failed`);
  await expect(page.getByText("Not verified", { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  expect(await page.locator("body").innerText()).not.toContain("SECRET_RUNTIME_CAPABILITY_TRANSPORT");
  await page.getByRole("link", { name: "Back to conversation", exact: true }).click();
  await openParticipantActions(page, "Builder Agent");
  await expect(page.getByRole("menuitem", { name: "Reconnect", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await request.post(`${fixtureBase}/runtime-capabilities?mode=available`);

  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Reconnect", exact: true })).toBeVisible({ timeout: 10_000 });
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Reconnect", exact: true }).click();
  await expect(page.getByTitle("Runtime: Idle")).toBeVisible();
  expect(lifecycleRequests).toHaveLength(1);
  expect(lifecycleRequests[0]!.action).toBe("reconnect");
  expect(lifecycleRequests.some(({ action }) => action.startsWith("replace"))).toBe(false);

  await request.post(`${fixtureBase}/detach-agent`);
  await request.post(`${fixtureBase}/runtime-reachable?value=false`);
  await expect(page.getByTitle("Runtime: Offline")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Open diagnostic", exact: true })).toHaveCount(0);
  await openParticipantActions(page, "Builder Agent");
  await expect(page.getByRole("menuitem", { name: "New session", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Reconnect", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Resume/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await request.post(`${fixtureBase}/runtime-reachable?value=true`);
  await expect(page.getByTitle("Runtime: Offline")).toBeVisible({ timeout: 10_000 });
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Reconnect", exact: true })).toBeVisible({ timeout: 10_000 });
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Reconnect", exact: true }).click();
  await expect(page.getByTitle("Runtime: Idle")).toBeVisible();
});

test("runs Conversation-scoped bulk lifecycle with one confirmation and visible partial results", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(
    `${conversationsBase}/workspaces/${workspaceId}/conversations`,
  )).json() as { conversations: Array<{ id: string }> };
  const conversationId = conversations[0]!.id;
  const { conversation: conversationMetadata } = await (await request.get(
    `${conversationsBase}/conversations/${conversationId}`,
  )).json() as { conversation: {
    participants: Array<Record<string, unknown> & { id: string }>;
    [key: string]: unknown;
  } };
  const builder = conversationMetadata.participants.find(({ type }) => type === "agent")!;
  const unboundId = "agent-unbound-browser";
  await page.route(`**/conversations/${conversationId}`, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ conversation: {
      ...conversationMetadata,
      participants: [...conversationMetadata.participants, {
        id: unboundId,
        type: "agent",
        displayName: "Unbound Agent",
        handle: "unbound-agent",
        status: "active",
      }],
    } }),
  }));
  await page.route(`**/local/conversations/${conversationId}/agents`, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      protocolVersion: 20,
      conversationId,
      agents: [
        {
          workspaceId, conversationId, identityId: builder.id, state: "idle",
          capabilities: { start: false, replace: false, stop: true, steer: false, interrupt: false, reconnect: false },
        },
        {
          workspaceId, conversationId, identityId: unboundId, state: "unbound",
          capabilities: { start: true, replace: false, stop: false, steer: false, interrupt: false, reconnect: false },
        },
      ],
    }),
  }));
  const requests = await mockActionRequests(page, conversationId);
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversationId}`);
  await showParticipants(page);
  await expect(page.getByRole("heading", { name: "Participants" })).toBeVisible();
  const unboundRow = page.getByRole("listitem").filter({
    has: page.getByText("Unbound Agent", { exact: true }),
  }).first();
  await expect(unboundRow.getByText("Unbound Agent", { exact: true })).toBeVisible();
  await expect(unboundRow.getByTitle("Runtime: Not started")).toBeVisible();
  const rowText = await unboundRow.textContent() ?? "";
  expect(rowText).not.toContain("@unbound-agent · agent");
  expect(rowText).toContain("Not started");
  const unboundActions = page.getByRole("button", { name: "Open actions for Unbound Agent" }).first();
  await unboundActions.focus();
  await page.keyboard.press("Enter");
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(unboundActions).toBeFocused();
  const actions = page.getByRole("button", { name: "Bulk actions" });
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Start eligible agents (1)" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Stop active agents (1)" }).click();
  const confirmation = page.getByRole("dialog", { name: "Stop active agents?", exact: true });
  await expect(confirmation).toContainText("Active work will be interrupted");
  await expect(confirmation.getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirmation.getByRole("button", { name: "Stop active agents" }).click();
  await expect(confirmation).toHaveCount(0);
  await unboundActions.click();
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toBeDisabled();
  await openParticipantSection(page, "Inspect");
  await expect(page.getByRole("menuitem", { name: "Refresh status", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  requests.complete({ results: [{ identityId: builder.id, outcome: "stopped" }, { identityId: unboundId, outcome: "skipped", reason: "uncertain" }] });
  await expect(page.getByRole("status").filter({ hasText: "Bulk action complete" })).toContainText("stopped");
  await expect(page.getByRole("status").filter({ hasText: "Bulk action complete" })).toContainText("status uncertain");
  await expect(unboundActions).toBeFocused();
  expect(requests.calls).toHaveLength(1);
});

test("hides bulk lifecycle controls when the local capability is unavailable", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(
    `${conversationsBase}/workspaces/${workspaceId}/conversations`,
  )).json() as { conversations: Array<{ id: string }> };
  const conversationId = conversations[0]!.id;
  await page.route("**/local/capabilities", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      protocolVersion: 20,
      features: {
        currentSession: true,
        conversationAgentStatus: true,
        workspaceConfigRead: true,
        workspaceConfigWrite: true,
        conversationWorkingFolders: true,
        agentCreate: false,
        agentRuntimeOptions: true,
        agentSkills: true,
        agentStart: true,
        agentReplace: true,
        agentStop: true,
        agentBulkStart: false,
        agentBulkStop: false,
        steer: false,
        interrupt: true,
        reconnect: false,
      },
    }),
  }));
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversationId}`);
  await showParticipants(page);
  await expect(page.getByRole("heading", { name: "Participants" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bulk actions" })).toHaveCount(0);
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Pause agent", exact: true })).toBeVisible();
});

test("shows saved instructions and Runtime selections only on authenticated agent detail", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces[0]!;
  await launchAuthenticated(page, request, "/");

  await openWorkspaceSettings(page, workspace.name);
  const dialog = page.getByRole("main", { name: "Workspace Settings", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue(workspace.name);

  const rootValue = "/tmp";
  await dialog.getByLabel("Source location", { exact: true }).fill(rootValue);
  const rootResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PATCH"
    && response.url().endsWith(`/local/workspaces/${workspace.id}/config`));
  await dialog.getByRole("button", { name: "Save source" }).click();
  const rootResponse = await rootResponsePromise;
  expect(rootResponse.ok()).toBe(true);
  expect(await rootResponse.text()).not.toContain(rootValue);
  await expect(dialog.getByText("Source: configured", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Replace source location", { exact: true })).toHaveValue("");
  await page.getByRole("navigation", { name: "Workspace settings" }).getByRole("link", { name: "Defaults & timeouts" }).click();
  await expect(dialog.getByLabel("Sleep after")).toHaveValue("off");
  await dialog.getByLabel("Sleep after").selectOption("15");
  const sleepResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PATCH"
    && response.url().endsWith(`/local/workspaces/${workspace.id}/config`));
  await dialog.getByRole("button", { name: "Save sleep policy" }).click();
  const sleepResponse = await sleepResponsePromise;
  expect(sleepResponse.ok()).toBe(true);
  expect(await sleepResponse.json()).toMatchObject({ idleSleepTimeoutMs: 15 * 60_000 });
  await expect(dialog.getByLabel("Sleep after")).toHaveValue("15");

  await page.getByRole("navigation", { name: "Workspace settings" }).getByRole("link", { name: "Agents", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
  await openAgentEditor(page, "Builder Agent");
  await expect(page.getByRole("heading", { name: "Builder Agent", exact: true, level: 2 })).toBeVisible();
  const agentCard = page.locator("article").filter({ hasText: "Builder Agent" });
  const identityForm = agentCard.locator("form").filter({ hasText: "The name identifies the agent" });
  await expect(identityForm.getByLabel("Name", { exact: true })).toHaveValue("Builder Agent");
  await expect(identityForm.getByLabel("Mention handle")).toHaveValue("builder");

  const agentForm = agentCard.locator("form").filter({ hasText: "Private launch profile" });
  const runtimeValue = "codex";
  const personaValue = "SECRET BROWSER PERSONA";
  await agentForm.getByLabel("Agent instructions", { exact: true }).fill(personaValue);
  await agentForm.getByRole("tab", { name: "Runtime" }).click();
  expect(await agentForm.getByLabel("Harness", { exact: true }).locator("option").evaluateAll(options => options.map(option => option.getAttribute("value")))).toEqual(["pi", "codex", "claude-code"]);
  await agentForm.getByLabel("Harness", { exact: true }).selectOption(runtimeValue);
  const agentResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PATCH"
    && response.url().includes(`/local/workspaces/${workspace.id}/agents/`));
  await agentForm.getByRole("button", { name: "Save launch profile" }).click();
  const agentResponse = await agentResponsePromise;
  expect(agentResponse.ok()).toBe(true);
  const agentResponseBody = await agentResponse.text();
  expect(agentResponseBody).toContain(runtimeValue);
  expect(agentResponseBody).not.toContain(personaValue);
  await expect(agentForm.locator("dl > div").filter({ hasText: /^Agent instructions/ }).locator("dd")).toHaveText("Configured");
  await expect(agentForm.getByLabel("Harness", { exact: true })).toHaveValue(runtimeValue);
  await agentForm.getByRole("tab", { name: "General" }).click();
  await expect(page.getByRole("textbox", { name: "Agent instructions", exact: true })).toHaveValue(personaValue);
  await page.reload();
  const activeAgentForm = page.locator("article").filter({ hasText: "Builder Agent" })
    .locator("form").filter({ hasText: "Private launch profile" });
  await expect(page.getByRole("textbox", { name: "Agent instructions", exact: true })).toHaveValue(personaValue);
  await activeAgentForm.getByRole("tab", { name: "Runtime" }).click();
  await expect(activeAgentForm.getByLabel("Harness", { exact: true })).toHaveValue(runtimeValue);

  const providerSelect = activeAgentForm.getByRole("combobox", { name: "Provider", exact: true });
  const modelSelect = activeAgentForm.getByRole("combobox", { name: "Model", exact: true });
  const reasoningSelect = activeAgentForm.getByRole("combobox", { name: "Reasoning", exact: true });
  await expect(providerSelect).toBeEnabled({ timeout: 10_000 });
  await expect(providerSelect).toHaveValue("openai-codex");
  await expect(modelSelect).toHaveValue(JSON.stringify(["openai-codex", "gpt-5.6-sol"]));
  await expect(reasoningSelect).toHaveValue("medium");
  await expect(activeAgentForm.locator("dl > div").filter({ hasText: /^Model/ })).not.toContainText(/default/i);
  await expect(activeAgentForm.locator("dl > div").filter({ hasText: /^Effort/ })).not.toContainText(/default/i);
  await activeAgentForm.getByText("Manage available provider models", { exact: true }).click();
  await activeAgentForm.getByLabel("Enable Browser Fast").uncheck();
  const modelPolicyResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PUT"
    && response.url().includes(`/local/workspaces/${workspace.id}/agents/`));
  await activeAgentForm.getByRole("button", { name: "Save available models" }).click();
  expect((await modelPolicyResponsePromise).ok()).toBe(true);
  await providerSelect.selectOption("openai");
  await expect(modelSelect.getByRole("option", { name: "Browser Fast" })).toHaveCount(0);
  await expect(modelSelect).toHaveValue(JSON.stringify(["openai", "gpt-browser-deep"]));
  await expect(reasoningSelect).toHaveValue("medium");
  const launchProfileResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PATCH"
    && response.url().includes(`/local/workspaces/${workspace.id}/agents/`));
  await activeAgentForm.getByRole("button", { name: "Save launch profile" }).click();
  const launchProfileResponse = await launchProfileResponsePromise;
  expect(launchProfileResponse.ok()).toBe(true);
  const launchProfileBody = await launchProfileResponse.json();
  expect(launchProfileBody.agents).toContainEqual(expect.objectContaining({ model: { provider: "openai", id: "gpt-browser-deep" }, reasoningLevel: "medium" }));
  await expect(activeAgentForm.locator("dl > div").filter({ hasText: /^Model/ }).locator("dd")).toHaveText("Browser Deep");
  await expect(activeAgentForm.locator("dl > div").filter({ hasText: /^Effort/ }).locator("dd")).toHaveText("Medium");
  await page.reload();
  await activeAgentForm.getByRole("tab", { name: "Runtime" }).click();
  await expect(activeAgentForm.getByRole("combobox", { name: "Provider", exact: true })).toHaveValue("openai");
  await expect(activeAgentForm.getByRole("combobox", { name: "Model", exact: true }))
    .toHaveValue(JSON.stringify(["openai", "gpt-browser-deep"]));
  await expect(activeAgentForm.getByRole("combobox", { name: "Reasoning", exact: true })).toHaveValue("medium");
  await activeAgentForm.getByRole("tab", { name: "Skills" }).click();
  await expect(activeAgentForm.getByRole("checkbox", { name: /review Review changes for correctness/ })).toBeChecked();
});

test("lists agents, opens a detail page, and adds an agent", async ({ page, request }, info) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces.find(workspace => workspace.name === "Browser Test")!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/agents`);
  // This scenario also runs alone: model discovery requires a configured source folder.
  expect(await page.evaluate(async workspaceId => (await fetch(`/local/workspaces/${workspaceId}/config`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ rootUri: "/tmp" }),
  })).status, workspace.id)).toBe(200);

  const table = page.getByRole("table", { name: "Agents", exact: true });
  await expect(table.getByRole("columnheader")).toHaveText(["Name", "Model", "Effort", "Description", "Actions"]);
  await expect(table.getByRole("cell", { name: /^Builder Agent @builder$/ })).toBeVisible();
  await expect(table.getByRole("cell", { name: "Implements features and verifies changes.", exact: true })).toBeVisible();
  await expect(table).toHaveCSS("font-size", "14px");
  const agentsSection = page.getByRole("region", { name: "Workspace agents", exact: true });
  await expect(agentsSection).toHaveCSS("padding", "0px");
  await expect(agentsSection).toHaveCSS("border-top-width", "0px");
  await expect(table.locator("..")).toHaveCSS("border-top-width", "1px");
  const navigationWrites: string[] = [];
  page.on("request", request => { if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) navigationWrites.push(request.url()); });
  await page.screenshot({ path: info.outputPath("settings-agents-list.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath("settings-agents-list-mobile.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Agent actions for Builder Agent", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Edit"]);
  await page.screenshot({ path: info.outputPath("settings-agents-menu-mobile.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Agent actions for Builder Agent", exact: true })).toBeFocused();
  await openAgentEditor(page, "Builder Agent");
  await expect(page.getByRole("heading", { name: "Builder Agent", exact: true, level: 2 })).toBeVisible();
  const detailUrl = page.url();
  await page.reload();
  await expect(page).toHaveURL(detailUrl);
  await expect(page.getByRole("heading", { name: "Builder Agent", exact: true, level: 2 })).toBeVisible();
  await page.getByRole("link", { name: "All agents", exact: true }).click();
  await expect(table).toBeVisible();
  expect(navigationWrites).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("link", { name: "Add agent" }).click();
  await expect(page.getByRole("heading", { name: "New Workspace agent" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings-agent-new.png") });
  await expect(page.getByLabel("Mention handle")).toHaveCount(0);
  await page.getByLabel("Display name").fill("Browser Review Agent");
  await page.getByLabel("Agent instructions").fill("Review proposed plans carefully.");
  await page.getByRole("tab", { name: "Runtime" }).click();
  await page.getByRole("combobox", { name: "Provider", exact: true }).selectOption("openai");
  await page.getByRole("combobox", { name: "Model", exact: true }).selectOption({ label: "Browser Deep" });
  await page.getByRole("combobox", { name: "Reasoning", exact: true }).selectOption("high");
  await page.getByRole("tab", { name: "Skills" }).click();
  await expect(page.getByRole("checkbox", { name: /review Review changes for correctness/ })).toBeChecked();
  await page.getByRole("checkbox", { name: /handoff Prepare a concise handoff/ }).uncheck();
  await page.getByRole("button", { name: "Create agent" }).click();

  await expect(page.getByRole("heading", { name: "Workspace Settings", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Agent “Browser Review Agent” created");
  await page.getByRole("button", { name: "Edit agent" }).click();
  await expect(page.getByRole("heading", { name: "Browser Review Agent", exact: true, level: 2 })).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings-agent-edit.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("settings-agent-edit-mobile.png") });
  await page.setViewportSize({ width: 1280, height: 720 });
  const profileSummary = page.locator("form").filter({ hasText: "Private launch profile" }).locator("dl");
  await expect(profileSummary.locator("div").filter({ hasText: /^Model/ }).locator("dd")).toHaveText("Browser Deep");
  await expect(profileSummary.locator("div").filter({ hasText: /^Effort/ }).locator("dd")).toHaveText("High");
  await expect(profileSummary.locator("div").filter({ hasText: /^Skills for new sessions/ }).locator("dd")).toHaveText("1 selected");
  await expect(profileSummary.locator("div").filter({ hasText: /^Agent instructions/ }).locator("dd")).toHaveText("Configured");
  const createdIdentityForm = page.locator("form").filter({ hasText: "The name identifies the agent" });
  await createdIdentityForm.getByLabel("Name", { exact: true }).fill("Browser Lead Review Agent");
  await createdIdentityForm.getByRole("button", { name: "Save identity" }).click();
  await expect(page.getByRole("heading", { name: "Browser Lead Review Agent", exact: true, level: 2 })).toBeVisible();
  await page.getByRole("link", { name: "All agents" }).click();
  await expect(page.getByRole("cell", { name: /^Browser Lead Review Agent @/ })).toBeVisible();
});

test("repairs a failed initial agent launch profile without creating a duplicate", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspace = workspaces[0]!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/agents`);

  let rejectedInitialConfiguration = false;
  await page.route("**/local/workspaces/*/agents/*/config", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    if (!rejectedInitialConfiguration) {
      rejectedInitialConfiguration = true;
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Harness unavailable" }) });
      return;
    }
    const identityId = route.request().url().match(/\/agents\/([^/]+)\/config$/)?.[1]!;
    const input = JSON.parse(route.request().postData() ?? "{}") as { runtimeAdapter?: string };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        protocolVersion: 20,
        workspaceId: workspace.id,
        rootConfigured: true,
        notesFolderConfigured: false,
        agents: [{
          identityId,
          configured: Boolean(input.runtimeAdapter),
          personaConfigured: true,
          runtimeConfigured: Boolean(input.runtimeAdapter),
          ...(input.runtimeAdapter ? { runtimeAdapter: input.runtimeAdapter } : {}),
          modelConfigured: false,
          reasoningConfigured: false,
          skillsConfigured: false,
          selectedSkillCount: 0,
          status: input.runtimeAdapter ? "active" : "unconfigured",
          boundConversationCount: 0,
          changesApplyToNewSessions: true,
        }],
      }),
    });
  });

  await page.getByRole("link", { name: "Add agent" }).click();
  await page.getByLabel("Display name").fill("Repairable Agent");
  await page.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("alert")).toContainText("Agent created, but its launch profile needs attention: Harness unavailable");
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Repairable Agent", exact: true, level: 2 })).toBeVisible();

  const launchProfile = page.locator("form").filter({ hasText: "Private launch profile" });
  await launchProfile.getByRole("tab", { name: "General" }).click();
  await launchProfile.getByLabel("Agent instructions", { exact: true }).fill("Incomplete repair");
  const incompleteResponse = page.waitForResponse((response) => response.request().method() === "PATCH"
    && response.url().includes(`/local/workspaces/${workspace.id}/agents/`));
  await launchProfile.getByRole("button", { name: "Save launch profile" }).click();
  expect((await incompleteResponse).ok()).toBe(true);
  await expect(page.getByRole("alert")).toContainText("Harness unavailable");

  await launchProfile.getByRole("tab", { name: "Runtime" }).click();
  await launchProfile.getByLabel("Harness", { exact: true }).selectOption("pi");
  const repairResponse = page.waitForResponse((response) => response.request().method() === "PATCH"
    && response.url().includes(`/local/workspaces/${workspace.id}/agents/`));
  await launchProfile.getByRole("button", { name: "Save launch profile" }).click();
  expect((await repairResponse).ok()).toBe(true);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("link", { name: "All agents" }).click();
  await expect(page.getByRole("cell", { name: /^Repairable Agent @/ })).toHaveCount(1);
});

test("saves a Codex skill list only when the selection changes", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspace = workspaces[0]!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/agents`);

  await page.route(`**/local/workspaces/${workspace.id}/runtime-options?adapter=codex`, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      protocolVersion: 25,
      workspaceId: workspace.id,
      models: [{ provider: "openai", id: "codex-test", name: "Codex Test", reasoning: true, enabled: true }],
      reasoningLevels: ["medium"],
      modelPolicyConfigured: false,
      skills: [
        { id: "codex-skill-one", name: "pdf:pdf", description: "Read documents." },
        { id: "codex-skill-two", name: "handoff", description: "Prepare a handoff." },
      ],
    }),
  }));
  const saved: Array<{ runtimeAdapter?: string; skillIds?: string[] | null }> = [];
  await page.route("**/local/workspaces/*/agents/*/config", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const identityId = route.request().url().match(/\/agents\/([^/]+)\/config$/)?.[1]!;
    const input = JSON.parse(route.request().postData() ?? "{}") as { runtimeAdapter?: string; skillIds?: string[] | null };
    saved.push(input);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        protocolVersion: 25,
        workspaceId: workspace.id,
        rootConfigured: true,
        notesFolderConfigured: false,
        agents: [{
          identityId,
          configured: true,
          personaConfigured: false,
          runtimeConfigured: true,
          runtimeAdapter: input.runtimeAdapter,
          modelConfigured: true,
          reasoningConfigured: true,
          skillsConfigured: input.skillIds != null,
          selectedSkillCount: input.skillIds?.length ?? 0,
          status: "active",
          boundConversationCount: 0,
          changesApplyToNewSessions: true,
        }],
      }),
    });
  });
  const createAgent = async (name: string, changeSkills?: () => Promise<void>) => {
    await page.goto(`/app/workspaces/${workspace.id}/agents/new`);
    await page.getByLabel("Display name").fill(name);
    await page.getByRole("tab", { name: "Runtime" }).click();
    await page.getByLabel("Harness", { exact: true }).selectOption("codex");
    await page.getByRole("tab", { name: "Skills" }).click();
    await expect(page.getByRole("checkbox", { name: /pdf:pdf/ })).toBeChecked();
    await changeSkills?.();
    const response = page.waitForResponse((candidate) => candidate.request().method() === "PATCH"
      && /\/agents\/[^/]+\/config$/.test(candidate.url()));
    await page.getByRole("button", { name: "Create agent" }).click();
    await response;
  };

  await createAgent("Codex Default Agent");
  expect(saved.at(-1)?.runtimeAdapter).toBe("codex");
  expect(saved.at(-1)).not.toHaveProperty("skillIds");

  await createAgent("Codex Chosen Agent", () => page.getByRole("checkbox", { name: /pdf:pdf/ }).uncheck());
  expect(saved.at(-1)?.skillIds).toEqual(["codex-skill-two"]);

  await page.goto(`/app/workspaces/${workspace.id}/agents`);
  await openAgentEditor(page, "Codex Chosen Agent");
  const launchProfile = page.locator("form").filter({ hasText: "Private launch profile" });
  await launchProfile.getByRole("tab", { name: "Runtime" }).click();
  await launchProfile.getByLabel("Harness", { exact: true }).selectOption("codex");
  await launchProfile.getByRole("tab", { name: "Skills" }).click();
  await expect(launchProfile.getByRole("checkbox", { name: /pdf:pdf/ })).toBeChecked();
  await launchProfile.getByRole("button", { name: "Save launch profile" }).click();
  await expect(launchProfile.locator("dl > div").filter({ hasText: /^Skills for new sessions/ }).locator("dd")).toHaveText("Adapter defaults");
  expect(saved.at(-1)?.runtimeAdapter).toBe("codex");
  expect(saved.at(-1)).not.toHaveProperty("skillIds");

  // Selecting every currently visible skill still means an explicit list, not future defaults.
  const codexOptions = {
    protocolVersion: 25, workspaceId: workspace.id,
    models: [{ provider: "openai", id: "codex-test", name: "Codex Test", reasoning: true, enabled: true }],
    reasoningLevels: ["medium"], modelPolicyConfigured: false,
    skills: [
      { id: "codex-skill-one", name: "pdf:pdf", description: "Read documents." },
      { id: "codex-skill-two", name: "handoff", description: "Prepare a handoff." },
    ],
  };
  let existingId = "";
  await page.route(`**/local/workspaces/${workspace.id}/config`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    // Node cannot resolve the browser-only .localhost name.
    const url = new URL(route.request().url());
    url.hostname = "127.0.0.1";
    const response = await route.fetch({ url: url.href });
    const summary = await response.json() as { agents: Array<Record<string, unknown>> };
    for (const agent of summary.agents) {
      if (agent.identityId !== existingId) continue;
      Object.assign(agent, { configured: true, runtimeConfigured: true, runtimeAdapter: "codex", modelConfigured: true,
        reasoningConfigured: true, skillsConfigured: true, selectedSkillCount: 1, status: "active" });
    }
    await route.fulfill({ response, json: summary });
  });
  await page.route("**/local/workspaces/*/agents/*/config", async (route) => {
    if (route.request().method() !== "GET" || !route.request().url().includes(`/agents/${existingId}/config`)) return route.fallback();
    await route.fulfill({ json: {
      protocolVersion: 25, workspaceId: workspace.id, identityId: existingId, instructions: { source: "none" },
      runtimeAdapter: "codex", modelProvider: "openai", modelId: "codex-test", reasoningLevel: "medium",
      skillIds: ["codex-skill-two"], handoffSummaryTokens: 4000, recentContextTokens: 8000, recentContextMessages: 50,
      status: "active", changesApplyToNewSessions: true,
    } });
  });
  await page.route(`**/local/workspaces/${workspace.id}/agents/*/runtime-options`, (route) => route.fulfill({ json: {
    ...codexOptions, identityId: existingId, skillSelectionConfigured: true, selectedSkillIds: ["codex-skill-two"],
  } }));
  await createAgent("Codex Existing Agent", () => page.getByRole("checkbox", { name: /pdf:pdf/ }).uncheck());
  existingId = (await (await request.get(`${conversationsBase}/identities`)).json() as { identities: Array<{ id: string; displayName?: string }> })
    .identities.find((identity) => identity.displayName === "Codex Existing Agent")!.id;
  await page.goto(`/app/workspaces/${workspace.id}/agents`);
  await openAgentEditor(page, "Codex Existing Agent");
  await launchProfile.getByRole("tab", { name: "Skills" }).click();
  await expect(launchProfile.getByRole("checkbox", { name: /pdf:pdf/ })).not.toBeChecked();
  await launchProfile.getByRole("checkbox", { name: /pdf:pdf/ }).check();
  const reselected = page.waitForResponse((candidate) => candidate.request().method() === "PATCH"
    && candidate.url().includes(`/agents/${existingId}/config`));
  await launchProfile.getByRole("button", { name: "Save launch profile" }).click();
  await reselected;
  expect(saved.at(-1)).not.toHaveProperty("runtimeAdapter");
  expect(saved.at(-1)?.skillIds).toEqual(["codex-skill-two", "codex-skill-one"]);
  await expect(launchProfile.getByLabel("Use Codex defaults")).not.toBeChecked();
});

test("Claude defaults, explicit choices and unavailable skills survive profile edits without a reset", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string }> };
  const id = workspaces[0]!.id;
  await launchAuthenticated(page, request, `/app/workspaces/${id}/agents`);
  expect(await page.evaluate(async workspaceId => (await fetch(`/local/workspaces/${workspaceId}/config`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ rootUri: "/tmp" }),
  })).ok, id)).toBe(true);
  const save = async (button: string) => {
    const pending = page.waitForResponse(response => response.request().method() === "PATCH" && /\/agents\/[^/]+\/config$/.test(response.url()));
    await page.getByRole("button", { name: button, exact: true }).click();
    const response = await pending;
    expect(response.ok()).toBe(true);
    return response.request().postDataJSON();
  };
  const edit = async () => {
    await page.goto(`/app/workspaces/${id}/agents`);
    await openAgentEditor(page, "Claude Profile Agent");
  };
  await page.goto(`/app/workspaces/${id}/agents/new`);
  await page.getByLabel("Display name").fill("Claude Profile Agent");
  await page.getByRole("tab", { name: "Runtime" }).click();
  await page.getByLabel("Harness", { exact: true }).selectOption("claude-code");
  await page.getByRole("tab", { name: "Skills" }).click();
  const defaults = page.getByLabel("Use Claude Code defaults");
  await expect(defaults).toBeChecked();
  expect(await save("Create agent")).not.toHaveProperty("skillIds");

  await edit();
  const form = page.locator("form").filter({ hasText: "Private launch profile" });
  const skills = form.getByRole("tab", { name: "Skills" });
  await skills.click();
  await expect(defaults).toBeChecked();
  await form.getByRole("checkbox", { name: /review Review changes/ }).uncheck();
  await form.getByRole("checkbox", { name: /handoff Prepare/ }).uncheck();
  await expect(defaults).not.toBeChecked();
  expect((await save("Save launch profile")).skillIds).toEqual([]);

  await edit();
  await skills.click();
  await expect(defaults).not.toBeChecked();
  await form.getByRole("checkbox", { name: /review Review changes/ }).check();
  expect((await save("Save launch profile")).skillIds).toEqual(["skill:review"]);

  // Simulate discovery returning no skills after the explicit selection was saved.
  const discovery = "**/local/workspaces/*/agents/*/runtime-options";
  await page.route(discovery, async route => {
    const response = await route.fetch({ url: `${controlBase}${new URL(route.request().url()).pathname}` });
    await route.fulfill({ response, json: { ...await response.json(), skills: [] } });
  });
  await edit();
  const remove = form.getByRole("button", { name: "Remove from selection" });
  await expect(remove).toHaveCount(0);
  await form.getByLabel("Agent instructions").fill("Changed without altering skills");
  expect(await save("Save launch profile")).not.toHaveProperty("skillIds");

  await edit();
  await form.getByRole("tab", { name: "Runtime" }).click();
  await form.getByLabel("Harness", { exact: true }).selectOption("pi");
  await form.getByLabel("Harness", { exact: true }).selectOption("claude-code");
  await skills.click();
  await expect(defaults).not.toBeChecked();
  await expect(form.getByText("Unavailable here (1): review")).toBeVisible();
  await expect(form.getByText(/Restore Claude Code defaults|Sessions may not start/)).toHaveCount(0);
  await defaults.check();
  await expect(remove).toHaveCount(0);
  expect((await save("Save launch profile")).skillIds).toBeNull();
  await edit();
  await skills.click();
  await expect(defaults).toBeChecked();

  await page.unroute(discovery);
  await edit();
  await skills.click();
  await defaults.uncheck();
  expect((await save("Save launch profile")).skillIds).toEqual(["skill:review", "skill:handoff"]);
  await page.route(discovery, async route => {
    const response = await route.fetch({ url: `${controlBase}${new URL(route.request().url()).pathname}` });
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, skills: body.skills.slice(0, 1) } });
  });
  const { identities } = await (await request.get(`${conversationsBase}/identities`)).json() as { identities: Array<{ id: string; displayName: string }> };
  const agentId = identities.find(identity => identity.displayName === "Claude Profile Agent")!.id;
  const ownerId = identities.find(identity => identity.displayName === "David Kennedy")!.id;
  const created = await request.post(`${conversationsBase}/conversations`, {
    data: { workspaceId: id, name: "skill-recovery", participantIds: [ownerId, agentId], actorIdentityId: ownerId },
  });
  expect(created.ok()).toBe(true);
  const { conversation } = await created.json();
  const actions: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/agent-actions")) actions.push(req.postDataJSON().action); });
  await page.route(`**/local/conversations/${conversation.id}/agents`, route => route.fulfill({ json: {
    protocolVersion: 25, conversationId: conversation.id, agents: [{ workspaceId: id, conversationId: conversation.id,
      identityId: agentId, state: "stopped", capabilities: { start: true, replace: true } }],
  } }));
  await edit();
  const instructions = form.getByLabel("Agent instructions");
  await skills.click();
  await expect(form.getByText("Unavailable here (1): handoff")).toBeVisible();
  await expect(defaults).not.toBeChecked();
  await expect(form.getByRole("checkbox", { name: /review Review changes/ })).toBeChecked();
  await expect(form.getByText(/Restore Claude Code defaults|Sessions may not start/)).toHaveCount(0);
  await defaults.check();
  const config = "**/local/workspaces/*/agents/*/config";
  let patches = 0;
  page.on("request", req => { if (req.method() === "PATCH" && /\/agents\/[^/]+\/config$/.test(req.url())) patches++; });
  await page.route(config, async route => {
    const response = await route.fetch({ url: `${controlBase}${new URL(route.request().url()).pathname}` });
    await route.fulfill({ response, json: { ...await response.json(), skillIds: [] } });
  }, { times: 1 });
  await form.getByRole("button", { name: "Save launch profile" }).click();
  await expect(form.getByText(/saved harness or skill selection changed/)).toBeVisible();
  expect(patches).toBe(0);
  await expect(defaults).toBeChecked();
  expect(await save("Save launch profile")).toEqual({ skillIds: null });
  await expect(form.getByText("Launch profile saved")).toBeVisible();
  expect(patches).toBe(1);
  await form.getByRole("link", { name: "Review session in #skill-recovery" }).click();
  const row = page.locator(`[data-participant-id="${agentId}"]`);
  await expect(row.getByRole("button", { name: "New session with context" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Start agent" })).toHaveCount(0);
  expect(actions).toEqual([]);
  await edit();
  await expect(instructions).toHaveValue("Changed without altering skills");
  await skills.click();
  await expect(defaults).toBeChecked();
  await expect(remove).toHaveCount(0);
});

test("names a saved skill that is gone and removes it from the selection", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspace = workspaces[0]!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/agents`);
  expect(await page.evaluate(async (id) => (await fetch(`/local/workspaces/${id}/config`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ rootUri: "/tmp" }),
  })).ok, workspace.id)).toBe(true);
  await page.goto(`/app/workspaces/${workspace.id}/agents/new`);
  await page.getByLabel("Display name").fill("Missing Skill Agent");
  await page.getByRole("tab", { name: "Skills" }).click();
  await expect(page.getByLabel("Use Pi defaults")).toBeChecked();
  const created = page.waitForRequest(req => req.method() === "PATCH" && /\/agents\/[^/]+\/config$/.test(req.url()));
  await expect(page.getByRole("checkbox", { name: /review Review changes/ })).toBeChecked();
  await page.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("status")).toContainText("Agent “Missing Skill Agent” created");
  expect((await created).postDataJSON()).not.toHaveProperty("skillIds");
  await page.route("**/local/workspaces/*/agents/*/runtime-options", async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `${controlBase}${url.pathname}` });
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, skillSelectionConfigured: true, selectedSkillIds: ["skill:review", "skill:gone"] } });
  });
  let saved: { skillIds?: string[] } | undefined;
  await page.route("**/local/workspaces/*/agents/*/config", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    saved = JSON.parse(route.request().postData() ?? "{}") as { skillIds?: string[] };
    await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Not saved by this test" }) });
  });

  await page.getByRole("button", { name: "Edit agent" }).click();
  const launchProfile = page.locator("form").filter({ hasText: "Private launch profile" });
  const notice = launchProfile.getByText("Unavailable here (1): gone", { exact: true });
  await expect(notice).toHaveCount(0);
  await launchProfile.getByRole("tab", { name: "Skills" }).click();
  await expect(notice).toBeVisible();
  await launchProfile.getByRole("tab", { name: "Runtime" }).click();
  await launchProfile.getByLabel("Harness", { exact: true }).selectOption("codex");
  await launchProfile.getByRole("tab", { name: "Skills" }).click();
  await expect(notice).toHaveCount(0);
  await launchProfile.getByRole("tab", { name: "Runtime" }).click();
  await launchProfile.getByLabel("Harness", { exact: true }).selectOption("pi");
  await launchProfile.getByRole("tab", { name: "Skills" }).click();
  await expect(notice).toBeVisible();
  await launchProfile.getByRole("button", { name: "Remove from selection", exact: true }).click();
  await expect(notice).toHaveCount(0);
  await launchProfile.getByRole("tab", { name: "Skills" }).click();
  await expect(launchProfile.getByRole("checkbox", { name: /review Review changes/ })).toBeChecked();
  await expect(launchProfile.getByRole("checkbox", { name: /handoff Prepare/ })).not.toBeChecked();
  await launchProfile.getByRole("button", { name: "Save launch profile" }).click();
  await expect.poll(() => saved?.skillIds).toEqual(["skill:review"]);
});

test("creates and renames a Workspace with a private source path", async ({ page, request }) => {
  await launchAuthenticated(page, request, "/");
  await expect(page.getByRole("button", { name: "Add Workspace" })).toHaveCount(0);
  await page.getByRole("link", { name: "Account settings", exact: true }).click();
  await page.getByRole("main", { name: "Account settings", exact: true }).getByRole("button", { name: "Add Workspace", exact: true }).click();
  const createDialog = page.getByRole("dialog", { name: "Add Workspace" });
  await createDialog.getByLabel("Name", { exact: true }).fill("Browser Workspace");
  await createDialog.getByRole("button", { name: "Browse" }).click();
  await expect(createDialog.getByLabel("Source folder", { exact: true })).toHaveValue("/tmp");
  await createDialog.getByRole("button", { name: "Create Workspace" }).click();

  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
  await expect(page.getByLabel("Selected Workspace").locator("option:checked")).toContainText("Browser Workspace");
  const createdWorkspaceId = decodeBrowserId(new URL(page.url()).pathname.match(/\/workspaces\/([^/]+)/)?.[1] ?? "", "workspace");
  expect(createdWorkspaceId).toBeTruthy();
  await expect.poll(() => page.evaluate(async (workspaceId) => {
    const response = await fetch(`/local/workspaces/${workspaceId}/config`);
    if (!response.ok) return false;
    return Boolean((await response.json() as { rootConfigured?: boolean }).rootConfigured);
  }, createdWorkspaceId)).toBe(true);
  await openWorkspaceSettings(page, "Browser Workspace");
  const settings = page.getByRole("main", { name: "Workspace settings" });
  await expect(settings.getByText("Source: configured", { exact: true })).toBeVisible();
  await settings.getByLabel("Name", { exact: true }).fill("Renamed Workspace");
  await settings.getByRole("button", { name: "Save name" }).click();
  await expect(settings.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await expect(page.getByLabel("Selected Workspace").locator("option:checked")).toHaveText("Renamed Workspace");
});

test("creates named Conversations and revisioned participant rosters", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces[0]!;
  const { members } = await (await request.get(
    `${conversationsBase}/workspaces/${workspace.id}/members`,
  )).json() as { members: Array<{ identityId: string; mentionHandle: string }> };
  const builder = members.find(({ mentionHandle }) => mentionHandle === "builder")!;
  await launchAuthenticated(page, request, "/");
  // This flow later creates an agent; keep its source-folder prerequisite local
  // so the test also runs independently with a title filter.
  const sourceStatus = await page.evaluate(async (workspaceId) => (await fetch(`/local/workspaces/${workspaceId}/config`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ rootUri: "/tmp" }),
  })).status, workspace.id);
  expect(sourceStatus).toBe(200);

  const createConversation = page.getByRole("button", { name: `Quick create Conversation in ${workspace.name}` });
  await expect(createConversation.locator("svg")).toHaveClass(/lucide-square-pen/);
  await createConversation.click();
  const createDialog = page.getByRole("main", { name: "Create a Conversation" });
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel("Conversation name").fill("roster-administration");
  await expect(createDialog.getByText("You are included automatically.", { exact: true })).toBeVisible();
  await expect(createDialog.getByRole("checkbox", { name: /David Kennedy/ })).toHaveCount(0);
  await expect(createDialog.getByRole("checkbox", { name: /Workspace Member/ })).toHaveCount(0);
  await expect(createDialog.getByLabel("Participant type")).toHaveCount(0);
  await createDialog.getByRole("checkbox", { name: /Builder Agent/ }).check();
  const createResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/conversations"));
  await createDialog.getByRole("button", { name: "Create Conversation" }).click();
  const createResponse = await createResponsePromise;
  expect(createResponse.ok()).toBe(true);
  const { conversation } = await createResponse.json() as { conversation: { id: string } };
  await expect(page).toHaveURL(new RegExp(`/conversations/${encodeBrowserId(conversation.id, "conversation")}$`));
  await expect(page.getByRole("heading", { name: "roster-administration" })).toBeVisible();
  const roster = page.getByRole("dialog", { name: "Participants", exact: true });
  const startResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST"
    && response.url().endsWith(`/local/conversations/${conversation.id}/agent-actions`)
    && response.request().postDataJSON()?.action === "start");
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent", exact: true }).click();
  const startResponse = await startResponsePromise;
  expect(startResponse.ok()).toBe(true);
  expect(startResponse.request().postDataJSON()).toEqual({ requestId: expect.any(String), action: "start", identityId: builder.identityId });
  await expect(roster.getByTitle("Runtime: Idle")).toBeVisible();

  const replacePath = `/local/conversations/${conversation.id}/agent-actions`;
  let rejectedReplace = false;
  await page.route(`**${replacePath}`, route => {
    if (route.request().method() !== "POST" || route.request().postDataJSON()?.action !== "replace" || rejectedReplace) return route.fallback();
    rejectedReplace = true;
    return route.fulfill({ status: 409, json: { error: "Replacement temporarily unavailable" } });
  });
  await openParticipantActions(page, "Builder Agent");
  await page.getByRole("menuitem", { name: "New session", exact: true }).click();
  await page.getByRole("menuitem", { name: "New session with context", exact: true }).click();
  let lifecycleDialog = page.getByRole("dialog", { name: "Start a new session with context for Builder Agent?" });
  await expect(lifecycleDialog).toContainText("This creates a new Runtime session; it does not resume the current transcript.");
  await expect(lifecycleDialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await lifecycleDialog.getByRole("button", { name: "New session with context", exact: true }).click();
  await expect(lifecycleDialog.getByRole("alert")).toHaveText("Replacement temporarily unavailable");

  let releaseReplace!: () => void;
  const replaceGate = new Promise<void>((resolve) => { releaseReplace = resolve; });
  let heldReplace = false;
  await page.route(`**${replacePath}`, async route => {
    if (route.request().method() === "POST" && route.request().postDataJSON()?.action === "replace" && !heldReplace) { heldReplace = true; await replaceGate; }
    await route.fallback();
  });
  const replaceResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith(replacePath));
  await lifecycleDialog.getByRole("button", { name: "New session with context", exact: true }).click();
  await expect(lifecycleDialog.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
  await expect(lifecycleDialog.getByRole("button", { name: "New session with context", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(lifecycleDialog).toHaveCount(0);
  releaseReplace();
  const replaceResponse = await replaceResponsePromise;
  expect(replaceResponse.ok()).toBe(true);
  expect(replaceResponse.request().postDataJSON()).toEqual({ requestId: expect.any(String), action: "replace", identityId: builder.identityId });
  await expect(roster.getByTitle("Runtime: Idle")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open actions for Builder Agent" }).first()).toBeFocused();

  const freshReplaceResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith(replacePath));
  await openParticipantActions(page, "Builder Agent");
  await page.getByRole("menuitem", { name: "New session", exact: true }).click();
  await openParticipantSection(page, "New session");
  await page.getByRole("menuitem", { name: "Fresh session", exact: true }).click();
  lifecycleDialog = page.getByRole("dialog", { name: "Start a fresh session for Builder Agent?" });
  await expect(lifecycleDialog).toContainText("with no handoff and excludes Conversation messages from before it starts");
  await lifecycleDialog.getByRole("button", { name: "Fresh session", exact: true }).click();
  const freshReplaceResponse = await freshReplaceResponsePromise;
  expect(freshReplaceResponse.ok()).toBe(true);
  expect(freshReplaceResponse.request().postDataJSON()).toEqual({ requestId: expect.any(String), action: "replace-fresh", identityId: builder.identityId });
  await expect(roster.getByTitle("Runtime: Idle")).toBeVisible();

  const stopResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST"
    && response.url().endsWith(`/local/conversations/${conversation.id}/agent-actions`)
    && response.request().postDataJSON()?.action === "stop");
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Pause agent", exact: true }).click();
  lifecycleDialog = page.getByRole("dialog", { name: "Pause Builder Agent?" });
  await expect(lifecycleDialog).toContainText("filesystem effects cannot be rolled back");
  await lifecycleDialog.getByRole("button", { name: "Pause agent", exact: true }).click();
  expect((await stopResponsePromise).ok()).toBe(true);
  await expect(roster.getByTitle("Runtime: Stopped · resumable")).toBeVisible();

  const resumeResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST"
    && response.url().endsWith(`/local/conversations/${conversation.id}/agent-actions`)
    && response.request().postDataJSON()?.action === "start");
  await openParticipantActions(page, "Builder Agent");
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent", exact: true }).click();
  expect((await resumeResponsePromise).ok()).toBe(true);
  await expect(roster.getByTitle("Runtime: Idle")).toBeVisible();

  await openParticipantActions(page, "Builder Agent");
  await page.getByRole("menuitem", { name: "New session", exact: true }).click();
  await page.getByRole("menuitem", { name: "New session with context", exact: true }).click();
  lifecycleDialog = page.getByRole("dialog", { name: "Start a new session with context for Builder Agent?" });
  await lifecycleDialog.getByRole("button", { name: "New session with context", exact: true }).click();
  await expect(roster.getByTitle("Runtime: Idle")).toBeVisible();

  const historical = await request.post(`${conversationsBase}/conversations/${conversation.id}/messages`, {
    data: { participantId: builder.identityId, body: "Builder attribution survives roster removal." },
  });
  expect(historical.ok()).toBe(true);
  await expect(page.getByRole("log").getByText("Builder attribution survives roster removal.")).toBeVisible();
  // The roster covers the end of this short timeline. Closing it exposes the new message.
  await expect(page.getByRole("link", { name: /^roster-administration 1 unread/ })).toBeVisible();
  await roster.getByRole("button", { name: "Close participants" }).click();
  await expect(page.getByRole("link", { name: "roster-administration", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Conversation actions for roster-administration", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  let rosterDialog = page.getByRole("main", { name: "Conversation settings" });
  await expect(rosterDialog.getByRole("checkbox", { name: /Builder Agent/ })).toBeChecked();
  await rosterDialog.getByLabel("Conversation name").fill("delivery-room");
  const renameResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && response.url().endsWith(`/conversations/${conversation.id}`));
  await rosterDialog.getByRole("button", { name: "Save name" }).click();
  expect((await renameResponsePromise).ok()).toBe(true);
  await expect(page.getByRole("link", { name: "delivery-room", exact: true }).first()).toBeVisible();
  rosterDialog = page.getByRole("main", { name: "Conversation settings" });
  await expect(rosterDialog.getByText("Create a participant", { exact: true })).toHaveCount(0);
  await expect(rosterDialog.getByLabel("Participant type")).toHaveCount(0);
  await expect(rosterDialog.getByLabel("Display name")).toHaveCount(0);
  await expect(rosterDialog.getByRole("button", { name: /Create participant|Create agent/ })).toHaveCount(0);
  await rosterDialog.getByRole("link", { name: "Agents page" }).click();
  await expect(rosterDialog).toBeHidden();
  await page.getByRole("link", { name: "Add agent" }).click();
  await expect(page.getByLabel("Participant type")).toHaveCount(0);
  await page.getByLabel("Display name").fill("Reviewer Agent");
  await page.getByLabel("Agent instructions").fill("Review work for correctness and report concrete findings.");
  const identityResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/identities"));
  const memberResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith(`/workspaces/${workspace.id}/members`));
  const configurationResponsePromise = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && response.url().includes(`/local/workspaces/${workspace.id}/agents/`));
  await page.getByRole("button", { name: "Create agent" }).click();
  const identityResponse = await identityResponsePromise;
  expect(identityResponse.ok()).toBe(true);
  expect((await identityResponse.json() as { identity: { type: string } }).identity.type).toBe("agent");
  expect((await memberResponsePromise).ok()).toBe(true);
  expect((await configurationResponsePromise).ok()).toBe(true);
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await page.getByRole("link", { name: "delivery-room", exact: true }).first().click();
  await page.getByRole("button", { name: "Conversation actions for delivery-room", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  rosterDialog = page.getByRole("main", { name: "Conversation settings" });
  await expect(rosterDialog.getByRole("checkbox", { name: /Reviewer Agent/ })).not.toBeChecked();
  await rosterDialog.getByRole("checkbox", { name: /Reviewer Agent/ }).check();
  await rosterDialog.getByRole("checkbox", { name: /Builder Agent/ }).uncheck();
  await rosterDialog.getByRole("button", { name: "Save participants" }).click();
  await rosterDialog.getByRole("link", { name: "Back to Conversation", exact: true }).click();
  await expect(rosterDialog).toBeHidden();
  await expect(page.locator("#workspace-switcher")).toHaveValue(workspace.id);
  await expect(page.getByText(/Conversation ID|roster \d+/)).toHaveCount(0);
  await expect(page.getByRole("log").getByText("Builder Agent", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Conversation actions for delivery-room", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  rosterDialog = page.getByRole("main", { name: "Conversation settings" });
  await rosterDialog.getByRole("checkbox", { name: /Builder Agent/ }).check();
  await rosterDialog.getByRole("button", { name: "Save participants" }).click();
  await rosterDialog.getByRole("link", { name: "Back to Conversation", exact: true }).click();
  await expect(rosterDialog).toBeHidden();
  await expect(page.locator("#workspace-switcher")).toHaveValue(workspace.id);
  await expect(page.getByText(/Conversation ID|roster \d+/)).toHaveCount(0);
});

test("caps wrapped drafts on mobile and restores them after Conversation navigation", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces.find(({ name }) => name === "Browser Test")!;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspace.id}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const primary = conversations.find(({ name }) => name === "browser-collaboration")!;
  const alternate = conversations.find(({ name }) => name === "alternate-collaboration")!;

  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/conversations/${primary.id}`);
  const composer = page.getByRole("combobox", { name: "Conversation message" });
  const draft = Array.from({ length: 180 }, () => "wrapped").join(" ");
  await composer.fill(draft);
  await expect.poll(() => composer.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
  }))).toMatchObject({ overflowY: "auto" });
  expect(await composer.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  expect((await page.getByRole("button", { name: "Send message", exact: true }).boundingBox())!.y).toBeLessThan(480);

  await page.goto(`/app/workspaces/${workspace.id}/conversations/${alternate.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "alternate-collaboration" })).toBeVisible();
  await page.goto(`/app/workspaces/${workspace.id}/conversations/${primary.id}`, { waitUntil: "domcontentloaded" });
  await expect(composer).toHaveValue(draft);
  await expect.poll(() => composer.evaluate((element) => getComputedStyle(element).overflowY)).toBe("auto");
});

test("uses accessible mobile navigation and participant drawers", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(
    `${conversationsBase}/workspaces/${workspaceId}/conversations`,
  )).json() as { conversations: Array<{ id: string }> };
  const conversationId = conversations[0]!.id;

  await launchAuthenticated(page, request, "/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const navigation = page.getByRole("dialog", { name: "Navigation" });
  await expect(navigation).toBeVisible();
  await navigation.getByRole("link", { name: /browser-collaboration/ }).click();
  await expect(navigation).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${canonicalBrowserPath(`/app/workspaces/${workspaceId}/conversations/${conversationId}`)}$`));

  await page.getByRole("button", { name: "Show participants" }).click();
  const participants = page.getByRole("dialog", { name: "Participants" });
  await expect(participants).toContainText("Builder Agent");
  await participants.getByRole("button", { name: "Close participants" }).click();
  await expect(participants).toBeHidden();
  await expect(page.getByRole("button", { name: "Show participants" })).toBeFocused();
});

test("moves a Conversation through Snoozed, Archive, and Reopen navigation", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces[0]!;
  const name = `lifecycle-${Date.now()}`;
  await launchAuthenticated(page, request, "/");
  await page.getByRole("button", { name: `Quick create Conversation in ${workspace.name}` }).click();
  const dialog = page.getByRole("main", { name: "Create a Conversation" });
  await dialog.getByLabel("Conversation name").fill(name);
  await dialog.getByRole("button", { name: "Create Conversation" }).click();
  await expect(page.getByRole("heading", { name: `${name}` })).toBeVisible();
  const conversationId = decodeBrowserId(new URL(page.url()).pathname.match(/\/conversations\/([^/]+)$/)?.[1] ?? "", "conversation");
  expect(conversationId).toBeTruthy();

  const panel = page.getByRole("tabpanel", { name, exact: true });
  const header = panel.locator(".conversation-header");
  const composer = panel.getByRole("combobox", { name: "Conversation message", exact: true });
  const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
  await row.getByLabel(`Conversation actions for ${name}`).click();
  await page.getByRole("button", { name: /^Snooze/ }).click();
  const lifecycleRequest = page.waitForRequest((request) => request.method() === "PATCH"
    && request.url().endsWith(`/local/conversations/${conversationId}/lifecycle`));
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  const snoozePayload = (await lifecycleRequest).postDataJSON() as { snoozedUntil: string };
  const nextWeek = new Date(snoozePayload.snoozedUntil);
  expect(nextWeek.getDay()).toBe(1);
  expect(nextWeek.getHours()).toBe(9);
  const snoozed = page.getByRole("button", { name: "Snoozed", exact: true });
  await expect(snoozed).toBeVisible();
  await snoozed.click();
  await expect(header.getByText("Snoozed", { exact: true })).toBeVisible();
  await row.getByLabel(`Conversation actions for ${name}`).click();
  await page.getByRole("button", { name: "Reopen Conversation", exact: true }).click();
  await expect(header.getByText("Snoozed", { exact: true })).toHaveCount(0);
  await expect(header.getByText("Active", { exact: true })).toHaveCount(0);

  await row.getByLabel(`Conversation actions for ${name}`).click();
  await page.getByRole("dialog").getByRole("button", { name: "Settled", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "archived and read-only" })).toBeVisible();
  await expect(composer).toBeDisabled();
  await expect(header.getByText("Archived", { exact: true })).toBeVisible();
  const settled = page.getByRole("navigation", { name: "Workspaces and Conversations" }).getByRole("button", { name: "Settled", exact: true });
  await expect(settled).toBeVisible();
  await settled.click();
  await expect(row.getByRole("link", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reopen", exact: true }).click();
  await expect(header.getByText("Archived", { exact: true })).toHaveCount(0);
  await expect(header.getByText("Active", { exact: true })).toHaveCount(0);
  await expect(composer).toBeEnabled();
});

test("shows required browser onboarding when no Workspace exists", async ({ page, request }) => {
  expect((await request.post(`${fixtureBase}/hide-workspaces?value=true`)).ok()).toBe(true);
  try {
    await launchAuthenticated(page, request, "/");
    await expect(page.getByRole("heading", { name: "Create your first Workspace" })).toBeVisible();
    await page.getByRole("button", { name: "Browse" }).click();
    await expect(page.getByLabel("Source folder")).toHaveValue("/tmp");
    await expect(page.getByLabel("Name")).toHaveValue("tmp");
    await expect(page.getByRole("button", { name: "Create Workspace" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  } finally {
    expect((await request.post(`${fixtureBase}/hide-workspaces?value=false`)).ok()).toBe(true);
  }
});

test("preloads agent pages on intent before navigation", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces.find(({ name }) => name === "Browser Test")!;
  const workspaceId = workspace.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as {
    conversations: Array<{ id: string; name: string }>;
  };
  const conversation = conversations.find(({ name }) => name === "browser-collaboration")!;
  const moduleRequests: string[] = [];
  page.on("request", (outgoing) => {
    if (outgoing.url().includes("agent-management-page")) moduleRequests.push(outgoing.url());
  });

  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversation.id}`);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  await openWorkspaceActions(page, workspace.name);
  const agentsLink = page.getByRole("link", { name: "Agents", exact: true });
  await agentsLink.hover();
  await expect.poll(() => moduleRequests.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(new RegExp(`/conversations/${encodeBrowserId(conversation.id, "conversation")}$`));
  await agentsLink.click();
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
});

test("keeps navigation available and retries a failed agent page chunk", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const workspace = workspaces.find(({ name }) => name === "Browser Test")!;
  const workspaceId = workspace.id;
  let moduleAttempts = 0;
  let failModuleRequests = true;
  await page.route("**/*agent-management-page*", async (route) => {
    moduleAttempts += 1;
    if (failModuleRequests) await route.abort("failed");
    else await route.continue();
  });

  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/agents`);
  const errorState = page.getByRole("alert");
  await expect(errorState).toContainText("Agent management couldn’t be loaded");
  await expect(errorState.getByRole("button", { name: "Reload and retry" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Workspace settings", exact: true }).getByRole("link", { name: "Agents", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to workspace", exact: true })).toBeEnabled();
  expect(moduleAttempts).toBeGreaterThan(0);

  failModuleRequests = false;
  await errorState.getByRole("button", { name: "Reload and retry" }).click();
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
  expect(moduleAttempts).toBeGreaterThan(1);
});

test("Agent table handles empty Workspaces and retains the member access boundary", async ({ page, request }, info) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json();
  const primary = workspaces.find((workspace: { name: string }) => workspace.name === "Browser Test");
  await launchAuthenticated(page, request, `/app/workspaces/${primary.id}/agents`, "member");
  await expect(page.getByRole("heading", { name: "Unable to open agent management", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Agents", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add agent", exact: true })).toHaveCount(0);
  const { members } = await (await request.get(`${conversationsBase}/workspaces/${primary.id}/members`)).json();
  const owner = members.find((member: { mentionHandle: string }) => member.mentionHandle === "david");
  const response = await request.post(`${conversationsBase}/workspaces`, { data: { slug: "empty-agent-table", name: "Empty Agent Table" } });
  expect(response.ok()).toBe(true);
  const { workspace } = await response.json();
  expect((await request.post(`${conversationsBase}/workspaces/${workspace.id}/members`, { data: { identityId: owner.identityId, mentionHandle: "owner", accessRole: "owner" } })).ok()).toBe(true);
  await launchAuthenticated(page, request, `/app/workspaces/${workspace.id}/agents`);
  await expect(page.getByRole("table", { name: "Agents", exact: true }).getByRole("columnheader")).toHaveText(["Name", "Model", "Effort", "Description", "Actions"]);
  await expect(page.getByText("No agents belong to this Workspace yet.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add agent", exact: true })).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("agents-table-empty.png") });
  await page.getByRole("link", { name: "Add agent", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New Workspace agent", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("table", { name: "Agents", exact: true })).toBeVisible();
});

test("keeps messaging available when Runtime status is unavailable", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as {
    workspaces: Array<{ id: string }>;
  };
  const workspaceId = workspaces[0]!.id;
  const { conversations } = await (await request.get(
    `${conversationsBase}/workspaces/${workspaceId}/conversations`,
  )).json() as { conversations: Array<{ id: string }> };
  const conversationId = conversations[0]!.id;
  await page.route(`**/local/conversations/${conversationId}/agents`, (route) => route.abort("connectionfailed"));

  await launchAuthenticated(
    page,
    request,
    `/app/workspaces/${workspaceId}/conversations/${conversationId}`,
  );
  await expect(page.getByLabel("Live updates live")).toBeVisible();
  await showParticipants(page);
  await expect(page.getByText("Runtime status unavailable")).toBeVisible();

  const composer = page.getByRole("combobox", { name: "Conversation message" });
  await composer.fill("Public messaging remains available without local control.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("log").getByText(
    "Public messaging remains available without local control.",
    { exact: true },
  )).toBeVisible();
});
