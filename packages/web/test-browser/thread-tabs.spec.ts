import { test, expect, type APIRequestContext, type APIResponse, type Page, type Locator } from "@playwright/test";
import type { ConversationThread } from "@minu/channels-core/types";
import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { mockActionRequests } from "./agent-action-fixtures";
import { openParticipantSection } from "./participant-menu";

const core = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

async function headerAction(page: Page, scope: Locator, name: string, label = "Thread actions") {
  const direct = scope.getByRole("button", { name, exact: true });
  if (await direct.isVisible()) { await direct.click(); return; }
  const popup = page.getByRole("dialog", { name: label, exact: true });
  if (!await popup.isVisible()) await scope.getByRole("button", { name: label, exact: true }).click();
  await popup.getByRole("button", { name, exact: true }).click();
}

async function json(response: Promise<APIResponse>) {
  const result = await response;
  expect(result.ok()).toBe(true);
  return result.json();
}

async function studio(request: APIRequestContext, slug: string, withTeam = false) {
  const { identities } = await json(request.get(`${core}/identities`));
  const owner = identities.find((person: any) => person.displayName === "David Kennedy");
  const member = identities.find((person: any) => person.displayName === "Workspace Member");
  const { workspace } = await json(request.post(`${core}/workspaces`, { data: { name: "Design studio", slug } }));
  const team = [owner, member];
  if (withTeam) {
    team.splice(1, 0, identities.find((person: any) => person.displayName === "Builder Agent"));
    for (const displayName of ["Maya Chen", "Leo Grant"]) {
      team.push((await json(request.post(`${core}/identities`, { data: { type: "human", displayName } }))).identity);
    }
  }
  for (const [index, person] of team.entries()) await json(request.post(`${core}/workspaces/${workspace.id}/members`, { data: { identityId: person.id, mentionHandle: `person${index}`, accessRole: person.type === "human" ? "owner" : undefined } }));
  const create = async (name: string) => (await json(request.post(`${core}/conversations`, { data: { workspaceId: workspace.id, name, actorIdentityId: owner.id, participantIds: team.map(person => person.id) } }))).conversation;
  const post = async (id: string, body: string, participantId = member.id) => (await json(request.post(`${core}/conversations/${id}/messages`, { data: { participantId, body, to: [] } }))).message;
  return { workspace, owner, create, post };
}

test("workspace tabs fill the view, split on thread opens and preserve drafts, scroll, pins and unread state", async ({ page, request }, info) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1500, height: 900 });
  const { workspace, owner, create, post } = await studio(request, "thread-tabs-fixture", true);
  const a = await create("Product design"), b = await create("Engineering");
  const roots = [await post(a.id, "Design review", owner.id), await post(a.id, "Build verification", owner.id)];
  const threads: ConversationThread[] = [];
  for (const root of roots) threads.push((await json(request.post(`${core}/conversations/${a.id}/threads`, { data: { actorIdentityId: owner.id, rootMessageId: root.id } }))).thread);
  for (let i = 0; i < 14; i++) await post(threads[0].id, `Review note ${i}\n${"Detailed design context.\n".repeat(7)}`);
  await post(threads[1].id, "The latest build is ready for review. I checked the desktop layout and the navigation drawer.");
  await post(threads[1].id, "Thanks. Can you check the keyboard shortcuts with two conversations open?", owner.id);
  await post(threads[1].id, "Both panes keep their own draft. The arrow keys move between tabs, and Enter resets the divider.");
  await post(a.id, "The new navigation is ready to try. Please leave feedback in the design review thread.");
  await post(a.id, "I’ll check the phone layout and post screenshots here.", owner.id);
  await post(b.id, "OTHER_PARENT_UNREAD");
  // Same identity, different sessions. Starting the parent from the focused
  // thread must never target the thread's session.
  const builder = a.participants.find((p: { type: string }) => p.type === "agent");
  const parentActions = await mockActionRequests(page, a.id, { onSubmit: () => ({ state: "succeeded" }) });
  const threadActions = await mockActionRequests(page, threads[1].id);
  await page.route(`**/local/conversations/${threads[1].id}/agents`, route => route.fulfill({
    json: { protocolVersion: 25, conversationId: threads[1].id, agents: [{
      workspaceId: workspace.id, conversationId: threads[1].id, identityId: builder.id, state: "idle",
      capabilities: { start: false, replace: false, stop: true, steer: false, interrupt: false, reconnect: false },
    }] },
  }));
  const { launchUrl } = await json(request.get(`${fixture}/control-launch?destination=${encodeURIComponent(conversationBrowserPath(workspace.id, a.id))}`));
  await page.goto(launchUrl);
  const pane = page.getByLabel("Conversation work pane");
  const tab = (name: string) => pane.getByRole("tab", { name, exact: true });
  const parent = pane.getByRole("region", { name: "Conversation", exact: true });
  const thread = pane.getByRole("region", { name: "Thread", exact: true });
  const splitter = page.getByRole("separator", { name: "Resize conversation panes", exact: true });
  const width = async (locator: Locator) => Math.round((await locator.boundingBox())!.width);
  const summary = async (id: string) => (await json(request.get(`${core}/identities/me/inbox`, { headers: { "x-minu-actor-id": owner.id } }))).summaries.find((item: any) => item.conversationId === id);
  const draft = thread.getByRole("combobox", { name: "Thread reply", exact: true });
  await expect(tab(a.name)).toHaveAttribute("aria-selected", "true");
  await parent.getByRole("combobox", { name: "Conversation message" }).fill("I’ll share my notes this afternoon.");
  await expect(pane.locator(".work-tabs-header .participant-stack")).toHaveCount(0);
  await expect(parent.locator(".conversation-header time")).toBeVisible();
  await expect(parent.locator(".conversation-header")).toHaveCSS("height", "36px");
  await expect(pane.locator(".work-tabs-header").getByRole("button", { name: /^Threads,/ })).toBeVisible();
  await expect(pane.getByRole("button", { name: "Split view", exact: true })).toHaveText("");
  expect(await width(parent)).toBe(await width(pane));
  const participants = pane.getByRole("button", { name: "Show participants", exact: true });
  await expect(parent.getByRole("button", { name: "Show participants" })).toBeVisible();
  const avatars = participants.locator("[data-participant-avatar]");
  await expect(avatars).toHaveCount(5);
  await expect(avatars.last()).toHaveText("D");
  const faces = await avatars.evaluateAll(nodes => nodes.map(node => {
    const { x, width, height } = node.getBoundingClientRect();
    return { x, width, height };
  }));
  for (const [i, face] of faces.entries()) {
    expect(face.width).toBe(face.height);
    if (i > 0) {
      const step = face.x - faces[i - 1].x;
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(face.width / 2);
    }
  }
  await page.screenshot({ path: info.outputPath("workspace-conversation.png") });
  await parent.getByRole("button", { name: "Open thread for message 1" }).click();
  await expect(tab("Design review")).toHaveAttribute("aria-selected", "true");
  await expect(splitter).toBeVisible();
  await expect(parent).toBeVisible();
  expect((await thread.boundingBox())!.x).toBeGreaterThan((await parent.boundingBox())!.x);
  await expect.poll(async () => (await summary(threads[0].id))?.count ?? 0).toBe(0);
  await draft.fill("Keep the navigation compact.");
  const top = () => thread.getByRole("log").evaluate(element => element.closest<HTMLElement>(".minu-scroll")!.scrollTop);
  await thread.getByRole("log").evaluate(element => { element.closest<HTMLElement>(".minu-scroll")!.scrollTop = 200; });
  await expect.poll(top).toBe(200);
  await headerAction(page, thread, "Pin thread across conversations");
  await thread.getByRole("button", { name: "Go to parent conversation Product design" }).click();
  await expect(parent.locator('[data-message-sequence="1"]')).toBeFocused();
  await parent.getByRole("button", { name: /^Threads,/ }).click();
  await page.getByRole("button", { name: /^Build verification.*repl/ }).click();
  await expect(splitter).toBeVisible();
  await expect(tab("Build verification")).toHaveAttribute("aria-selected", "true");
  await expect(parent.getByRole("combobox", { name: "Conversation message" })).toHaveValue("I’ll share my notes this afternoon.");
  await expect(draft).toBeVisible();
  const before = await width(thread);
  const handle = (await splitter.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 100);
  await page.mouse.down(); await page.mouse.move(handle.x + handle.width / 2 + 80, handle.y + 100, { steps: 5 }); await page.mouse.up();
  await expect.poll(() => width(thread)).toBeLessThan(before - 70);
  await splitter.press("End");
  await expect.poll(() => width(thread)).toBe(359);
  await splitter.press("Home");
  await expect.poll(() => width(parent)).toBe(400);
  const cancelHandle = (await splitter.boundingBox())!;
  await page.mouse.move(cancelHandle.x + 4, cancelHandle.y + 100); await page.mouse.down();
  await page.mouse.move(cancelHandle.x + 54, cancelHandle.y + 100);
  await page.keyboard.press("Escape"); await page.mouse.up();
  await expect.poll(() => width(parent)).toBe(400);
  await splitter.press("Enter");
  await splitter.press("ArrowRight");
  const savedWidth = await width(thread);
  await draft.fill("Looks good. Let’s ship it.");
  await expect(pane.getByRole("tabpanel")).toHaveCount(2);
  await expect(thread.getByRole("button", { name: "Thread actions" })).toBeVisible();
  await expect(thread.locator(".conversation-header")).toHaveCSS("height", "36px");
  await expect(thread.locator(".conversation-header time")).toBeVisible();
  await expect(thread.getByRole("log").getByRole("separator")).toHaveCount(0);
  const breadcrumb = thread.getByRole("button", { name: "Go to parent conversation Product design" });
  const title = thread.getByRole("heading", { name: "Build verification", level: 1, exact: true });
  await expect(title).toBeVisible();
  await expect(thread.getByText("Build verification", { exact: true })).toHaveCount(1);
  await expect(thread.getByRole("article", { name: "Thread root" })).toHaveCount(0);
  const left = pane.getByRole("tablist", { name: "Left pane tabs" });
  const right = pane.getByRole("tablist", { name: "Right pane tabs" });
  await expect(left.getByRole("tab", { selected: true })).toHaveAccessibleName(a.name);
  await expect(right.getByRole("tab", { selected: true })).toHaveAccessibleName("Build verification");
  await expect(right.getByRole("tab")).toHaveCount(2);
  await expect(title).toHaveClass(/sr-only/);
  await expect(breadcrumb).toBeInViewport();
  expect(Math.abs((await right.boundingBox())!.x - (await thread.boundingBox())!.x)).toBeLessThan(2);
  await page.keyboard.press("ControlOrMeta+f");
  const search = page.getByRole("dialog", { name: "Search Design studio", exact: true });
  await expect(search.getByRole("textbox", { name: "Search in #Product design", exact: true })).toBeFocused();
  await search.getByRole("textbox").press("Escape");
  await expect(search).toHaveCount(0);
  await page.mouse.move(20, 20);
  await expect(parent.locator('[data-message-sequence="1"]')).not.toHaveAttribute("data-target-highlight", "");
  await page.screenshot({ path: info.outputPath("workspace-split.png") });
  const expand = pane.getByRole("button", { name: "Expand right pane" });
  await expect(expand).toHaveText("");
  await expect(parent.getByRole("button", { name: "Show participants" })).toBeVisible();
  await expect(thread.getByRole("button", { name: "Show participants" })).toHaveCount(0);
  const parentBounds = (await parent.boundingBox())!;
  const toolbar = { x: parentBounds.x, y: parentBounds.y, width: parentBounds.width, height: 36 };
  await page.screenshot({ path: info.outputPath("participant-stack.png"), clip: toolbar });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("participant-stack-dark.png"), clip: toolbar });
  await page.screenshot({ path: info.outputPath("workspace-split-dark.png"), animations: "disabled" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(participants).toHaveAccessibleDescription(/^5 participants/);
  await expect(avatars).toHaveCount(5);
  await participants.click();
  const people = page.getByRole("dialog", { name: "Participants", exact: true });
  const parentRoster = people.getByRole("complementary", { name: "Conversation participants, Product design" });
  const threadRoster = people.getByRole("complementary", { name: "Thread participants, Build verification" });
  await expect(parentRoster.getByText("Not started", { exact: true })).toBeVisible();
  await expect(threadRoster.getByText("Idle", { exact: true })).toBeVisible();
  await expect(people.getByText("Workspace Member", { exact: true })).toHaveCount(1);
  await expect(people.getByText("Builder Agent", { exact: true })).toHaveCount(2);
  await page.mouse.move(20, 20);
  expect(await width(thread)).toBe(savedWidth);
  await page.screenshot({ path: info.outputPath("workspace-participants.png") });
  await parentRoster.getByRole("button", { name: "Open actions for Builder Agent" }).click();
  await openParticipantSection(page, "Agent");
  await page.getByRole("menuitem", { name: "Start agent", exact: true }).click();
  await expect.poll(() => parentActions.calls.length).toBe(1);
  expect(parentActions.calls[0]).toMatchObject({ action: "start", identityId: builder.id });
  expect(threadActions.calls).toHaveLength(0);
  await expect(tab("Build verification")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(people).toHaveCount(0);
  await post(threads[0].id, "Updated the spacing in the sidebar.");
  await post(a.id, "Ready for a final check.");
  await expect.poll(async () => (await summary(threads[0].id))?.count).toBe(1);
  await expect.poll(async () => (await summary(a.id))?.count).toBe(1);
  await participants.click();
  await people.getByRole("button", { name: "Close participants" }).click();
  await expect(people).toHaveCount(0);
  expect((await summary(a.id))?.count).toBe(1);
  await expand.click();
  await expect(parent).toHaveCount(0);
  await expect(thread.getByRole("button", { name: "Show participants" })).toBeVisible();
  await expect.poll(() => width(thread)).toBe(await width(pane));
  await page.mouse.move(20, 20);
  await page.screenshot({ path: info.outputPath("workspace-thread.png") });
  await tab("Design review").click();
  await expect(draft).toHaveValue("Keep the navigation compact.");
  await expect.poll(top).toBe(200);
  expect((await summary(threads[0].id))?.count).toBe(1);
  await pane.getByRole("button", { name: "Restore split view" }).click();
  await expect.poll(() => width(thread)).toBe(savedWidth);
  await expect(parent).toBeVisible();
  await tab(a.name).click();
  await tab("Build verification").click();
  await expect(parent).toBeVisible();
  await expect(draft).toHaveValue("Looks good. Let’s ship it.");
  await tab("Build verification").press("ArrowRight");
  await expect(tab("Design review")).toBeFocused();
  await expect.poll(top).toBe(200);
  await pane.locator('.work-tab-group[data-side="right"]').getByRole("button", { name: "List open tabs" }).click();
  await page.getByRole("menuitem", { name: "Combine panes" }).click();
  await expect(splitter).toHaveCount(0);
  await page.locator(`a[href="${conversationBrowserPath(workspace.id, b.id)}"]:visible`).first().click();
  await expect(tab(b.name)).toHaveAttribute("aria-selected", "true");
  await expect(tab("Design review").getByLabel("Pinned thread")).toBeVisible();
  await pane.getByRole("button", { name: "Split view" }).click();
  await page.getByRole("menuitem", { name: a.name, exact: true }).click();
  await expect(parent).toHaveCount(2);
  await expect(pane.getByRole("combobox", { name: "Conversation message" })).toHaveCount(2);
  await expect(participants).toHaveCount(2);
  await pane.getByRole("tabpanel", { name: b.name, exact: true }).getByRole("button", { name: "Show participants" }).click();
  await expect(people.getByRole("complementary", { name: "Conversation participants, Engineering" })).toBeVisible();
  await expect(people.getByRole("complementary")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(people).toHaveCount(0);
  // Opening a reply in a custom split keeps the unrelated conversation.
  await parent.getByRole("button", { name: "Open thread for message 2" }).click();
  await expect(tab("Build verification")).toHaveAttribute("aria-selected", "true");
  await expect(parent).toHaveCount(1);
  await expect(parent.getByRole("heading", { name: b.name })).toBeVisible();
  await expect.poll(() => width(thread)).toBe(savedWidth);
  await tab("Design review").dragTo(tab("Build verification"), { targetPosition: { x: 8, y: 14 } });
  await expect(right.getByRole("tab")).toHaveText([a.name, /Design review/, /Build verification/]);
  await expect(draft).toHaveValue("Keep the navigation compact.");
  await expect.poll(top).toBe(200);
  await tab("Build verification").click();
  await page.reload();
  await expect(right.getByRole("tab")).toHaveText([a.name, /Design review/, /Build verification/]);
  await expect(tab("Build verification")).toHaveAttribute("aria-selected", "true");
  await expect(draft).toHaveValue("Looks good. Let’s ship it.");
  await expect.poll(() => width(thread)).toBe(savedWidth);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(splitter).toHaveCount(0);
  await expect(pane.getByRole("tabpanel")).toHaveCount(1);
  await expect(breadcrumb).toBeInViewport();
  await expect(title).toBeInViewport();
  await expect(pane.getByRole("tablist")).toHaveCount(0);
  await expect(pane.getByRole("button", { name: "Open navigation" })).toBeInViewport();
  await expect(pane.getByRole("button", { name: "Search Design studio" })).toBeInViewport();
  await expect.poll(async () => (await breadcrumb.boundingBox())!.y).toBeLessThan(96);
  await expect(draft).toBeInViewport();
  await expect(avatars).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("workspace-mobile.png") });
  const switcher = pane.getByRole("button", { name: "List open tabs" });
  await expect(switcher).toHaveText("4 tabs");
  await switcher.click();
  const entries = page.getByRole("menu", { name: "Open tabs" }).getByRole("menuitem");
  await expect(entries.first()).toHaveAccessibleName("Build verification");
  await expect(entries.first()).toHaveAttribute("aria-current", "true");
  await expect(entries.nth(1)).toHaveAccessibleName("Design review");
  await expect(entries.nth(2)).toHaveAccessibleName(a.name);
  await expect(page.getByRole("menuitem", { name: "Design review", exact: true })).toHaveAccessibleDescription("Product design, Pinned, 1 unread");
  await page.screenshot({ path: info.outputPath("workspace-mobile-tabs.png") });
  await page.getByRole("menuitem", { name: "Design review", exact: true }).click();
  await expect(draft).toHaveValue("Keep the navigation compact.");
  await expect(switcher).toBeFocused();
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect(splitter).toBeVisible();
  await expect(parent.getByRole("heading", { name: b.name })).toBeVisible();
  await pane.getByRole("button", { name: "Close Design review", exact: true }).click();
  await expect(tab("Design review")).toHaveCount(0);
  expect((await json(request.get(`${core}/conversations/${threads[0].id}`))).conversation.id).toBe(threads[0].id);
  expect(await page.evaluate(key => localStorage.getItem(key), `minu.work-thread-pins.v1.${workspace.id}.${owner.id}`)).toBe("[]");
});

test("dropping a tab creates a split and tools open in the pane that launched them", async ({ page, request }) => {
  await page.setViewportSize({ width: 1500, height: 800 });
  const { workspace, create } = await studio(request, "pane-tools");
  const chat = await create("Studio");
  const { launchUrl } = await json(request.get(`${fixture}/control-launch?destination=${encodeURIComponent(conversationBrowserPath(workspace.id, chat.id))}`));
  await page.goto(launchUrl);
  const pane = page.getByLabel("Conversation work pane");
  const tab = (name: string) => pane.getByRole("tab", { name, exact: true });
  const left = pane.locator('.work-tab-group[data-side="left"]');
  const right = pane.locator('.work-tab-group[data-side="right"]');
  const add = async (group: Locator) => {
    await group.getByRole("button", { name: "Add work tab" }).click();
    await page.getByRole("menuitem", { name: "New preview", exact: true }).click();
  };
  await add(pane);
  await pane.getByRole("textbox", { name: "Preview URL" }).fill("http://localhost:3000/notes");
  await tab(chat.name).click();
  const width = (await pane.boundingBox())!.width;
  await tab("Preview 1").dragTo(pane, { targetPosition: { x: width - 80, y: 200 } });
  await expect(right.getByRole("tab", { selected: true })).toHaveAccessibleName("Preview 1");
  await add(left);
  await expect(left.getByRole("tab", { selected: true })).toHaveAccessibleName("Preview 2");
  await expect(pane.getByRole("tabpanel", { name: "Preview 1" }).getByRole("textbox")).toHaveValue("http://localhost:3000/notes");
  await tab("Preview 2").press("Alt+Shift+ArrowLeft");
  await expect(left.getByRole("tab")).toHaveText(["Preview 2", chat.name]);
  await left.getByRole("button", { name: "List open tabs" }).click();
  await page.getByRole("menuitem", { name: "Move tab to right pane" }).click();
  await expect(left.getByRole("tab", { selected: true })).toHaveAccessibleName(chat.name);
  await expect(right.getByRole("tab", { selected: true })).toHaveAccessibleName("Preview 2");
  await expect(tab("Preview 2")).toBeFocused();
  await tab("Preview 2").click({ button: "middle" });
  await expect(right.getByRole("tab", { selected: true })).toHaveAccessibleName("Preview 1");
});

test("a crowded desktop strip reveals offscreen threads and returns keyboard focus to the chosen tab", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1260, height: 800 });
  const { workspace, owner, create, post } = await studio(request, "tab-overflow");
  const parent = await create("Product design");
  const titles = [
    "Release checklist for the desktop navigation changes",
    "Release checklist for the mobile navigation changes",
    "Accessibility review and keyboard shortcuts",
    "Final walkthrough with the engineering team",
  ];
  for (const title of titles) {
    const root = await post(parent.id, title, owner.id);
    const { thread } = await json(request.post(`${core}/conversations/${parent.id}/threads`, { data: { actorIdentityId: owner.id, rootMessageId: root.id } }));
    await post(thread.id, "I’ve checked the latest build. The changes are ready for review.");
  }
  const { launchUrl } = await json(request.get(`${fixture}/control-launch?destination=${encodeURIComponent(conversationBrowserPath(workspace.id, parent.id))}`));
  await page.goto(launchUrl);
  const pane = page.getByLabel("Conversation work pane");
  const tab = (name: string) => pane.getByRole("tab", { name, exact: true });
  const list = pane.locator('.work-tab-group[data-side="right"]').getByRole("button", { name: "List open tabs" });
  for (const [index, title] of titles.entries()) {
    if (index) await tab(parent.name).click();
    await pane.getByRole("button", { name: `Open thread for message ${index + 1}`, exact: true }).click();
    await expect(tab(title)).toHaveAttribute("aria-selected", "true");
  }
  await expect(list).toBeVisible();
  await expect(tab(parent.name)).toBeInViewport();
  await expect(tab(titles[0])).not.toBeInViewport();
  await list.press("Enter");
  const entries = page.getByRole("menu", { name: "Open tabs" }).getByRole("menuitem");
  await expect(entries.first()).toHaveAccessibleName(titles[3]);
  await expect(entries.nth(1)).toHaveAccessibleName(parent.name);
  const first = page.getByRole("menuitem", { name: titles[0], exact: true });
  await expect(first).toBeVisible();
  await expect(page.getByRole("menuitem", { name: titles[1], exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("workspace-overflow.png") });
  // Radix schedules roving focus after each keydown.
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Combine panes", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitem", { name: "Move tab to left pane", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tab(titles[0])).toBeFocused();
  await expect(tab(titles[0])).toBeInViewport({ ratio: 1 });
  await expect(pane.getByRole("heading", { name: titles[0], exact: true })).toBeVisible();
  await list.click();
  await expect(entries.first()).toHaveAccessibleName(titles[0]);
  await expect(entries.nth(1)).toHaveAccessibleName(titles[3]);
  await page.keyboard.press("Escape");
  await expect(pane.getByRole("tab").nth(1)).toHaveAccessibleName(titles[0]);
  await list.click();
  await page.getByRole("menuitem", { name: "Combine panes" }).click();
  await pane.getByRole("button", { name: "Split view" }).click();
  await expect(page.getByRole("group", { name: "Open tabs" }).getByRole("menuitem").first()).toHaveAccessibleName(titles[3]);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1600, height: 800 });
  await expect(pane.getByRole("button", { name: "List open tabs" })).toHaveCount(0);
  await expect(tab(parent.name)).toBeInViewport({ ratio: 1 });
});

test("thread pins respect human/workspace scope and navigation survives pin storage failure", async ({ page, request }) => {
  const { identities } = await json(request.get(`${core}/identities`));
  const owner = identities.find((person: any) => person.displayName === "David Kennedy");
  const other = identities.find((person: any) => person.displayName === "Workspace Member");
  const make = async (name: string, slug: string) => {
    const { workspace } = await json(request.post(`${core}/workspaces`, { data: { name, slug } }));
    for (const [index, person] of [owner, other].entries()) await json(request.post(`${core}/workspaces/${workspace.id}/members`, { data: { identityId: person.id, mentionHandle: `person${index}`, accessRole: "owner" } }));
    const { conversation } = await json(request.post(`${core}/conversations`, { data: { workspaceId: workspace.id, name, actorIdentityId: owner.id, participantIds: [owner.id, other.id] } }));
    return { workspace, conversation };
  };
  const a = await make("Pin safety A", "pin-safety-a"), b = await make("Pin safety B", "pin-safety-b");
  const { message } = await json(request.post(`${core}/conversations/${a.conversation.id}/messages`, { data: { participantId: owner.id, body: "Storage-safe thread", to: [] } }));
  const { thread } = await json(request.post(`${core}/conversations/${a.conversation.id}/threads`, { data: { actorIdentityId: owner.id, rootMessageId: message.id } }));
  await json(request.post(`${core}/conversations/${thread.id}/messages`, { data: { participantId: other.id, body: "PRIVATE_THREAD_CONTEXT", to: [] } }));
  const launch = async (target: typeof a) => {
    const { launchUrl } = await json(request.get(`${fixture}/control-launch?destination=${encodeURIComponent(conversationBrowserPath(target.workspace.id, target.conversation.id))}`));
    await page.goto(launchUrl);
    await expect(page.getByRole("heading", { name: `${target.conversation.name}`, exact: true })).toBeVisible();
  };
  const threadReads: string[] = [], actions: string[] = [];
  page.on("request", req => {
    if (req.method() !== "POST") return;
    const path = new URL(req.url()).pathname;
    if (path === `/conversations/${thread.id}/read`) threadReads.push(path);
    if (/\/(messages|start|replace|stop)$/.test(path)) actions.push(path);
  });
  await launch(a);
  await page.evaluate(({ a, b, owner, other, thread }) => {
    const reference = [{ kind: "thread", threadId: thread.id, parentConversationId: a.conversation.id }];
    localStorage.setItem(`minu.work-thread-pins.v1.${a.workspace.id}.${other.id}`, JSON.stringify(reference));
    localStorage.setItem(`minu.work-thread-pins.v1.${b.workspace.id}.${owner.id}`, JSON.stringify(reference));
  }, { a, b, owner, other, thread });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Pin safety A", exact: true })).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(1);
  await launch(b);
  const pane = page.getByLabel("Conversation work pane");
  await expect(pane.getByRole("tab", { name: "Thread unavailable" })).toBeVisible();
  await expect(pane.getByText("PRIVATE_THREAD_CONTEXT", { exact: true })).toHaveCount(0);
  expect(threadReads).toEqual([]);
  await pane.getByRole("button", { name: "Close Thread unavailable", exact: true }).click();
  await launch(a);
  await page.evaluate(() => {
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("minu.work-thread-pins.v1.")) throw new DOMException("Pin storage blocked", "SecurityError");
      return originalSetItem.call(this, key, value);
    };
  });
  await page.getByRole("button", { name: /^Threads,/ }).click();
  await page.getByRole("button", { name: "Open Storage-safe thread full width" }).click();
  await expect(pane.getByText("PRIVATE_THREAD_CONTEXT", { exact: true })).toBeVisible();
  await headerAction(page, pane, "Pin thread across conversations");
  await expect(pane.getByRole("button", { name: "Unpin thread across conversations", exact: true })).toBeVisible();
  await expect(pane.getByRole("alert")).toContainText("browser storage is unavailable");
  await page.setViewportSize({ width: 390, height: 844 });
  await pane.getByRole("button", { name: "Thread actions", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Thread actions", exact: true }).getByRole("button", { name: "Unpin thread across conversations", exact: true })).toBeInViewport();
  await page.keyboard.press("Escape");
  await pane.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pin safety A", exact: true })).toBeVisible();
  const list = pane.getByRole("button", { name: "List open tabs" });
  await expect(list).toHaveText("1 tab");
  await list.click();
  await page.getByRole("menuitem", { name: "Close current tab" }).click();
  await expect(page).toHaveURL(/\/activity$/);
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  expect(actions).toEqual([]);
});
