import { expect, test } from "@playwright/test";
import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import type { ConversationMetadata } from "@minu/channels-core/types";

const core = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

test("sidebar shows background and thread work, clears idle/unavailable status, and respects reduced motion", async ({ page, request }, info) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const json = async (response: ReturnType<typeof request.get>) => { const result = await response; expect(result.ok()).toBe(true); return result.json(); };
  const { identities } = await json(request.get(`${core}/identities`));
  const owner = identities.find((item: { displayName: string }) => item.displayName === "David Kennedy");
  const agent = identities.find((item: { displayName: string }) => item.displayName === "Builder Agent");
  const { workspace } = await json(request.post(`${core}/workspaces`, { data: { name: "Sidebar activity", slug: "sidebar-activity-fixture" } }));
  for (const [index, identity] of [owner, agent].entries()) await json(request.post(`${core}/workspaces/${workspace.id}/members`, {
    data: { identityId: identity.id, mentionHandle: `person${index}`, accessRole: index === 0 ? "owner" : "member" },
  }));
  const create = async (name: string): Promise<ConversationMetadata> => (await json(request.post(`${core}/conversations`, {
    data: { name, workspaceId: workspace.id, actorIdentityId: owner.id, participantIds: [owner.id, agent.id] },
  }))).conversation;
  const primary = await create("Working chat"), alternate = await create("Other chat");
  const { message } = await json(request.post(`${core}/conversations/${primary.id}/messages`, { data: { participantId: owner.id, body: "Review the design", to: [] } }));
  const created = await request.post(`${core}/conversations/${primary.id}/threads`, { data: { actorIdentityId: owner.id, rootMessageId: message.id } });
  expect(created.ok()).toBe(true);
  const { thread } = await created.json();
  const destination = conversationBrowserPath(workspace.id, alternate.id);
  await request.post(`${fixture}/agent-activity?phase=idle`);
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  const row = page.getByRole("link", { name: /^Working chat(?:\s|$)/ }).first();
  const spinner = row.locator("[data-working-indicator]");
  await expect(row).toBeVisible();
  await expect(spinner).toHaveCount(0);
  try {
    await request.post(`${fixture}/agent-activity?phase=using_tools&conversationId=${encodeURIComponent(primary.id)}`);
    await expect(spinner).toBeVisible({ timeout: 8_000 });
    await expect(row).toHaveAccessibleName(primary.name);
    await expect(row).toHaveAccessibleDescription("Agents working in this conversation or its threads");
    await expect(page.getByRole("link", { name: /^Other chat(?:\s|$)/ }).first().locator("[data-working-indicator]")).toHaveCount(0);
    expect((await spinner.boundingBox())!.width).toBe(14);
    await page.screenshot({ path: info.outputPath("sidebar-working.png") });
    await request.post(`${fixture}/agent-activity?phase=idle`);
    await expect(spinner).toHaveCount(0, { timeout: 8_000 });
    await request.post(`${fixture}/agent-activity?phase=running&conversationId=${encodeURIComponent(thread.id)}`);
    await page.reload();
    await expect(spinner).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(spinner.locator("svg")).toHaveCSS("animation-name", "none");
    await page.route(`**/local/workspaces/${workspace.id}/activity`, route => route.fulfill({ status: 503, json: { error: "Fixture status unavailable" } }));
    await expect(spinner).toHaveCount(0, { timeout: 8_000 });
    await expect(page.getByRole("heading", { name: alternate.name, exact: true })).toBeVisible();
  } finally { await request.post(`${fixture}/agent-activity?phase=idle`); }
});
