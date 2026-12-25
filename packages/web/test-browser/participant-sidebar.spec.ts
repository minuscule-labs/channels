import { canonicalBrowserPath, encodeBrowserId } from "@minu/channels-core/browser-urls";
import { openParticipantSection, showParticipants } from "./participant-menu";
import type { LocalConversationAgent } from "@minu/channels-control/contracts";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { mockActionRequests } from "./agent-action-fixtures";

const conversationsBase = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixtureBase = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

async function fixture(request: APIRequestContext) {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json() as { workspaces: Array<{ id: string; name: string }> };
  const workspaceId = workspaces.find(({ name }) => name === "Browser Test")!.id;
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`)).json() as { conversations: ConversationMetadata[] };
  const primary = conversations.find(({ name }) => name === "browser-collaboration")!;
  const alternate = conversations.find(({ name }) => name === "alternate-collaboration")!;
  const { conversation } = await (await request.get(`${conversationsBase}/conversations/${primary.id}`)).json() as { conversation: ConversationMetadata };
  const agent = conversation.participants.find(({ type, handle }) => type === "agent" && handle === "builder")!;
  return { workspaceId, primary: conversation, alternate, agent };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
function agentView(data: Fixture, state: LocalConversationAgent["state"] = "idle"): LocalConversationAgent {
  return {
    workspaceId: data.workspaceId, conversationId: data.primary.id, identityId: data.agent.id, state,
    capabilities: { start: state === "unbound", replace: false, stop: false, steer: false, interrupt: false, reconnect: false },
    diagnostics: {
      connection: state === "offline" ? "offline" : "connected", queuedTurns: 0, queuedTurnsExact: true,
      capabilities: { safeActivityEvents: "available", interrupt: "unavailable", reconnectExisting: "unavailable", interactiveAttach: "not_verified", openDiagnostic: "unavailable", liveSkillVerification: "not_verified" },
    },
  };
}
async function launch(page: Page, request: APIRequestContext, data: Fixture, actor = "owner") {
  const destination = canonicalBrowserPath(`/app/workspaces/${data.workspaceId}/conversations/${data.primary.id}`);
  const { launchUrl } = await (await request.get(`${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}&actor=${actor}`)).json() as { launchUrl: string };
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: `${data.primary.name}`, exact: true })).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) >= 1024) await showParticipants(page);
}
async function mockAgent(page: Page, data: Fixture, view: () => LocalConversationAgent) {
  await page.route(`**/local/conversations/${data.primary.id}/agents`, (route) => route.fulfill({
    json: { protocolVersion: 25, conversationId: data.primary.id, agents: [{ ...view(), runtimeSessionId: "PRIVATE_SESSION_MUST_NOT_RENDER" }] },
  }));
  await page.route(`**/local/conversations/${data.primary.id}/agents/${data.agent.id}`, route => route.fulfill({ json: { agent: view() } }));
}
async function expectTokenColor(locator: Locator, property: string, token: string) {
  await expect(locator).toBeVisible();
  const color = await locator.evaluate((node, { property, token }) => {
    const probe = document.createElement("span");
    probe.style.setProperty(property, `var(${token})`);
    node.parentElement!.append(probe);
    const value = getComputedStyle(probe).getPropertyValue(property);
    probe.remove();
    return value;
  }, { property, token });
  await expect(locator).toHaveCSS(property, color);
}
async function expectInactiveIndicator(locator: Locator) {
  await expectTokenColor(locator, "background-color", "--inactive-indicator-bg");
  await expectTokenColor(locator, "border-color", "--inactive-indicator-outline");
  await expect(locator).toHaveCSS("border-width", "1px");
}
async function details(page: Page, name: string) {
  await page.getByRole("button", { name: `Open actions for ${name}`, exact: true }).click();
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Details", exact: true }).click();
  return page.getByRole("dialog", { name: `Details for ${name}`, exact: true });
}

// The same menu handles both layouts; cover each action and layout without their full cross-product.
for (const action of ["stop-runtime", "restart-runtime"] as const) {
  test(`uncertain participants offer confirmed ${action} with pending guards`, async ({ page, request }) => {
    const data = await fixture(request);
    const label = action === "stop-runtime" ? "Stop agent" : "Restart agent";
    let view = agentView(data, "uncertain");
    view.capabilities.recover = true;
    await mockAgent(page, data, () => view);
    const actions = await mockActionRequests(page, data.primary.id);
    await launch(page, request, data);
    await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Fresh session", exact: true })).toHaveCount(0);
    await openParticipantSection(page, "Agent");
    await expect(page.getByRole("menuitem", { name: "Stop agent", exact: true })).toBeEnabled();
    await openParticipantSection(page, "Agent");
    await expect(page.getByRole("menuitem", { name: "Restart agent", exact: true })).toBeEnabled();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: `${label} for ${data.agent.displayName}?`, exact: true });
    await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    expect(actions.calls).toHaveLength(0);
    await confirmation.getByRole("button", { name: label, exact: true }).click();
    await expect(confirmation).toHaveCount(0);
    await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
    await openParticipantSection(page, "Agent");
    await expect(page.getByRole("menuitem", { name: "Stop agent", exact: true })).toBeDisabled();
    await openParticipantSection(page, "Agent");
    await expect(page.getByRole("menuitem", { name: "Restart agent", exact: true })).toBeDisabled();
    await openParticipantSection(page, "Inspect");
    await expect(page.getByRole("menuitem", { name: "Details", exact: true })).toBeEnabled();
    expect(actions.calls).toHaveLength(1);
    expect(actions.calls[0]).toMatchObject({ action, identityId: data.agent.id });
    view = { ...view, state: action === "stop-runtime" ? "stopped" : "idle" };
    actions.complete();
    await openParticipantSection(page, "Agent");
    await expect(page.getByRole("menuitem", { name: label, exact: true })).toBeEnabled();
    expect(actions.calls).toHaveLength(1);
  });
}

for (const mobile of [false, true]) test(`Runtime menu has grouped actions and a collision-safe new-session flyout (${mobile ? "mobile" : "desktop"})`, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const data = await fixture(request);
  const view = agentView(data);
  view.capabilities = { ...view.capabilities, replace: true, stop: true, recover: true, interrupt: true };
  await mockAgent(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  if (mobile) await page.getByRole("button", { name: "Show participants" }).click();
  const trigger = page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true });
  const row = (await trigger.boundingBox())!;
  await trigger.click();
  const root = page.getByRole("menu", { name: `Open actions for ${data.agent.displayName}`, exact: true });
  await expect(root.getByRole("menuitem")).toHaveText(["Agent", "New session", "Inspect"]);
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Restart agent", exact: true })).toBeVisible();
  await openParticipantSection(page, "Agent");
  await expectTokenColor(page.getByRole("menuitem", { name: "Stop agent", exact: true }), "color", "--danger");
  await expect(page.getByRole("menuitem", { name: "Pause agent", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: /runtime/i })).toHaveCount(0);
  await expect(page.getByRole("separator").first()).toBeVisible();
  if (!mobile) {
    const boxes = await Promise.all((await page.getByRole("menu").all()).map(menu => menu.boundingBox()));
    const left = Math.max(0, Math.min(...boxes.map(box => box!.x), row.x) - 16);
    const top = Math.max(0, row.y - 52);
    const right = Math.min(page.viewportSize()!.width, Math.max(...boxes.map(box => box!.x + box!.width), row.x + row.width) + 16);
    const bottom = Math.max(...boxes.map(box => box!.y + box!.height), row.y + row.height) + 16;
    await page.screenshot({ path: test.info().outputPath("agent-menu.png"), clip: { x: left, y: top, width: right - left, height: bottom - top } });
  }
  const submenu = page.getByRole("menuitem", { name: "New session", exact: true });
  if (mobile) await submenu.click(); else await submenu.hover();
  const context = page.getByRole("menuitem", { name: "New session with context", exact: true });
  await expect(context).toBeVisible();
  await openParticipantSection(page, "New session");
  await expect(page.getByRole("menuitem", { name: "Fresh session", exact: true })).toBeVisible();
  if (!mobile) { await context.hover(); await expect(context).toBeVisible(); }
  for (const menu of await page.getByRole("menu").all()) {
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await test.info().attach("runtime-menu", { body: await page.screenshot(), contentType: "image/png" });
  expect(actions.calls).toHaveLength(0);
  await context.click();
  const confirmation = page.getByRole("dialog", { name: `Start a new session with context for ${data.agent.displayName}?`, exact: true });
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  expect(actions.calls).toHaveLength(0);
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(trigger).toBeFocused();
});

test("Runtime menu supports keyboard flyouts, Escape focus restoration and read-only refresh", async ({ page, request }) => {
  const data = await fixture(request);
  const view = agentView(data); view.capabilities.replace = true;
  await mockAgent(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  const trigger = page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true });
  await trigger.focus(); await trigger.press("Enter");
  const submenu = page.getByRole("menuitem", { name: "New session", exact: true });
  await expect(submenu).toBeFocused();
  await submenu.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: "New session with context", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await openParticipantSection(page, "New session");
  await expect(page.getByRole("menuitem", { name: "Fresh session", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowLeft"); await expect(submenu).toBeFocused();
  await page.keyboard.press("Escape"); await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Refresh status", exact: true }).click();
  await expect(page.getByRole("menu", { name: "Inspect", exact: true })).toBeVisible();
  expect(actions.calls).toHaveLength(0);
});

test.describe("Touch Runtime menu", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("tap opens the flyout and preserves fresh-session confirmation", async ({ page, request }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    const data = await fixture(request);
    const view = agentView(data); view.capabilities.replace = true; view.capabilities.recover = true;
    await mockAgent(page, data, () => view);
    const actions = await mockActionRequests(page, data.primary.id);
    await launch(page, request, data);
    await page.getByRole("button", { name: "Show participants" }).tap();
    await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).tap();
    await openParticipantSection(page, "Agent");
    await expectTokenColor(page.getByRole("menuitem", { name: "Stop agent", exact: true }), "color", "--danger");
    await page.getByRole("menuitem", { name: "New session", exact: true }).tap();
    await openParticipantSection(page, "New session");
    await page.getByRole("menuitem", { name: "Fresh session", exact: true }).tap();
    const confirmation = page.getByRole("dialog", { name: `Start a fresh session for ${data.agent.displayName}?`, exact: true });
    await expect(confirmation).toBeVisible(); expect(actions.calls).toHaveLength(0);
    await confirmation.getByRole("button", { name: "Fresh session", exact: true }).tap();
    await expect.poll(() => actions.calls.length).toBe(1);
    expect(actions.calls[0]).toMatchObject({ action: "replace-fresh", identityId: data.agent.id });
  });
});

test("keyboard activation of Start agent submits only the existing lifecycle intent", async ({ page, request }) => {
  const data = await fixture(request);
  await mockAgent(page, data, () => agentView(data, "unbound"));
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  const trigger = page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true });
  await trigger.focus(); await trigger.press("Enter");
  const agent = page.getByRole("menuitem", { name: "Agent", exact: true });
  await expect(agent).toBeFocused(); await agent.press("ArrowRight");
  const start = page.getByRole("menuitem", { name: "Start agent", exact: true });
  await expect(start).toBeFocused(); await start.press("Enter");
  await expect.poll(() => actions.calls.length).toBe(1);
  expect(actions.calls[0]).toMatchObject({ action: "start", identityId: data.agent.id });
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Participants", exact: true })).toBeVisible();
});

test("compact rows use Runtime colors, preserve live activity, and move secondary details into a modal", async ({ page, request }) => {
  const data = await fixture(request);
  const created = await request.post(`${conversationsBase}/conversations/${data.primary.id}/messages`, {
    data: { participantId: data.primary.participants.find(({ type }) => type === "human")!.id, body: "Participant sidebar trigger fixture" },
  });
  const { message } = await created.json() as { message: { id: string; sequence: number } };
  let view = agentView(data);
  await mockAgent(page, data, () => view);
  await launch(page, request, data);
  const sidebar = page.getByRole("dialog", { name: "Participants", exact: true });
  const row = sidebar.locator(`[data-participant-id="${data.agent.id}"]`);
  await expectTokenColor(row.getByTitle("Runtime: Idle"), "background-color", "--accent");
  await expect(row.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).locator("svg.lucide-ellipsis-vertical")).toBeVisible();
  await expect(row).toContainText("Idle");
  await expect(row).not.toContainText(`@${data.agent.handle}`);
  await expect(row.locator("details")).toHaveCount(0);
  view = { ...agentView(data, "running"), activity: { phase: "using_tools", triggerMessageId: message.id, triggerSequence: message.sequence, startedAt: new Date().toISOString(), queuedTurns: 2, queuedTurnsExact: true } };
  await page.reload();
  await showParticipants(page);
  await expectTokenColor(row.getByTitle("Runtime: Working"), "background-color", "--success");
  await expect(row).toContainText("Using tools…");
  await expect(row).toContainText("2 pending messages");
  const centers = await row.evaluate((node) => ["[data-participant-avatar]", "span.font-medium", "button[aria-label^='Open actions for']"].map((selector) => {
    const rect = node.querySelector(selector)!.getBoundingClientRect();
    return rect.top + rect.height / 2;
  }));
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await expect(row).not.toContainText("Participant sidebar trigger fixture");
  const modal = await details(page, data.agent.displayName!);
  await expect(modal.getByRole("region", { name: "Triggering message" })).toContainText("Participant sidebar trigger fixture");
  await expect(modal.getByRole("region", { name: "Participant diagnostics" })).toHaveCount(0);
  await expect(modal.getByRole("link", { name: "Open diagnostics", exact: true })).toHaveAttribute("target", "_blank");
  await expect(modal).toContainText(`@${data.agent.handle}`);
  expect(await modal.innerText()).not.toContain("PRIVATE_SESSION_MUST_NOT_RENDER");
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await expect(page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true })).toBeFocused();
  view = { ...view, activity: { ...view.activity!, phase: "retrying", retryAttempt: 2 } };
  await page.reload();
  await showParticipants(page);
  await expectTokenColor(row.getByTitle("Runtime: Retrying (attempt 2)"), "background-color", "--warning");
  await expect(row).toContainText("Retrying (attempt 2)");
  await expect(row.getByRole("button", { name: /View errors/ })).toHaveCount(0);
  view = agentView(data, "offline");
  await page.reload();
  await showParticipants(page);
  await expectInactiveIndicator(row.getByTitle("Runtime: Offline"));
  await expect(row.getByRole("button", { name: /View errors/ })).toHaveCount(0);
});

test("participant popover keeps chat width, restores focus and closes on navigation", async ({ page, request }) => {
  const data = await fixture(request);
  await mockAgent(page, data, () => agentView(data));
  await launch(page, request, data);
  const sidebar = page.getByRole("dialog", { name: "Participants", exact: true });
  const chat = page.getByRole("region", { name: "Conversation", exact: true });
  const width = (await chat.boundingBox())!.width;
  await expect(sidebar).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("participants-desktop.png") });
  const bulkMenu = sidebar.getByRole("button", { name: "Open participant actions" });
  await expect(bulkMenu).toBeVisible();
  await bulkMenu.click();
  await expect(page.getByText(/Start eligible agents/)).toBeVisible();
  await page.keyboard.press("Escape");
  const avatar = sidebar.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true });
  await expect(avatar).toHaveAttribute("title", `${data.agent.displayName} · Idle`);
  await expect(avatar.locator("svg.lucide-ellipsis-vertical")).toBeVisible();
  const modal = await details(page, data.agent.displayName!);
  await expect(modal).toContainText("Idle");
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await expect(avatar).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show participants" })).toBeFocused();
  expect((await chat.boundingBox())!.width).toBe(width);
  await showParticipants(page);
  await page.locator(`a[href="${canonicalBrowserPath(`/app/workspaces/${data.workspaceId}/conversations/${data.alternate.id}`)}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/conversations/${encodeBrowserId(data.alternate.id, "conversation")}$`));
  await expect(sidebar).toHaveCount(0);
  await showParticipants(page);
  await expect(sidebar).toContainText(data.alternate.name);
});

test("a failed start offers a confirmed contextual replacement without replaying start", async ({ page, request }) => {
  const data = await fixture(request);
  const stopped = agentView(data, "stopped");
  stopped.capabilities.start = stopped.capabilities.replace = true;
  await mockAgent(page, data, () => stopped);
  const actions = await mockActionRequests(page, data.primary.id, {
    onSubmit: input => input.action === "start" ? { state: "failed", error: "Session never started" } : undefined,
  });
  await launch(page, request, data);
  const row = page.locator(`[data-participant-id="${data.agent.id}"]`);
  const recover = row.getByRole("button", { name: "New session with context" });
  await expect(recover).toHaveCount(0);
  await row.getByRole("button", { name: /^Open actions/ }).click();
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent" }).click();
  await recover.click();
  const dialog = page.getByRole("dialog", { name: /Start a new session with context/ });
  await expect(dialog).toContainText("Pending work through the current Conversation head is discarded");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(actions.calls.map(call => call.action)).toEqual(["start"]);
  await recover.click();
  await dialog.getByRole("button", { name: "New session with context" }).click();
  await expect.poll(() => actions.calls.map(call => call.action)).toEqual(["start", "replace"]);
  expect(actions.calls[1]?.identityId).toBe(data.agent.id);
  await expect(recover).toHaveCount(0);
});

test("a failed participant action gets an inline red issue description and viewable details", async ({ page, request }) => {
  const data = await fixture(request);
  await mockAgent(page, data, () => agentView(data, "unbound"));
  await mockActionRequests(page, data.primary.id, { reject: { status: 409, error: "Start failed for sidebar fixture" } });
  await launch(page, request, data);
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent", exact: true }).click();
  const issue = page.getByRole("button", { name: `View issue details for ${data.agent.displayName}`, exact: true });
  await expectTokenColor(issue, "color", "--danger");
  await expect(page.getByRole("button", { name: /^View errors/ })).toHaveCount(0);
  await expectInactiveIndicator(page.getByTitle("Runtime: Not started"));
  await issue.click();
  const modal = page.getByRole("dialog", { name: `Details for ${data.agent.displayName}`, exact: true });
  await expect(modal.getByRole("region", { name: "Failed participant action" })).toContainText("Start failed for sidebar fixture");
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await expect(issue).toBeFocused();
  await page.getByRole("button", { name: `Dismiss action notice for ${data.agent.displayName}`, exact: true }).click();
  await expect(issue).toHaveCount(0);
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent", exact: true }).click();
  await expect(issue).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Participants need attention")).toBeVisible();
  await showParticipants(page);
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Dismiss action notice", exact: true }).click();
  await expect(issue).toHaveCount(0);
});

test("recorded turn issues appear in chat and open safe in-app diagnostics for owners", async ({ page, request }) => {
  const data = await fixture(request);
  await request.post(`${fixtureBase}/turn-failures?value=true`);
  try {
    await mockAgent(page, data, () => agentView(data));
    await launch(page, request, data);
    await expect(page.getByRole("button", { name: /^Issues:/ })).toHaveCount(0);
    await expectTokenColor(page.getByTitle("Runtime: Idle"), "background-color", "--accent");
    const issue = page.getByRole("button", { name: `View Runtime issue details for ${data.agent.displayName}`, exact: true });
    await expectTokenColor(issue.locator("strong"), "color", "--danger");
    await expect(page.getByRole("button", { name: `View issue details for ${data.agent.displayName}`, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^View errors/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await issue.click();
    const modal = page.getByRole("dialog", { name: `Details for ${data.agent.displayName}`, exact: true });
    await expect(modal).toContainText("Runtime issue · message #");
    await expect(modal.getByRole("region", { name: "Issue diagnostics" })).toHaveCount(0);
    await expect(modal.getByRole("button", { name: "Open diagnostic" })).toHaveCount(0);
    expect(await modal.innerText()).not.toMatch(/fixture-turn-failure-token|runtimeSessionId|PRIVATE_SESSION_MUST_NOT_RENDER/);
    await modal.getByRole("button", { name: "Close participant details" }).click();
    await expect(issue).toBeFocused();
    await showParticipants(page);
    const sidebarModal = await details(page, data.agent.displayName!);
    const href = await sidebarModal.getByRole("link", { name: "Open diagnostics", exact: true }).getAttribute("href");
    await page.goto(href!);
    const diagnostics = page.getByRole("main", { name: "Participant diagnostics", exact: true });
    await expect(diagnostics.getByRole("region", { name: "Issue diagnostics" }).first()).toContainText("Runtime request timed out");
    await expect(diagnostics.getByRole("link", { name: "Open diagnostics in new tab" })).toHaveAttribute("rel", "noopener noreferrer");
    await launch(page, request, data, "member");
    await expect(page.getByRole("button", { name: `View issue details for ${data.agent.displayName}`, exact: true })).toHaveCount(0);
    const memberModal = await details(page, data.agent.displayName!);
    await expect(memberModal.getByRole("region", { name: "Issue diagnostics" })).toHaveCount(0);
    await expect(memberModal.getByRole("region", { name: "Participant diagnostics" })).toHaveCount(0);
    await expect(memberModal.getByRole("region", { name: "Status freshness" })).toBeVisible();
  } finally {
    await request.post(`${fixtureBase}/turn-failures?value=false`);
  }
});

test("details remain available in read-only Conversations without enabling session actions", async ({ page, request }) => {
  const data = await fixture(request);
  const view = agentView(data, "unbound");
  view.capabilities.recover = true;
  await mockAgent(page, data, () => view);
  await page.route(`**/local/conversations/${data.primary.id}/lifecycle`, (route) => route.fulfill({
    json: { lifecycle: { conversationId: data.primary.id, state: "settled" } },
  }));
  await launch(page, request, data);
  await expect(page.getByText("This Conversation is archived and read-only.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "New session", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Pause agent", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Stop agent", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Restart agent", exact: true })).toHaveCount(0);
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Details", exact: true }).click();
  await expect(page.getByRole("dialog", { name: `Details for ${data.agent.displayName}`, exact: true })).toContainText("Not started");
});

test("mobile participants retain their drawer and open details without a minimize control", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const data = await fixture(request);
  await mockAgent(page, data, () => agentView(data));
  await launch(page, request, data);
  await page.getByRole("button", { name: "Show participants" }).click();
  await expect(page.getByRole("button", { name: "Minimize participants" })).toHaveCount(0);
  const modal = await details(page, data.agent.displayName!);
  await expect(modal).toContainText("Idle");
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await expect(page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Close participants" }).click();
  await expect(page.getByRole("dialog", { name: "Participants", exact: true })).toHaveCount(0);
});

async function inspectionAgents(page: Page, data: Fixture, view: () => LocalConversationAgent) {
  const other = { ...data.agent, id: "diagnostics-other-agent", handle: "inspector", displayName: "Inspection Agent" };
  await page.route(`**/conversations/${data.primary.id}`, (route) => route.fulfill({
    json: { conversation: { ...data.primary, participants: [...data.primary.participants, other] } },
  }));
  await page.route(`**/local/conversations/${data.primary.id}/agents`, (route) => route.fulfill({
    json: { protocolVersion: 20, conversationId: data.primary.id, agents: [view(), { ...agentView(data, "unbound"), identityId: other.id }] },
  }));
  await page.route(`**/local/conversations/${data.primary.id}/agents/${data.agent.id}`, route => route.fulfill({ json: { agent: view() } }));
  await page.route(`**/local/conversations/${data.primary.id}/agents/${other.id}`, route => route.fulfill({ json: { agent: { ...agentView(data, "unbound"), identityId: other.id } } }));
  return other;
}

const pendingScenarios = [
  { label: "Start agent", state: "unbound", action: "start" },
  { label: "Start agent", state: "stopped", action: "start" },
  { label: "Fresh session", state: "unbound", action: "start-fresh", confirmation: "Start a fresh session for", mobile: true },
  { label: "Reconnect", state: "disconnected", action: "reconnect" },
  { label: "New session with context", state: "idle", action: "replace", confirmation: "Start a new session with context for" },
  { label: "Fresh session", state: "idle", action: "replace-fresh", confirmation: "Start a fresh session for" },
  { label: "Pause agent", state: "running", action: "stop", confirmation: "Pause" },
  { label: "Cancel current", state: "running", action: "cancel" },
  { label: "Pause agent", state: "running", action: "stop", confirmation: "Pause", fail: true },
] satisfies Array<{ label: string; state: LocalConversationAgent["state"]; action: string; confirmation?: string; mobile?: boolean; fail?: boolean }>;

for (const scenario of pendingScenarios) test(`inspects self and others during accepted ${scenario.label} from ${scenario.state}${scenario.fail ? " with late rejection" : ""}`, async ({ page, request }) => {
  if (scenario.mobile) await page.setViewportSize({ width: 390, height: 844 });
  const data = await fixture(request);
  let view = agentView(data, scenario.state);
  view.capabilities = { start: scenario.state === "unbound" || scenario.state === "stopped", replace: scenario.state !== "unbound", stop: true, interrupt: true, reconnect: true, steer: false };
  const other = await inspectionAgents(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  if (scenario.mobile) await page.getByRole("button", { name: "Show participants" }).click();
  const trigger = page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true });
  await trigger.click();
  const newSession = scenario.action === "start-fresh" || scenario.action === "replace" || scenario.action === "replace-fresh";
  if (scenario.action === "start-fresh") {
    await openParticipantSection(page, "Agent");
    await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toBeEnabled();
  }
  if (scenario.state === "stopped") await expect(page.getByRole("menuitem", { name: "New session", exact: true })).toBeVisible();
  await openParticipantSection(page, newSession ? "New session" : "Agent");
  const actionButton = page.getByRole("menuitem", { name: scenario.label, exact: true });
  await actionButton.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  if (scenario.confirmation) {
    const confirmation = page.getByRole("dialog", { name: `${scenario.confirmation} ${data.agent.displayName}?`, exact: true });
    if (scenario.action === "start-fresh") await expect(confirmation).toContainText("excludes all earlier Conversation messages");
    await confirmation.getByRole("button", { name: scenario.label, exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await expect(confirmation).toHaveCount(0);
  } else {
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("dialog", { name: "Participants", exact: true })).toBeVisible();
  }
  await expect.poll(() => actions.calls.length).toBe(1);
  expect(actions.calls[0]).toMatchObject({ action: scenario.action, identityId: data.agent.id });
  let modal = await details(page, data.agent.displayName!);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toContainText(scenario.label);
  await modal.getByRole("button", { name: "Refresh status", exact: true }).click();
  expect(actions.calls).toHaveLength(1);
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  if (!newSession) await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: newSession ? "New session" : scenario.label, exact: true })).toBeDisabled();
  await openParticipantSection(page, "Inspect");
  await expect(page.getByRole("menuitem", { name: "Refresh status", exact: true })).toBeEnabled();
  await openParticipantSection(page, "Inspect");
  await expect(page.getByRole("menuitem", { name: "Details", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  const otherModal = await details(page, other.displayName!);
  await expect(otherModal.getByRole("region", { name: "Pending participant action" })).toHaveCount(0);
  await otherModal.getByRole("button", { name: "Close participant details" }).click();
  await page.getByRole("button", { name: `Open actions for ${other.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  modal = await details(page, data.agent.displayName!);
  view = { ...view, state: scenario.action === "stop" ? "stopped" : "idle" };
  actions.complete(scenario.fail ? { state: "failed", error: "Delayed participant rejection" } : {});
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toHaveCount(0);
  await expect(modal).toBeVisible();
  if (scenario.fail) await expect(modal.getByRole("region", { name: "Failed participant action" })).toContainText("Delayed participant rejection");
  if (scenario.action === "start" || scenario.action === "start-fresh") await expect(modal.getByRole("region", { name: "Status freshness" })).toContainText("Idle");
  expect(actions.calls).toHaveLength(1);
});

for (const action of ["start", "stop"] as const) test(`inspects participants during accepted bulk ${action}`, async ({ page, request }) => {
  if (action === "stop") await page.setViewportSize({ width: 390, height: 844 });
  const data = await fixture(request);
  let view = agentView(data, action === "start" ? "stopped" : "idle");
  view.capabilities = { ...view.capabilities, start: action === "start", stop: action === "stop" };
  const other = await inspectionAgents(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  if (action === "stop") await page.getByRole("button", { name: "Show participants" }).click();
  await page.getByRole("button", { name: "Open participant actions" }).click();
  await page.getByRole("menuitem", { name: action === "start" ? /^Start eligible agents/ : /^Stop active agents/ }).click();
  if (action === "stop") {
    const confirmation = page.getByRole("dialog", { name: "Stop active agents?", exact: true });
    await confirmation.getByRole("button", { name: "Stop active agents", exact: true }).click();
    await expect(confirmation).toHaveCount(0);
  }
  const modal = await details(page, data.agent.displayName!);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toContainText(`Bulk ${action === "start" ? "Start eligible" : "Stop active"} agents`);
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await page.getByRole("button", { name: `Open actions for ${other.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toBeDisabled();
  await openParticipantSection(page, "Inspect");
  await expect(page.getByRole("menuitem", { name: "Refresh status", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await details(page, data.agent.displayName!);
  view = { ...view, state: action === "start" ? "idle" : "stopped" };
  actions.complete({ results: [{ identityId: data.agent.id, outcome: action === "start" ? "started" : "stopped" }] });
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toHaveCount(0);
  expect(actions.calls).toHaveLength(1);
});

test("per-participant refresh reads only its target, preserves receipt time on failure, and recovers", async ({ page, request }) => {
  const data = await fixture(request);
  let fail = false, reads = 0;
  await mockAgent(page, data, () => agentView(data));
  await page.route(`**/local/conversations/${data.primary.id}/agents/${data.agent.id}`, route => {
    reads++;
    return fail ? route.fulfill({ status: 503, json: { error: "PRIVATE_STATUS_ERROR" } }) : route.fulfill({ json: { agent: agentView(data) } });
  });
  await launch(page, request, data);
  const modal = await details(page, data.agent.displayName!);
  const time = modal.getByRole("region", { name: "Status freshness" }).locator("time");
  const before = await time.getAttribute("datetime");
  fail = true;
  await modal.getByRole("button", { name: "Refresh status", exact: true }).click();
  await expect(modal).toContainText("Status refresh failed");
  await expect(time).toHaveAttribute("datetime", before!);
  await expect(modal).not.toContainText("PRIVATE_STATUS_ERROR");
  await expect(modal).toContainText("Connection uncertain");
  expect(reads).toBe(1);
  fail = false;
  await modal.getByRole("button", { name: "Refresh status", exact: true }).click();
  await expect(modal).not.toContainText("Status refresh failed");
  await expect(modal.getByRole("region", { name: "Status freshness" })).toContainText("Idle");
  expect(reads).toBe(2);
});

test("polls receipts by activity, keeps long actions pending without replay, and pauses while hidden", async ({ page, request }) => {
  const data = await fixture(request);
  await page.clock.install();
  await mockAgent(page, data, () => agentView(data, "unbound"));
  const actions = await mockActionRequests(page, data.primary.id);
  let receiptReads = 0;
  page.on("request", outgoing => {
    if (outgoing.method() === "GET" && outgoing.url().endsWith(`/local/conversations/${data.primary.id}/agent-actions`)) receiptReads++;
  });
  await launch(page, request, data);
  await expect.poll(() => receiptReads).toBe(1);
  await page.clock.fastForward(5_000);
  expect(receiptReads).toBe(1);
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent", exact: true }).click();
  const modal = await details(page, data.agent.displayName!);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toBeVisible();
  const pendingReads = receiptReads;
  await page.clock.fastForward(1_000);
  await expect.poll(() => receiptReads).toBeGreaterThan(pendingReads);
  await page.clock.fastForward(31_400);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toContainText("Start agent");
  await expect(modal.getByRole("region", { name: "Failed participant action" })).toHaveCount(0);
  await modal.getByRole("button", { name: "Refresh status", exact: true }).click();
  expect(actions.calls).toHaveLength(1);
  actions.complete();
  await page.clock.fastForward(1_000);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toHaveCount(0);
  const idleReads = receiptReads;
  await page.clock.fastForward(5_000);
  expect(receiptReads).toBe(idleReads);
  await page.clock.fastForward(10_000);
  await expect.poll(() => receiptReads).toBe(idleReads + 1);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hiddenReads = receiptReads;
  await page.clock.fastForward(30_000);
  expect(receiptReads).toBe(hiddenReads);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => receiptReads).toBe(hiddenReads + 1);
  expect(actions.calls).toHaveLength(1);
});

test("active Runtime status does not poll every second", async ({ page, request }) => {
  const data = await fixture(request);
  await page.clock.install();
  let statusReads = 0;
  const view = agentView(data, "running");
  view.activity = { phase: "running", triggerMessageId: "trigger", triggerSequence: 1, startedAt: new Date().toISOString(), queuedTurns: 0, queuedTurnsExact: true };
  await mockAgent(page, data, () => { statusReads++; return view; });
  await launch(page, request, data);
  await expect(page.getByTitle("Runtime: Working", { exact: true })).toBeVisible();
  const initialReads = statusReads;
  await page.clock.fastForward(2_000);
  expect(statusReads).toBe(initialReads);
  await page.clock.fastForward(3_000);
  await expect.poll(() => statusReads).toBe(initialReads + 1);
});

test("a lost acceptance response is reconciled without another Fresh-session request", async ({ page, request }) => {
  const data = await fixture(request);
  const view = agentView(data); view.capabilities.replace = true;
  await mockAgent(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id, { loseAcceptance: true });
  await launch(page, request, data);
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "New session", exact: true }).click();
  await openParticipantSection(page, "New session");
  await page.getByRole("menuitem", { name: "Fresh session", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: `Start a fresh session for ${data.agent.displayName}?`, exact: true });
  await confirmation.getByRole("button", { name: "Fresh session", exact: true }).click();
  await confirmation.getByRole("button", { name: /Cancel|Close/, exact: true }).click();
  const modal = await details(page, data.agent.displayName!);
  actions.complete();
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toHaveCount(0);
  await expect(modal.getByRole("region", { name: "Failed participant action" })).toHaveCount(0);
  expect(actions.calls).toHaveLength(1);
  expect(actions.calls[0]!.action).toBe("replace-fresh");
});

test("a late failure cannot contaminate controls in the next Conversation", async ({ page, request }) => {
  const data = await fixture(request);
  const view = agentView(data); view.capabilities.stop = true;
  await mockAgent(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  await page.getByRole("button", { name: `Open actions for ${data.agent.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Pause agent", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: `Pause ${data.agent.displayName}?`, exact: true });
  await confirmation.getByRole("button", { name: "Pause agent", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await page.getByRole("link", { name: new RegExp(`^${data.alternate.name}`) }).first().click();
  await expect(page.getByRole("heading", { name: `${data.alternate.name}`, exact: true })).toBeVisible();
  await showParticipants(page);
  const modal = await details(page, data.agent.displayName!);
  actions.complete({ state: "failed", error: "Previous Conversation Stop failed" });
  await expect(modal).not.toContainText("Previous Conversation Stop failed");
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toHaveCount(0);
});

test("bulk failure remains inspectable and dismissible without reopening confirmation", async ({ page, request }) => {
  const data = await fixture(request);
  const view = agentView(data); view.capabilities.stop = true;
  await mockAgent(page, data, () => view);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  await page.getByRole("button", { name: "Open participant actions" }).click();
  await page.getByRole("menuitem", { name: /^Stop active agents/ }).click();
  const confirmation = page.getByRole("dialog", { name: "Stop active agents?", exact: true });
  await confirmation.getByRole("button", { name: "Stop active agents", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  const modal = await details(page, data.agent.displayName!);
  actions.complete({ state: "failed", error: "Delayed bulk Stop failure" });
  await expect(modal.getByRole("region", { name: "Failed participant action" })).toContainText("Delayed bulk Stop failure");
  await modal.getByRole("button", { name: `Dismiss action notice for ${data.agent.displayName}`, exact: true }).click();
  await expect(modal.getByRole("region", { name: "Failed participant action" })).toHaveCount(0);
  await modal.getByRole("button", { name: "Close participant details" }).click();
  await expect(page.getByText("Delayed bulk Stop failure", { exact: true })).toHaveCount(0);
});

test("refresh recovers multiple participants while the collection status remains unavailable", async ({ page, request }) => {
  const data = await fixture(request);
  const other = await inspectionAgents(page, data, () => agentView(data));
  let collectionReads = 0, individualReads = 0, mutations = 0;
  await page.route(`**/local/conversations/${data.primary.id}/agents`, route => {
    collectionReads++;
    return route.fulfill({ status: 503, json: { error: "PRIVATE_COLLECTION_ERROR" } });
  });
  page.on("request", request => {
    if (request.method() === "GET" && new RegExp(`/local/conversations/${data.primary.id}/agents/[^/]+$`).test(new URL(request.url()).pathname)) individualReads++;
    if (request.method() !== "GET" && request.url().includes(`/local/conversations/${data.primary.id}/`)) mutations++;
  });
  await launch(page, request, data);
  await expect.poll(() => collectionReads).toBeGreaterThan(0);
  for (const [participant, status] of [[data.agent, "Idle"], [other, "Not started"]] as const) {
    const modal = await details(page, participant.displayName!);
    await expect(modal.getByRole("region", { name: "Status freshness" })).toContainText("Status unavailable");
    await modal.getByRole("button", { name: "Refresh status", exact: true }).click();
    await expect(modal.getByRole("region", { name: "Status freshness" })).toContainText(status);
    await modal.getByRole("button", { name: "Close participant details" }).click();
  }
  await page.getByRole("button", { name: `Open actions for ${other.displayName}`, exact: true }).click();
  await openParticipantSection(page, "Agent");
  await expect(page.getByRole("menuitem", { name: "Start agent", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  const first = await details(page, data.agent.displayName!);
  await expect(first.getByRole("region", { name: "Status freshness" })).toContainText("Idle");
  expect(individualReads).toBe(2);
  expect(mutations).toBe(0);
  await expect(page.locator("body")).not.toContainText("PRIVATE_COLLECTION_ERROR");
});

for (const [status, label] of [[401, "Local browser session is missing or expired"], [502, "Local control status request failed (HTTP 502)"]] as const) {
  test(`explains an initial HTTP ${status} status failure safely and recovers one participant`, async ({ page, request }) => {
    const data = await fixture(request);
    await page.route(`**/local/conversations/${data.primary.id}/agents`, route => route.fulfill({ status, json: { error: "PRIVATE_STATUS_ERROR_MUST_NOT_RENDER" } }));
    await page.route(`**/local/conversations/${data.primary.id}/agents/${data.agent.id}`, route => route.fulfill({ json: { agent: agentView(data) } }));
    await launch(page, request, data);
    const sidebar = page.getByRole("dialog", { name: "Participants", exact: true });
    await expect(sidebar).toContainText(label);
    const modal = await details(page, data.agent.displayName!);
    await expect(modal).not.toContainText("PRIVATE_STATUS_ERROR_MUST_NOT_RENDER");
    await modal.getByRole("button", { name: "Refresh status", exact: true }).click();
    await expect(modal.getByRole("region", { name: "Status freshness" })).toContainText("Idle");
    await modal.getByRole("button", { name: "Close participant details" }).click();
    await expect(sidebar).not.toContainText("Runtime status unavailable");
  });
}

async function bulkSessionCapabilities(page: Page, fresh = true, context = true) {
  await page.route("**/local/capabilities", async route => {
    const response = await route.fetch({ url: `http://127.0.0.1:${process.env.MINU_TEST_CONTROL_PORT ?? 58411}/local/capabilities` });
    const value = await response.json();
    await route.fulfill({ response, json: { ...value, features: { ...value.features, agentBulkFresh: fresh, agentBulkReplace: context } } });
  });
}

async function mixedSessionTargets(page: Page, data: Fixture) {
  const paused = { ...data.agent, id: "bulk-paused-agent", handle: "bulk-paused", displayName: "Paused Agent" };
  const unbound = { ...data.agent, id: "bulk-unbound-agent", handle: "bulk-unbound", displayName: "Unbound Agent" };
  const busy = { ...data.agent, id: "bulk-busy-agent", handle: "bulk-busy", displayName: "Busy Agent" };
  const uncertain = { ...data.agent, id: "bulk-uncertain-agent", handle: "bulk-uncertain", displayName: "Uncertain Agent" };
  const disabled = { ...data.agent, id: "bulk-disabled-agent", handle: "bulk-disabled", displayName: "Disabled Agent", status: "disabled" as const };
  const service = { ...data.agent, id: "bulk-service", handle: "bulk-service", displayName: "Service Agent", type: "service" as const };
  const unsupported = { ...data.agent, id: "bulk-unsupported-agent", handle: "bulk-unsupported", displayName: "Unsupported Agent" };
  const participants = [...data.primary.participants.filter(p => p.type === "human"), data.agent, paused, unbound, busy, uncertain, disabled, service, unsupported];
  const views = participants.filter(p => p.type !== "human").map(p => {
    const state = p.id === paused.id ? "stopped" : p.id === unbound.id ? "unbound" : p.id === busy.id ? "running" : p.id === uncertain.id ? "uncertain" : p.id === disabled.id ? "disabled" : "idle";
    const view = { ...agentView(data, state), identityId: p.id };
    view.capabilities = { ...view.capabilities, start: state === "unbound" || state === "stopped", replace: [data.agent.id, paused.id, service.id].includes(p.id) };
    return view;
  });
  await page.route(`**/conversations/${data.primary.id}`, route => route.fulfill({ json: { conversation: { ...data.primary, participants } } }));
  await page.route(`**/local/conversations/${data.primary.id}/agents`, route => route.fulfill({ json: { protocolVersion: 25, conversationId: data.primary.id, agents: views } }));
  await page.route(`**/local/conversations/${data.primary.id}/agents/*`, route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    return route.fulfill({ json: { agent: views.find(v => v.identityId === id) } });
  });
  return { paused, unbound, busy, uncertain, disabled, service, unsupported };
}

test("bulk Fresh confirms mixed targets, preserves partial results and retries failed targets in Fresh mode", async ({ page, request }, testInfo) => {
  const data = await fixture(request);
  await bulkSessionCapabilities(page);
  const targets = await mixedSessionTargets(page, data);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  const menu = page.getByRole("button", { name: "Open participant actions" });
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "New sessions with context (4)", exact: true })).toBeEnabled();
  await page.getByRole("menuitem", { name: "Fresh sessions (4)", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Start fresh sessions?", exact: true });
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await expect(confirmation).toContainText("without earlier conversation messages or a handoff");
  await expect(confirmation).toContainText("Eligible now (4)");
  await expect(confirmation).toContainText("Not currently eligible (4)");
  await expect(confirmation).toContainText("Paused Agent");
  await expect(confirmation).toContainText("Service Agent");
  await expect(confirmation).toContainText("Busy Agent · Busy");
  await expect(confirmation).toContainText("Uncertain Agent · Status uncertain");
  await expect(confirmation).toContainText("Disabled Agent · Disabled participant");
  await expect(confirmation).toContainText("Unsupported Agent · New session unavailable");
  expect(actions.calls).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath("bulk-fresh-confirmation.png") });
  const targetList = confirmation.getByRole("group", { name: "Session targets" });
  await targetList.focus();
  await targetList.press("End");
  await expect(targetList.getByText("Unsupported Agent · New session unavailable", { exact: true })).toBeInViewport();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(menu).toBeFocused();
  expect(actions.calls).toHaveLength(0);
  await menu.click();
  await page.getByRole("menuitem", { name: "Fresh sessions (4)", exact: true }).click();
  await confirmation.getByRole("button", { name: "Fresh sessions", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(confirmation).toHaveCount(0);
  expect(actions.calls).toEqual([{ requestId: expect.any(String), action: "replace-all-fresh" }]);
  const modal = await details(page, data.agent.displayName!);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toContainText("Bulk Fresh sessions");
  await modal.getByRole("button", { name: "Close participant details" }).click();
  actions.complete({ results: [
    { identityId: data.agent.id, outcome: "started" },
    { identityId: targets.paused.id, outcome: "failed", reason: "unavailable" },
    { identityId: targets.unbound.id, outcome: "failed", reason: "unavailable" },
    { identityId: targets.service.id, outcome: "skipped", reason: "uncertain" },
    { identityId: targets.busy.id, outcome: "skipped", reason: "busy" },
  ] });
  const results = page.getByRole("status").filter({ hasText: "Bulk action complete" });
  await expect(results).toContainText("Fresh sessions");
  const pausedRow = results.getByRole("listitem").filter({ hasText: "Paused Agent:" });
  const unboundRow = results.getByRole("listitem").filter({ hasText: "Unbound Agent:" });
  await expect(results.getByRole("button", { name: /^Retry/ })).toHaveCount(2);
  await expect(results).toContainText("busy");
  await pausedRow.getByRole("button", { name: /^Retry/ }).click();
  await expect.poll(() => actions.calls.length).toBe(2);
  expect(actions.calls[1]).toMatchObject({ action: "replace-fresh", identityId: targets.paused.id });
  await expect(pausedRow).toContainText("retry pending");
  await expect(unboundRow.getByRole("button", { name: /^Retry/ })).toBeEnabled();
  const pausedRetry = actions.receipts.get(actions.calls[1]!.requestId)!;
  actions.receipts.set(pausedRetry.requestId, { ...pausedRetry, state: "succeeded", completedAt: Date.now() });
  await expect(pausedRow).toContainText("started");
  await expect(pausedRow.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  await unboundRow.getByRole("button", { name: /^Retry/ }).click();
  await expect.poll(() => actions.calls.length).toBe(3);
  expect(actions.calls[2]).toMatchObject({ action: "start-fresh", identityId: targets.unbound.id });
  const unboundRetry = actions.receipts.get(actions.calls[2]!.requestId)!;
  actions.receipts.set(unboundRetry.requestId, { ...unboundRetry, state: "unconfirmed", completedAt: Date.now(), error: "Participant action outcome unconfirmed" });
  await expect(unboundRow).toContainText("retry outcome unconfirmed");
  await expect(unboundRow.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  await expect(results.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  expect(actions.calls.filter(call => !call.identityId)).toHaveLength(1);
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "Fresh sessions (4)", exact: true })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "New sessions with context (4)", exact: true })).toBeDisabled();
  await expect(page.getByRole("menu")).toContainText("Inspect the affected sessions");
  await expect(page.getByRole("menuitem", { name: "View details", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  // Adoption from another tab must not relabel this Fresh result as a context result.
  const external = { ...actions.receipts.get(actions.calls[0]!.requestId)!, requestId: "other-tab-context", action: "replace-all" as const,
    state: "pending" as const, completedAt: undefined, results: undefined };
  actions.receipts.set(external.requestId, external);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(results).toHaveCount(0);
  const externalDetails = await details(page, data.agent.displayName!);
  await expect(externalDetails.getByRole("region", { name: "Pending participant action" })).toContainText("Bulk New sessions with context");
  actions.receipts.set(external.requestId, { ...external, state: "failed", completedAt: Date.now(), error: "Other tab action rejected" });
  await expect(externalDetails.getByRole("region", { name: "Failed participant action" })).toContainText("Other tab action rejected");
  await expect(results).toHaveCount(0);
  expect(actions.calls).toHaveLength(3);
});

test("bulk context in a mobile thread reconciles lost acceptance and replaces a paused failed target", async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let data = await fixture(request);
  const { messages } = await (await request.get(`${conversationsBase}/conversations/${data.primary.id}/messages`)).json();
  const created = await request.post(`${conversationsBase}/conversations/${data.primary.id}/threads`, { data: {
    actorIdentityId: data.primary.participants.find(p => p.type === "human")!.id, rootMessageId: messages[0].id,
  } });
  expect(created.ok()).toBe(true);
  const { thread } = await created.json();
  const parentId = data.primary.id;
  data = { ...data, primary: thread };
  let parentMutations = 0;
  await page.route(`**/local/conversations/${parentId}/agent-actions**`, route => {
    if (route.request().method() === "POST") parentMutations++;
    return route.continue();
  });
  await bulkSessionCapabilities(page);
  const paused = agentView(data, "stopped");
  paused.capabilities = { ...paused.capabilities, start: true, replace: true };
  const other = await inspectionAgents(page, data, () => paused);
  const actions = await mockActionRequests(page, thread.id, { loseAcceptance: true });
  const destination = canonicalBrowserPath(`/app/workspaces/${data.workspaceId}/conversations/${thread.id}`);
  const { launchUrl } = await (await request.get(`${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("region", { name: "Thread", exact: true }).getByRole("button", { name: /^Go to parent conversation/ })).toBeVisible();
  await page.getByRole("button", { name: "Show participants" }).click();
  await page.getByRole("button", { name: "Open participant actions" }).click();
  await page.getByRole("menuitem", { name: "New sessions with context (2)", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Start new sessions with context?", exact: true });
  await expect(confirmation).toContainText("Private session memory is not preserved");
  await expect(confirmation).toContainText("generated handoff is not guaranteed");
  await expect(confirmation).toContainText("only to this conversation or thread");
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  const box = (await confirmation.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("bulk-context-thread-mobile.png") });
  await confirmation.getByRole("button", { name: "New sessions with context", exact: true }).click();
  await expect(confirmation.getByRole("button", { name: "Close", exact: true })).toBeVisible();
  await confirmation.getByRole("button", { name: "Close", exact: true }).click();
  const modal = await details(page, data.agent.displayName!);
  await expect(modal.getByRole("region", { name: "Pending participant action" })).toContainText("Bulk New sessions with context");
  await modal.getByRole("button", { name: "Close participant details" }).click();
  actions.complete({ results: [{ identityId: data.agent.id, outcome: "failed", reason: "unavailable" }, { identityId: other.id, outcome: "started" }] });
  const results = page.getByRole("status").filter({ hasText: "Bulk action complete" });
  await expect(results).toContainText("New sessions with context");
  expect(actions.calls).toEqual([{ requestId: expect.any(String), action: "replace-all" }]);
  await results.getByRole("button", { name: /^Retry/ }).click();
  await expect.poll(() => actions.calls.length).toBe(2);
  expect(actions.calls[1]).toMatchObject({ action: "replace", identityId: data.agent.id });
  const retried = actions.receipts.get(actions.calls[1]!.requestId)!;
  actions.receipts.set(retried.requestId, { ...retried, state: "succeeded", completedAt: Date.now() });
  await expect(results.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  expect(parentMutations).toBe(0);
});

test("bulk session menu respects advertised modes, unavailable status and read-only access", async ({ page, request }) => {
  const data = await fixture(request);
  let view = agentView(data, "uncertain");
  view.capabilities.replace = true;
  await mockAgent(page, data, () => view);
  await bulkSessionCapabilities(page, true, false);
  const actions = await mockActionRequests(page, data.primary.id);
  await launch(page, request, data);
  await page.getByRole("button", { name: "Open participant actions" }).click();
  await expect(page.getByRole("menuitem", { name: /^New sessions with context/ })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Fresh sessions (0)", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  view = agentView(data, "idle"); view.capabilities.replace = true;
  await page.reload();
  await showParticipants(page);
  await page.getByRole("button", { name: "Open participant actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Fresh sessions (1)", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await launch(page, request, data, "member");
  await expect(page.getByRole("button", { name: "Open participant actions" })).toHaveCount(0);
  expect(actions.calls).toHaveLength(0);
});

test("sleeping and waking labels survive reload and refresh to verified idle", async ({ page, request }) => {
  const data = await fixture(request);
  let view = { ...agentView(data, "sleeping"), wakePolicy: "mentions" as const };
  await mockAgent(page, data, () => view);
  await launch(page, request, data);
  await expect(page.getByTitle("Runtime: Sleeping · wakes on mention", { exact: true })).toBeVisible();
  await expect(page.getByText("Sleeping · wakes on mention", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open participant actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Stop active agents (1)", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.reload();
  await showParticipants(page);
  await expect(page.getByTitle("Runtime: Sleeping · wakes on mention", { exact: true })).toBeVisible();
  view = { ...view, state: "waking" };
  await expect(page.getByTitle("Runtime: Waking…", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Waking…", { exact: true })).toBeVisible();
  view = { ...view, state: "idle" };
  await expect(page.getByTitle("Runtime: Idle", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Waking…", { exact: true })).toHaveCount(0);
  await expect(page.getByText("PRIVATE_SESSION_MUST_NOT_RENDER", { exact: false })).toHaveCount(0);
});
