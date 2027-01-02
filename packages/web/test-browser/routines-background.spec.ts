import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { expect, test } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
const headers = { authorization: "Bearer browser-fixture-service-token" };
test.use({ extraHTTPHeaders: {}, timezoneId: "UTC", locale: "en-US" });

async function open(page: import("@playwright/test").Page, request: import("@playwright/test").APIRequestContext, participating = true) {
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
    workspaceId: workspace.id, name: "Release progress", actorIdentityId: owner, participantIds: participating ? [owner, agent.id] : [owner],
  } })).json();
  const destination = `/app/workspaces/${workspace.id}/settings/routines`;
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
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
  await editor.getByLabel("Name", { exact: true }).fill("Background release monitor");
  await editor.getByRole("textbox", { name: "Instructions", exact: true }).fill("Report new release blockers. Stop once the team confirms the release shipped.");
  await expect(editor.getByRole("combobox", { name: "Mode" })).toHaveCount(0);
  await expect(editor.getByRole("switch")).toHaveCount(1);
  await expect(editor.getByRole("button", { name: "Create routine", exact: true })).toBeEnabled();
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("background-editor.png") });
  await editor.getByRole("switch", { name: "Schedule" }).click();
  await editor.getByRole("button", { name: "Create routine", exact: true }).click();
  const row = page.getByRole("article", { name: "Background release monitor", exact: true });
  await expect(row).toContainText("No runs yet");
  await row.getByRole("button", { name: "Run now", exact: true }).click();
  await expect(row).toContainText(/Last run .* · No update/);
  expect((await messages()).map((m: { id: string; body: string }) => [m.id, m.body]))
    .toEqual(before.map((m: { id: string; body: string }) => [m.id, m.body]));
  await row.getByRole("link", { name: "View runs", exact: true }).click();
  await expect(page.getByRole("table", { name: "Recent runs" })).toContainText("No update");
  await page.screenshot({ path: test.info().outputPath("background-quiet-history.png") });
  await page.getByRole("link", { name: "Your routines", exact: true }).click();
  await row.getByRole("button", { name: "Run now", exact: true }).click();
  await row.getByRole("link", { name: "View runs" }).click();
  await expect(page.getByRole("cell", { name: "No update" })).toHaveCount(2);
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
  const historyUrl = page.url();
  const reportRow = page.getByRole("row").filter({ hasText: "Update posted" });
  await reportRow.locator("summary").click();
  await reportRow.getByRole("link", { name: "Open report" }).click();
  await expect(page).toHaveURL(/#message-\d+$/);
  const activity = page.getByRole("note", { name: "Routine activity" });
  const indicator = page.getByRole("link", { name: conversation.name, exact: true }).getByTitle("Routine attached");
  await expect(indicator).toBeVisible();
  await expect(activity).toContainText("2 checks · No updates");
  await expect(page.getByText(summary, { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("quiet-collapsed.png") });
  await activity.getByText(/2 checks/).click();
  await expect(activity.getByText("Builder Agent", { exact: true })).toBeVisible();
  await activity.locator("summary").nth(1).click();
  await expect(activity.getByText(/Report new release blockers/).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("quiet-expanded.png") });
  expect(await messages()).toEqual(after);
  await page.goto(historyUrl);
  await page.getByRole("link", { name: "Your routines", exact: true }).click();
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Delete routine", exact: true }).click();
  await page.getByRole("button", { name: "Confirm deletion", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.goto(conversationBrowserPath(workspace.id, conversation.id));
  await expect(page.getByText(summary, { exact: false }).first()).toBeVisible();
  await expect(indicator).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("background-visible-report.png") });
  await request.post(`${fixture}/routine-check`);
});

test("a workspace agent joins an existing conversation only on save and runs without manual startup", async ({ page, request }) => {
  const { workspace, conversation, agent } = await open(page, request, false);
  await page.route(`**/local/workspaces/${workspace.id}/config`, route => route.fulfill({ json: {
    agents: [{ identityId: agent.id, configured: true, model: { provider: "openai", id: "gpt-5.6-sol" }, reasoningLevel: "high" }],
  } }));
  const roster = async () => (await (await request.get(`${api}/conversations/${conversation.id}`, { headers })).json()).conversation.participants;
  await page.getByRole("button", { name: "Create routine", exact: true }).click();
  const editor = page.getByRole("dialog");
  const destination = editor.getByRole("combobox", { name: "Conversation", exact: true });
  await destination.fill(conversation.name);
  await destination.press("Enter");
  await editor.getByRole("combobox", { name: "Agent", exact: true }).click();
  const option = editor.getByRole("option", { name: /Builder Agent/ });
  await expect(option).toContainText("Launch: gpt-5.6-sol · High effort");
  await option.click();
  await editor.getByLabel("Name", { exact: true }).fill("Release checks");
  await editor.getByRole("textbox", { name: "Instructions", exact: true }).fill("Report new blockers.");
  await expect(editor.getByText(/with access to its history/)).toBeVisible();
  expect(await roster()).toHaveLength(1);
  const save = editor.getByRole("button", { name: "Add agent and create" });
  await expect(save).toBeInViewport({ ratio: 1 });
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("routine-add-agent.png") });
  await save.click();
  const row = page.getByRole("article", { name: "Release checks" });
  await row.getByRole("button", { name: "Run now" }).click();
  await expect(row).toContainText(/Last run .* · No update/);
  // Reproduce repeated unavailable checks without waiting for the scheduler.
  const historyPath = `/local/workspaces/${workspace.id}/routines/runs?conversationId=${conversation.id}`;
  const [run] = await page.evaluate(async path => (await fetch(path)).json(), historyPath);
  const skips = [3, 2, 1].map(i => ({ ...run, id: run.id + i, outcome: "agent_unavailable",
    observedAtMs: run.observedAtMs + i * 600_000, dueAtMs: run.observedAtMs + i * 600_000, durationMs: null }));
  await page.route(`**${historyPath}`, route => route.fulfill({ json: [...skips, run] }));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(conversationBrowserPath(workspace.id, conversation.id));
  const activity = page.getByRole("note", { name: "Routine activity" });
  await expect(activity).toHaveCount(2);
  await expect(page.getByTitle("Routine attached")).toBeVisible();
  await expect(activity.first()).toContainText("No update");
  await activity.getByText(/3 checks skipped · Agent unavailable/).click();
  await expect(activity.last().getByText(/Scheduled/)).toHaveCount(3);
  await page.screenshot({ animations: "disabled", path: test.info().outputPath("routine-skips.png") });
  expect((await roster()).map((p: { id: string }) => p.id).sort()).toEqual([conversation.participants[0].id, agent.id].sort());
});
