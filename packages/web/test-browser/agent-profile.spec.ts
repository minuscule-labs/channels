import { expect, test } from "@playwright/test";
import type { LocalWorkspaceAgentConfiguration } from "@minu/channels-control/contracts";
import { openParticipantSection } from "./participant-menu";

const conversationsBase = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixtureBase = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

test("saved model stays visible when Runtime discovery fails", async ({ page, request }) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json();
  const workspace = workspaces.find((w: { name: string }) => w.name === "Browser Test");
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspace.id}/conversations`)).json();
  const conversation = conversations.find((c: { name: string }) => c.name === "browser-collaboration");
  const agent = conversation.participants.find((p: { handle: string }) => p.handle === "builder");
  let explicitModel = true;
  let discoveryReads = 0;
  let configurationReads = 0;
  await page.route(`**/local/workspaces/${workspace.id}/config`, async route => {
    const response = await route.fetch({ url: `http://127.0.0.1:${process.env.MINU_TEST_CONTROL_PORT ?? 58411}${new URL(route.request().url()).pathname}` });
    const data = await response.json();
    data.agents = data.agents.map((a: { identityId: string }) => a.identityId === agent.id
      ? { ...a, configured: true, runtimeConfigured: true, status: "active" } : a);
    await route.fulfill({ json: data });
  });
  await page.route(`**/local/workspaces/${workspace.id}/agents/${agent.id}/config`, route => {
    configurationReads++;
    const data: LocalWorkspaceAgentConfiguration = { protocolVersion: 25, workspaceId: workspace.id, identityId: agent.id,
      instructions: { source: "none" }, runtimeAdapter: "pi", reasoningLevel: "high", status: "active",
      handoffSummaryTokens: 4000, recentContextTokens: 8000, recentContextMessages: 50, changesApplyToNewSessions: true,
      ...(explicitModel ? { modelProvider: "openai-codex", modelId: "saved-review-model" } : {}) };
    return route.fulfill({ json: data });
  });
  await page.route(`**/local/workspaces/${workspace.id}/agents/${agent.id}/runtime-options`, route => {
    discoveryReads++;
    return route.fulfill({ status: 503, json: { error: "Runtime discovery unavailable" } });
  });
  const destination = `/app/workspaces/${workspace.id}/agents`;
  const { launchUrl } = await (await request.get(`${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  await page.getByRole("table", { name: "Agents", exact: true }).getByRole("button", { name: "Agent actions for Builder Agent", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const profile = page.locator("form").filter({ has: page.getByText("Private launch profile", { exact: true }) });
  const model = profile.locator("dl > div").filter({ has: page.locator("dt").filter({ hasText: /^Model$/ }) }).locator("dd");
  await expect.poll(() => configurationReads).toBeGreaterThan(0);
  await expect.poll(() => discoveryReads).toBeGreaterThan(0);
  await expect(model).toHaveText("saved-review-model");
  await expect(profile.locator("dl")).toContainText("High");

  // Discovery failure must still distinguish a genuinely unset model.
  explicitModel = false;
  await page.reload();
  await expect(model).toHaveText("Adapter default");
});

test("model and effort are visible in mentions, participant details and the agent table", async ({ page, request }, testInfo) => {
  const { workspaces } = await (await request.get(`${conversationsBase}/workspaces`)).json();
  const workspace = workspaces.find((w: { name: string }) => w.name === "Browser Test");
  const { conversations } = await (await request.get(`${conversationsBase}/workspaces/${workspace.id}/conversations`)).json();
  const conversation = conversations.find((c: { name: string }) => c.name === "browser-collaboration");
  const agent = conversation.participants.find((p: { handle: string }) => p.handle === "builder");
  const capturedAt = new Date().toISOString();
  let reads = 0;
  await page.route(`**/local/conversations/${conversation.id}/agent-profiles`, route => {
    reads++;
    return route.fulfill({ json: { protocolVersion: 25, conversationId: conversation.id, agents: [{ identityId: agent.id, capturedAt,
      running: { model: { status: "verified", provider: "openai", id: "gpt-observed" }, reasoning: { status: "verified", level: "low" } },
      saved: { model: { provider: "openai", id: "gpt-launch" }, reasoningLevel: "xhigh" } }] } });
  });
  // Give the table distinct launch choices from the observed conversation session.
  await page.route(`**/local/workspaces/${workspace.id}/config`, async route => {
    const response = await route.fetch({ url: `http://127.0.0.1:${process.env.MINU_TEST_CONTROL_PORT ?? 58411}${new URL(route.request().url()).pathname}` });
    const data = await response.json();
    data.agents = data.agents.map((a: { identityId: string }) => a.identityId === agent.id
      ? { ...a, configured: true, status: "active", model: { provider: "openai", id: "gpt-launch" }, reasoningLevel: "xhigh" } : a);
    await route.fulfill({ json: data });
  });
  const destination = `/app/workspaces/${workspace.id}/conversations/${conversation.id}`;
  const { launchUrl } = await (await request.get(`${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  const sidebar = page.getByRole("complementary", { name: "Participants sidebar" }).filter({ visible: true });
  await expect(sidebar.getByText("Observed: gpt-observed · Low effort", { exact: true })).toBeVisible();
  const composer = page.getByRole("combobox", { name: "Conversation message", exact: true });
  await composer.fill("@");
  const suggestion = page.getByRole("option", { name: /@builder/ });
  await expect(suggestion).toHaveText("@buildergpt-observed • Low");
  await expect(page.getByRole("option", { name: "@david David Kennedy", exact: true })).toBeVisible();
  const model = await suggestion.getByText("gpt-observed • Low", { exact: true }).boundingBox();
  const handle = await suggestion.getByText("@builder", { exact: true }).boundingBox();
  expect(model!.x).toBeGreaterThan(handle!.x);
  expect(Math.abs(model!.y - handle!.y)).toBeLessThan(4);
  await page.getByRole("listbox", { name: "Mention suggestions" }).screenshot({ path: testInfo.outputPath("channels-mention-popup.png") });
  await composer.press("Escape");
  await sidebar.getByRole("button", { name: "Open actions for Builder Agent", exact: true }).click();
  await openParticipantSection(page, "Inspect");
  await page.getByRole("menuitem", { name: "Details", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Details for Builder Agent", exact: true });
  await expect(details.getByRole("region", { name: "Model and effort" })).toContainText("openai/gpt-observed");
  await expect(details.getByRole("region", { name: "Model and effort" })).toContainText("openai/gpt-launch");
  await expect(details.getByRole("region", { name: "Model and effort" })).toContainText("Extra high");
  await page.screenshot({ path: testInfo.outputPath("channels-agent-profile-details.png") });
  await details.getByRole("button", { name: "Close participant details" }).click();
  expect(reads).toBe(1);
  await page.goto(`/app/workspaces/${workspace.id}/agents`);
  const table = page.getByRole("table", { name: "Agents", exact: true });
  await expect(table.getByRole("columnheader", { name: "Model", exact: true })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: "Builder Agent" })).toContainText("gpt-launch");
  await expect(table.getByRole("row").filter({ hasText: "Builder Agent" })).toContainText("Extra high");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await table.evaluate(node => node.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("channels-agent-profile-table.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  await table.getByRole("button", { name: "Agent actions for Builder Agent", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(page.getByText("Private launch profile", { exact: true })).toBeVisible();
  await expect(page.locator("dt").filter({ hasText: /^Model$/ })).toBeVisible();
  await expect(page.locator("dt").filter({ hasText: /^Effort$/ })).toBeVisible();
  await expect(page.locator("summary").filter({ hasText: /^Conversations \(/ })).toBeVisible();
  await expect(page.locator("[data-configured]")).toHaveCount(0);
  // Missing launch details must not be presented as resolved adapter defaults.
  await expect(page.locator("dl").first()).toContainText("Unavailable");
  await page.unroute(`**/local/workspaces/${workspace.id}/config`);
  await page.reload();
  await expect(page.getByText("Private launch profile", { exact: true })).toBeVisible();
  await expect(page.locator("dl").first()).toContainText("Adapter default");
  await expect(page.getByText("Saved launch configuration could not be loaded.", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("channels-agent-profile-editor.png") });
});
