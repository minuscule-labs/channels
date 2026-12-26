import { canonicalBrowserPath } from "@minu/channels-core/browser-urls";
import type { ConversationMetadata, ConversationThread } from "@minu/channels-core/types";
import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
const panel = (page: Page) => page.getByRole("region", { name: "Thread", exact: true });
const rootActions = (page: Page, channel: ConversationMetadata) => page.getByRole("tabpanel", { name: channel.name, exact: true })
  .getByRole("button", { name: "Open actions for message 1", exact: true });

async function json<T>(response: Promise<APIResponse>): Promise<T> {
  const result = await response;
  expect(result.ok(), `${result.status()} ${result.url()}`).toBe(true);
  return await result.json() as T;
}

async function setup(request: APIRequestContext, page: Page) {
  const { workspaces } = await json<{ workspaces: Array<{ id: string; name: string }> }>(request.get(`${api}/workspaces`));
  const workspace = workspaces.find(({ name }) => name === "Browser Test")!;
  const { conversations } = await json<{ conversations: ConversationMetadata[] }>(request.get(`${api}/workspaces/${workspace.id}/conversations`));
  const primary = conversations.find(({ name }) => name === "browser-collaboration")!;
  const owner = primary.participants.find(({ type }) => type === "human")!;
  const agent = primary.participants.find(({ type }) => type === "agent")!;
  const channels: ConversationMetadata[] = [];
  for (const name of ["thread-memory-a", "thread-memory-b"]) {
    const { conversation } = await json<{ conversation: ConversationMetadata }>(request.post(`${api}/conversations`, { data: {
      workspaceId: workspace.id, name, participantIds: [owner.id, agent.id],
    } }));
    await json(request.post(`${api}/conversations/${conversation.id}/messages`, { data: {
      participantId: agent.id, body: `ROOT_${name}`,
    } }));
    channels.push(conversation);
  }
  const [a, b] = channels as [ConversationMetadata, ConversationMetadata];
  const path = (channel: ConversationMetadata) => canonicalBrowserPath(`/app/workspaces/${workspace.id}/conversations/${channel.id}`);
  const destination = path(a);
  const { launchUrl } = await json<{ launchUrl: string }>(request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`));
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.getByLabel("Live updates live").first()).toBeVisible();
  return {
    a, b, owner, path,
    async navigate(channel: ConversationMetadata) {
      await page.locator(`a[href="${path(channel)}"]:visible`).first().click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(path(channel));
      await expect(page.getByRole("heading", { name: `${channel.name}`, exact: true })).toBeVisible();
    },
    async open(channel: ConversationMetadata) {
      await rootActions(page, channel).click();
      await page.getByRole("menuitem", { name: /^(Start|Open) thread$/ }).click();
      await expect(panel(page).getByRole("heading", { name: `ROOT_${channel.name}`, level: 1, exact: true })).toBeVisible();
      const { threads } = await json<{ threads: ConversationThread[] }>(request.get(`${api}/conversations/${channel.id}/threads`));
      return threads[0]!;
    },
  };
}

test("sidebar selects each conversation, preserving independent thread tabs and drafts through reload", async ({ page, request }) => {
  const startsOrSends: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/(start|messages)$/.test(new URL(request.url()).pathname)) startsOrSends.push(request.url());
  });
  const f = await setup(request, page);
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const divider = page.getByRole("separator", { name: "Resize conversation panes" });
  const reply = panel(page).getByRole("combobox", { name: "Thread reply", exact: true });
  const a = await f.open(f.a);
  await reply.fill("REMEMBERED_A_DRAFT");
  await divider.press("ArrowRight");
  const width = await divider.getAttribute("aria-valuenow");
  await f.navigate(f.b);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(tab(f.a.name)).toHaveCount(0);
  const b = await f.open(f.b);
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await reply.fill("REMEMBERED_B_DRAFT");
  await f.navigate(f.a);
  await expect(page).toHaveURL(new RegExp(a.id));
  await expect(divider).toHaveAttribute("aria-valuenow", width!);
  await expect(tab(f.a.name)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(reply).toHaveValue("REMEMBERED_A_DRAFT");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(b.id));
  await expect(reply).toHaveValue("REMEMBERED_B_DRAFT");
  await page.goForward();
  await expect(reply).toHaveValue("REMEMBERED_A_DRAFT");
  await page.reload();
  await expect(reply).toHaveValue("REMEMBERED_A_DRAFT");
  await panel(page).getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(tab("ROOT_thread-memory-a")).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(1);
  await f.navigate(f.b);
  await expect(reply).toHaveValue("REMEMBERED_B_DRAFT");
  await reply.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(rootActions(page, f.b)).toBeFocused();
  await expect(tab(f.b.name)).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(page.getByRole("tab")).toHaveCount(1);
  expect(startsOrSends).toEqual([]);
});

test("thread links reject a different parent and recover after a failed list request", async ({ page, request }) => {
  const f = await setup(request, page);
  const a = await f.open(f.a);
  await f.navigate(f.b);
  const b = await f.open(f.b);
  await page.goto(f.path(f.a) + "?threadId=" + b.id);
  await expect(page.getByText("Thread is unavailable.", { exact: true })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  const pattern = `**/conversations/${f.a.id}/threads`;
  await page.route(pattern, route => route.fulfill({ status: 503, json: { error: "Temporary failure" } }));
  await page.goto(f.path(f.a) + "?threadTabId=" + a.id);
  await expect(page.getByRole("button", { name: "Retry threads", exact: true })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await page.unroute(pattern);
  await page.getByRole("button", { name: "Retry threads", exact: true }).click();
  await expect(panel(page).getByRole("heading", { name: "ROOT_thread-memory-a", level: 1, exact: true })).toBeVisible();
});
