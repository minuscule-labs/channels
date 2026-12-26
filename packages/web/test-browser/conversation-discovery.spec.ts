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

test("navigation unread synchronization reports initial failure, stale refresh and Retry without reading messages", async ({ page, request }) => {
  const f = await setup(request, "Unread recovery");
  let releaseFailedRetry: (() => void) | undefined;
  try {
    const background = await f.makeConversation("Unread recovery background");
    await f.post(background.id, "First unread message");
    const empty = await f.makeConversation("Empty active conversation");
    let failInbox = true;
    let failedInboxRequests = 0;
    let heldFailure: Promise<void> | undefined;
    await page.route("**/identities/me/inbox", async route => {
      if (!failInbox) return route.continue();
      failedInboxRequests++;
      if (heldFailure) await heldFailure;
      return route.fulfill({ status: 503, json: { error: "Inbox unavailable" } });
    });
    const readRequests: string[] = [];
    page.on("request", event => {
      if (event.method() === "POST" && /\/conversations\/[^/]+\/read$/.test(new URL(event.url()).pathname)) readRequests.push(event.url());
    });
    await page.goto(await f.launch(`/app/workspaces/${f.workspace.id}/conversations/${empty.id}`));
    const navigation = page.getByRole("navigation", { name: "Workspaces and Conversations", exact: true });
    const status = navigation.getByRole("status", { name: "Unread synchronization", exact: true });
    const backgroundLink = navigation.getByRole("link").filter({ hasText: background.name });
    await expect(status).toContainText("Unread counts unavailable.");
    await expect(backgroundLink.getByLabel(/unread message/)).toHaveCount(0);
    // Observe the initial ready refresh failing before testing explicit Retry.
    // Later inbox hints can disable Retry between assertions and activation;
    // click waits for actionability instead of dropping Enter on a disabled button.
    await expect.poll(() => failedInboxRequests).toBeGreaterThanOrEqual(2);
    await expect(status.getByRole("button", { name: "Retry unread counts", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Minimize sidebar" }).click();
    failInbox = false;
    await status.getByRole("button", { name: "Retry unread counts", exact: true }).click();
    await expect(status).toHaveCount(0);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(backgroundLink.getByLabel(/1 unread message/)).toBeVisible();
    failInbox = true;
    // A live inbox hint exercises a real background refresh rather than reload,
    // so the previous successful snapshot must remain visible but marked stale.
    await f.post(background.id, "Second unread message");
    await expect(status).toContainText("Unread counts may be outdated.");
    await expect(backgroundLink.getByLabel(/1 unread message/)).toBeVisible();
    await expect(status.getByRole("button", { name: "Retry unread counts", exact: true })).toBeEnabled();
    // Hold the failed retry long enough to observe its busy state. Otherwise
    // the next enabled assertion can pass before this request even starts,
    // and another activation can otherwise reach a newly disabled button in CI.
    heldFailure = new Promise<void>(resolve => { releaseFailedRetry = resolve; });
    const failedRetry = page.waitForResponse(response => new URL(response.url()).pathname === "/identities/me/inbox" && response.status() === 503);
    await status.getByRole("button", { name: "Retry unread counts", exact: true }).click();
    await expect(status.getByRole("button", { name: "Retry unread counts", exact: true })).toBeDisabled();
    releaseFailedRetry!(); heldFailure = undefined;
    await failedRetry;
    await expect(status.getByRole("button", { name: "Retry unread counts", exact: true })).toBeEnabled();
    await expect(status).toContainText("Unread counts may be outdated.");
    failInbox = false;
    await status.getByRole("button", { name: "Retry unread counts", exact: true }).click();
    await expect(status).toHaveCount(0);
    await expect(backgroundLink.getByLabel(/2 unread messages/)).toBeVisible();
    expect(readRequests).toEqual([]);
    const response = await request.get(`${api}/identities/me/inbox`, { headers: { "x-minu-actor-id": f.human.id } });
    expect(response.ok()).toBe(true);
    const { summaries } = await response.json();
    expect(summaries.find((summary: { conversationId: string }) => summary.conversationId === background.id).count).toBe(2);
  } finally {
    releaseFailedRetry?.();
    // Fixture identities are shared across files; do not leak actor-wide unread totals.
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

test("navigation unread badge explains independent parent and thread counts", async ({ page, request }) => {
  const f = await setup(request, "Unread breakdown");
  const parent = await f.makeConversation("Unread breakdown parent");
  const root = await f.post(parent.id, "Root", f.human.id);
  const threadResponse = await request.post(`${api}/conversations/${parent.id}/threads`, { data: { actorIdentityId: f.human.id, rootMessageId: root.id } });
  expect(threadResponse.ok()).toBe(true);
  const { thread } = await threadResponse.json();
  await f.post(parent.id, "Unread parent message");
  await f.post(thread.id, "Unread thread reply one");
  await f.post(thread.id, "Unread thread reply two");
  const other = await f.makeConversation("Open elsewhere");
  await page.goto(await f.launch(`/app/workspaces/${f.workspace.id}/conversations/${other.id}`));
  const parentLink = page.getByRole("link").filter({ hasText: parent.name });
  const badge = parentLink.getByLabel("3 unread messages; 1 parent message, 2 thread replies", { exact: true });
  await expect(badge).toHaveText("3");
  await expect(badge).toHaveAttribute("title", "3 unread messages; 1 parent message, 2 thread replies");
  await parentLink.click();
  // Reading the parent must not implicitly mark either thread reply read.
  await expect(parentLink.getByLabel("2 unread messages; 0 parent messages, 2 thread replies", { exact: true })).toHaveText("2");
  await page.getByRole("button", { name: "Open thread for message 1", exact: true }).click();
  const panel = page.getByRole("region", { name: "Thread", exact: true });
  await expect(panel).toBeVisible();
  await expect(parentLink.getByLabel(/unread message/)).toHaveCount(0);
  // While the thread owns the read pane, a new parent message stays unread.
  await f.post(parent.id, "New parent message while reading the thread");
  await expect(parentLink.getByLabel("1 unread message; 1 parent message, 0 thread replies", { exact: true })).toHaveText("1");
  await panel.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(parentLink.getByLabel(/unread message/)).toHaveCount(0);
});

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
    const button = page.getByRole("button", { name: "Open thread for message 1", exact: true });
    await expect(button.getByLabel("102 unread replies", { exact: true })).toBeVisible();
    expect(childReads).toEqual([]);
    await f.post(thread.id, "Latest child activity", f.human.id);
    await expect.poll(names).toEqual(["Older conversation102", "Newer conversation"]);
    await expect(page.getByRole("region", { name: "Unfiled Conversations", exact: true }).getByRole("link")).toContainText("Unfiled conversation");
    // Viewing a child consumes only its read cursor; own latest messages do not add unread.
    await page.getByRole("button", { name: "Open thread for message 1", exact: true }).click();
    const panel = page.getByRole("region", { name: "Thread", exact: true });
    await expect(panel).toBeVisible();
    await expect(page.getByRole("button", { name: "Open thread for message 1", exact: true }).getByLabel(/unread repl/)).toHaveCount(0);
    await panel.getByRole("button", { name: "Close thread", exact: true }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Open thread for message 1", exact: true }).getByLabel(/unread repl/)).toHaveCount(0);
    await expect.poll(names).toEqual(["Older conversation", "Newer conversation"]);
    await f.post(thread.id, "Unread after reload");
    const fresh = page.getByRole("button", { name: "Open thread for message 1", exact: true });
    await expect(fresh.getByLabel("1 unread reply", { exact: true })).toBeVisible();
    await page.route("**/identities/me/inbox", route => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Unavailable"}' }));
    await page.reload();
    await expect(page.getByRole("navigation", { name: "Workspaces and Conversations", exact: true }).getByText("Unread counts unavailable.", { exact: true })).toBeVisible();
    await expect(fresh.getByLabel(/unread repl/)).toHaveCount(0);
    await page.unroute("**/identities/me/inbox");
    // Navigation Retry is covered above. Reload deterministically reconciles
    // this thread fallback without racing an automatic inbox recovery.
    await page.reload();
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
