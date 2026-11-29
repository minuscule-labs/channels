import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixtureBase = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
const headers = { authorization: "Bearer browser-fixture-service-token" };
test.use({ extraHTTPHeaders: {} });

async function setup(page: Page, request: APIRequestContext, slug: string) {
  const { workspaces } = await (await request.get(`${api}/workspaces`, { headers })).json();
  const original = workspaces.find((w: { name: string }) => w.name === "Browser Test");
  const { members } = await (await request.get(`${api}/workspaces/${original.id}/members`, { headers })).json();
  const owner = members.find((m: { mentionHandle: string }) => m.mentionHandle === "david");
  const { workspace } = await (await request.post(`${api}/workspaces`, { headers, data: { slug, name: slug } })).json();
  await request.post(`${api}/workspaces/${workspace.id}/members`, { headers, data: { identityId: owner.identityId, mentionHandle: "david", accessRole: "owner" } });
  const { identity: tester } = await (await request.post(`${api}/identities`, { headers, data: { type: "agent", displayName: "Tester" } })).json();
  await request.post(`${api}/workspaces/${workspace.id}/members`, { headers, data: { identityId: tester.id, mentionHandle: "tester" } });
  const { conversation } = await (await request.post(`${api}/conversations`, { headers, data: { workspaceId: workspace.id, name: "Feature work", participantIds: [owner.identityId, tester.id] } })).json();
  const { message: root } = await (await request.post(`${api}/conversations/${conversation.id}/messages`, { headers, data: { participantId: owner.identityId, body: "Main feature request", to: [] } })).json();
  const { thread } = await (await request.post(`${api}/conversations/${conversation.id}/threads`, { headers, data: { actorIdentityId: owner.identityId, rootMessageId: root.id } })).json();
  await request.post(`${api}/conversations/${thread.id}/messages`, { headers, data: { participantId: tester.id, body: "Selected test result", to: [] } });
  await request.post(`${api}/conversations/${thread.id}/messages`, { headers, data: { participantId: tester.id, body: "UNRELATED_CHILD_DISCUSSION", to: [] } });
  const destination = `/app/workspaces/${workspace.id}/conversations/${conversation.id}?threadId=${thread.id}`;
  const { launchUrl } = await (await request.get(`${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
  const panel = page.getByRole("dialog", { name: "Thread", exact: true });
  await expect(panel.getByText("Selected test result", { exact: true })).toBeVisible();
  return { workspace, conversation, thread, panel };
}

test("manual thread report reviews a message, posts only the edited summary and returns to main", async ({ page, request }, info) => {
  const f = await setup(page, request, "thread-report-review");
  await expect(f.panel.getByRole("button",{name:"Report to main",exact:true})).toHaveCount(0);
  let posts = 0; page.on("request", request => { if (request.method() === "POST" && request.url().endsWith(`/conversations/${f.thread.id}/reports`)) posts++; });
  const actions = f.panel.getByRole("button", { name: "Open actions for message 1", exact: true });
  await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
  await actions.click();await page.getByRole("menuitem",{name:"Copy thread link",exact:true}).click();
  await expect(f.panel.getByRole("status").filter({hasText:"Thread link copied."})).toBeVisible();
  const link=await page.evaluate(()=>navigator.clipboard.readText());
  expect(new URL(link).pathname).toBe(`/app/workspaces/${f.workspace.id}/conversations/${f.conversation.id}`);
  expect(new URL(link).searchParams.get("threadId")).toBe(f.thread.id);
  await actions.click();await page.screenshot({path:info.outputPath("thread-actions.png")});
  await page.getByRole("menuitem", { name: "Report to main", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report to main", exact: true });
  await expect(report.getByRole("textbox", { name: "Report", exact: true })).toHaveValue("Selected test result");
  expect(posts).toBe(0);
  await report.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(actions).toBeFocused();
  await actions.click(); await page.getByRole("menuitem", { name: "Report to main", exact: true }).click();
  await report.getByRole("textbox", { name: "Report", exact: true }).fill("@tester Focused checks passed; continue with the feature.");
  await report.getByRole("button", { name: "Post to main", exact: true }).click();
  await expect(report.getByRole("status")).toContainText("Report posted");
  await report.getByRole("button", { name: "View main", exact: true }).click();
  await expect(f.panel).toHaveCount(0);
  await expect(page.getByText("@tester Focused checks passed; continue with the feature.", { exact: true })).toBeVisible();
  const { messages } = await (await request.get(`${api}/conversations/${f.conversation.id}/messages`, { headers })).json();
  expect(messages).toHaveLength(2); expect(messages[1].body).toContain(`threadId=${f.thread.id}&threadMessage=1`);
  expect(messages[1].body).not.toContain("UNRELATED_CHILD_DISCUSSION");
  await page.reload(); await expect(page.getByRole("link", { name: "View thread", exact: true })).toBeVisible();
  expect(posts).toBe(1);
});

test("manual report recovers an unknown committed response with the original payload after reload", async ({ page, request }) => {
  const f = await setup(page, request, "thread-report-retry");
  const body = "Result retained across a lost response.\n\n```text\nUnclosed log excerpt";
  let loseResponse = true;
  await page.route(`**/conversations/${f.thread.id}/reports`, async route => {
    if (loseResponse) {
      loseResponse = false;
      const target = new URL(route.request().url()); target.hostname = "127.0.0.1";
      const result = await route.fetch({ url: target.href, headers: { ...route.request().headers(), host: target.host, origin: target.origin } });
      expect(result.status()).toBe(200); await route.abort("failed");
    }
    else await route.continue();
  });
  await f.panel.getByRole("button", { name: "Open actions for message 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Report to main", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report to main", exact: true });
  await report.getByRole("textbox", { name: "Report", exact: true }).fill(body);
  await report.getByRole("button", { name: "Post to main", exact: true }).click();
  await expect(report.getByRole("alert")).toContainText("outcome couldn’t be confirmed");
  await expect(report.getByRole("textbox", { name: "Report", exact: true })).toBeDisabled();
  await page.reload();
  await f.panel.getByRole("button", { name: "Open actions for message 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Report to main", exact: true }).click();
  await expect(report.getByRole("textbox", { name: "Report", exact: true })).toHaveValue(body);
  await report.getByRole("button", { name: "Retry original report", exact: true }).click();
  await expect(report.getByRole("status")).toContainText("Report posted");
  await report.getByRole("button", { name: "View main", exact: true }).click();
  await expect(page.getByRole("link", { name: "View thread", exact: true })).toBeVisible();
  const { messages } = await (await request.get(`${api}/conversations/${f.conversation.id}/messages`, { headers })).json();
  expect(messages).toHaveLength(2);
});
