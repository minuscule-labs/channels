import { expect, test, type APIRequestContext } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

async function setup(request: APIRequestContext, name: string) {
  const { identities } = await (await request.get(`${api}/identities`)).json();
  const human = identities.find((item: any) => item.displayName === "David Kennedy");
  const other = identities.find((item: any) => item.displayName === "Workspace Member");
  const agent = identities.find((item: any) => item.displayName === "Builder Agent");
  const { workspace } = await (await request.post(`${api}/workspaces`, { data: { name, slug: `discovery-${Date.now()}` } })).json();
  for (const [index, person] of [human, other, agent].entries()) {
    expect((await request.post(`${api}/workspaces/${workspace.id}/members`, { data: {
      identityId: person.id, mentionHandle: `person${index}`, accessRole: person.type === "human" ? "owner" : "member",
    } })).ok()).toBe(true);
  }
  const makeConversation = async (name: string, folderId?: string) => {
    const response = await request.post(`${api}/conversations`, { data: { workspaceId: workspace.id, actorIdentityId: human.id, name, folderId, participantIds: [human.id, other.id, agent.id] } });
    expect(response.ok()).toBe(true);
    return (await response.json()).conversation;
  };
  const post = async (id: string, body: string, author = other.id) => {
    const response = await request.post(`${api}/conversations/${id}/messages`, { data: { participantId: author, body, to: [] } });
    expect(response.ok()).toBe(true);
    return (await response.json()).message;
  };
  const launch = async (destination: string) => (await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json()).launchUrl;
  return { workspace, human, other, agent, post, makeConversation, launch };
}

test("thread unread counts and parent recency update from inbox without reading child history", async ({ page, request }) => {
  const f = await setup(request, "Thread discovery");
  try {
    const folderResponse = await request.post(`${api}/workspaces/${f.workspace.id}/folders`, { data: { actorIdentityId: f.human.id, name: "Projects" } });
    expect(folderResponse.ok()).toBe(true);
    const { folder } = await folderResponse.json();
    const older = await f.makeConversation("Older conversation", folder.id);
    const root = await f.post(older.id, "Discover this thread", f.human.id);
    const { thread } = await (await request.post(`${api}/conversations/${older.id}/threads`, { data: { actorIdentityId: f.human.id, rootMessageId: root.id } })).json();
    for (let index = 0; index < 102; index++) await f.post(thread.id, `Unread reply ${index}`);
    const newer = await f.makeConversation("Newer conversation", folder.id);
    await f.post(newer.id, "Newer parent activity", f.human.id);
    const unfiled = await f.makeConversation("Unfiled conversation");
    await f.post(unfiled.id, "Latest unfiled activity", f.human.id);
    const path = `/app/workspaces/${f.workspace.id}/conversations/${older.id}`;
    const childReads: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST" && new URL(request.url()).pathname === `/conversations/${thread.id}/read`) childReads.push(request.url());
    });
    await page.goto(await f.launch(path));
    const projects = page.getByRole("region", { name: "Folder Projects", exact: true });
    const names = () => projects.getByRole("link").allTextContents();
    await expect.poll(names).toEqual(["Newer conversation", "Older conversation102"]);
    const button = page.getByRole("button", { name: "Open thread for message 1: 102 replies", exact: true });
    await expect(button.getByLabel("102 unread replies", { exact: true })).toBeVisible();
    expect(childReads).toEqual([]);
    await f.post(thread.id, "Latest child activity", f.human.id);
    await expect.poll(names).toEqual(["Older conversation102", "Newer conversation"]);
    await expect(page.getByRole("region", { name: "Unfiled Conversations", exact: true }).getByRole("link")).toContainText("Unfiled conversation");
    // Viewing a child consumes only its read cursor; own latest messages do not add unread.
    await page.getByRole("button", { name: "Open thread for message 1: 103 replies", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Thread", exact: true });
    await expect(panel).toBeVisible();
    await expect(page.getByRole("button", { name: "Open thread for message 1: 103 replies", exact: true }).getByLabel(/unread repl/)).toHaveCount(0);
    await panel.getByRole("button", { name: "Close thread", exact: true }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Open thread for message 1: 103 replies", exact: true }).getByLabel(/unread repl/)).toHaveCount(0);
    await expect.poll(names).toEqual(["Older conversation", "Newer conversation"]);
    await f.post(thread.id, "Unread after reload");
    const fresh = page.getByRole("button", { name: "Open thread for message 1: 104 replies", exact: true });
    await expect(fresh.getByLabel("1 unread reply", { exact: true })).toBeVisible();
    await page.route("**/identities/me/inbox", route => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Unavailable"}' }));
    await page.reload();
    await expect(page.getByText("Unread counts unavailable.", { exact: true })).toBeVisible();
    await expect(fresh.getByLabel(/unread repl/)).toHaveCount(0);
    await page.unroute("**/identities/me/inbox");
    await page.getByRole("button", { name: "Retry unread counts", exact: true }).click();
    await expect(fresh.getByLabel("1 unread reply", { exact: true })).toBeVisible();
  } finally {
    // Each browser shard shares its fixture across files; leave only this test's scopes read.
    for (const person of [f.human, f.other]) {
      const response = await request.get(`${api}/identities/me/inbox`, { headers: { "x-minu-actor-id": person.id } });
      expect(response.ok()).toBe(true);
      const { summaries } = await response.json();
      for (const summary of summaries.filter((item: { workspaceId: string; latestSequence: number }) => item.workspaceId === f.workspace.id && item.latestSequence > 0)) {
        expect((await request.post(`${api}/conversations/${summary.conversationId}/read`, {
          headers: { "x-minu-actor-id": person.id }, data: { sequence: summary.latestSequence },
        })).ok()).toBe(true);
      }
    }
  }
});
