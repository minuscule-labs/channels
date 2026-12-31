import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { expect, test } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
const headers = { authorization: "Bearer browser-fixture-service-token" };
test.use({ extraHTTPHeaders: {}, timezoneId: "UTC", locale: "en-US" });

async function open(page: import("@playwright/test").Page, request: import("@playwright/test").APIRequestContext) {
  const { workspaces } = await (await request.get(`${api}/workspaces`, { headers })).json();
  const source = workspaces.find((w: { name: string }) => w.name === "Browser Test");
  const { members } = await (await request.get(`${api}/workspaces/${source.id}/members`, { headers })).json();
  const participants = members.filter((m: { mentionHandle: string }) => ["david", "builder"].includes(m.mentionHandle));
  const owner = participants.find((m: { mentionHandle: string }) => m.mentionHandle === "david").identityId;
  const agent = { id: participants.find((m: { mentionHandle: string }) => m.mentionHandle === "builder").identityId };
  const slug = `background-${Date.now()}`;
  const { workspace } = await (await request.post(`${api}/workspaces`, { headers, data: { slug, name: "Background routine checks" } })).json();
  for (const { identityId, mentionHandle, accessRole } of participants) {
    expect((await request.post(`${api}/workspaces/${workspace.id}/members`, { headers, data: { identityId, mentionHandle, accessRole } })).ok()).toBe(true);
  }
  const { conversation } = await (await request.post(`${api}/conversations`, { headers, data: {
    workspaceId: workspace.id, name: "Release progress", actorIdentityId: owner, participantIds: [owner, agent.id],
  } })).json();
  const destination = `/app/workspaces/${workspace.id}/settings/routines`;
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  const started = await page.evaluate(async ({ conversationId, agentId }) =>
    (await fetch(`/local/conversations/${conversationId}/agents/${agentId}/start`, { method: "POST" })).status,
  { conversationId: conversation.id, agentId: agent.id });
  expect(started).toBe(201);
  return { workspace, conversation, agent };
}

test("background editor, quiet history and agent report use the real guarded routine path without chat prompts", async ({ page, request }) => {
  const { workspace, conversation, agent } = await open(page, request);
  const messages = async () => (await (await request.get(`${api}/conversations/${conversation.id}/messages`, { headers })).json()).messages;
  const before = await messages();
  await page.route(`**/local/conversations/${conversation.id}/agent-profiles`, route => route.fulfill({ json: {
    conversationId: conversation.id, agents: [{ identityId: agent.id, capturedAt: new Date().toISOString(),
      running: { model: { status: "verified", provider: "openai", id: "gpt-5.6-sol" }, reasoning: { status: "verified", level: "high" } },
      saved: { model: { provider: "openai", id: "other-model" }, reasoningLevel: "low" } }],
  } }));
  await page.getByRole("button", { name: "Create routine", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Create routine", exact: true });
  await editor.getByRole("combobox", { name: "Conversation", exact: true }).fill(conversation.name);
  await editor.getByRole("combobox", { name: "Conversation", exact: true }).press("Enter");
  await editor.getByRole("combobox", { name: "Agent", exact: true }).click();
  const option = editor.getByRole("option", { name: /Builder Agent/ });
  await expect(option).toContainText("Observed: gpt-5.6-sol · High effort");
  await option.click();
  await editor.getByRole("combobox", { name: "Mode", exact: true }).selectOption("background");
  await editor.getByLabel("Name", { exact: true }).fill("Background release monitor");
  await editor.getByRole("textbox", { name: "Prompt", exact: true }).fill("Report new release blockers. Stop once the team confirms the release shipped.");
  await expect(editor.getByText(/agent can stop the schedule/i)).toBeVisible();
  await expect(editor.getByRole("switch")).toHaveCount(1);
  await expect(editor.getByRole("button", { name: "Create routine", exact: true })).toBeEnabled();
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("background-editor.png") });
  await editor.getByRole("switch", { name: "Schedule" }).click();
  await editor.getByRole("button", { name: "Create routine", exact: true }).click();
  const row = page.getByRole("article", { name: "Background release monitor", exact: true });
  await expect(row).toContainText("Background task");
  await expect(row).toContainText("No runs yet");
  await row.getByRole("button", { name: "Run now", exact: true }).click();
  await expect(row).toContainText(/Last run .* · No update/);
  expect((await messages()).map((m: { id: string; body: string }) => [m.id, m.body]))
    .toEqual(before.map((m: { id: string; body: string }) => [m.id, m.body]));
  await row.getByRole("link", { name: "View runs", exact: true }).click();
  await expect(page.getByRole("table", { name: "Recent runs" })).toContainText("No update");
  await page.screenshot({ path: test.info().outputPath("background-quiet-history.png") });
  await page.getByRole("link", { name: "Your routines", exact: true }).click();
  const summary = "Release blocker: the smoke check needs human approval. @builder";
  await request.post(`${fixture}/routine-check?reply=${encodeURIComponent(summary)}`);
  await row.getByRole("button", { name: "Run now", exact: true }).click();
  await expect(row).toContainText(/Last run .* · Update posted/);
  const after = await messages();
  expect(after.length).toBe(before.length + 1);
  expect(after.at(-1)).toMatchObject({ participantId: agent.id, to: [], body: `Routine · Background release monitor\n\n${summary}` });
  await row.getByRole("link", { name: "View runs", exact: true }).click();
  await expect(page.getByRole("table", { name: "Recent runs" })).toContainText("Update posted");
  await page.screenshot({ path: test.info().outputPath("background-report-history.png") });
  await page.getByRole("link", { name: "Your routines", exact: true }).click();
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Delete routine", exact: true }).click();
  await page.getByRole("button", { name: "Confirm deletion", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.goto(conversationBrowserPath(workspace.id, conversation.id));
  await expect(page.getByText(summary, { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("background-visible-report.png") });
  await request.post(`${fixture}/routine-check`);
});
