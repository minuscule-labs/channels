import { encodeBrowserId } from "@minu/channels-core/browser-urls";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
// Evidence capture only when requested; never written during ordinary runs.
const screenshotDirectory = process.env.MINU_SEARCH_SCREENSHOTS === "1"
  ? fileURLToPath(new URL("../../../docs/plans/search/screenshots/", import.meta.url)) : undefined;
const capture = async (page: Page, name: string) => {
  if (screenshotDirectory) await page.screenshot({ path: `${screenshotDirectory}${name}.png` });
};

type Message = { id: string; sequence: number };

async function seed(request: APIRequestContext, label: string) {
  const { identities } = await (await request.get(`${api}/identities`)).json();
  const human = identities.find((item: { displayName: string }) => item.displayName === "Workspace Member");
  const other = identities.find((item: { displayName: string }) => item.displayName === "David Kennedy");
  const workspace = async (name: string) => {
    const { workspace } = await (await request.post(`${api}/workspaces`, { data: { name, slug: name.replaceAll(" ", "-").toLowerCase() } })).json();
    for (const identity of [human, other]) expect((await request.post(`${api}/workspaces/${workspace.id}/members`, { data: {
      identityId: identity.id, mentionHandle: identity.id === human.id ? "you" : "other", accessRole: "owner" } })).ok()).toBe(true);
    return workspace as { id: string; name: string };
  };
  const conversation = async (workspaceId: string, name: string) => (await (await request.post(`${api}/conversations`, { data: {
    workspaceId, name, participantIds: [human.id, other.id] } })).json()).conversation as { id: string; name: string };
  const post = async (conversationId: string, body: string, participantId = other.id): Promise<Message> => {
    const response = await request.post(`${api}/conversations/${conversationId}/messages`, { data: { body, participantId, to: [] } });
    expect(response.ok()).toBe(true);
    return (await response.json()).message;
  };
  const main = await workspace(`Search ${label}`);
  const foreign = await workspace(`Search foreign ${label}`);
  const planning = await conversation(main.id, `planning-${label}`);
  const notes = await conversation(main.id, `notes-${label}`);
  const archived = await conversation(main.id, `archive-${label}`);
  const foreignConversation = await conversation(foreign.id, `foreign-${label}`);
  const oldMain = await post(planning.id, "SEARCH_OLD_MAIN needle from long ago");
  const root = await post(planning.id, "Kickoff root for the thread", human.id);
  const { thread } = await (await request.post(`${api}/conversations/${planning.id}/threads`, { data: { actorIdentityId: human.id, rootMessageId: root.id } })).json();
  await post(thread.id, "unrelated first reply");
  const reply = await post(thread.id, "SEARCH_REPLY_TARGET needle reply <b>not bold</b>");
  await post(thread.id, "later reply after the target");
  for (let index = 0; index < 60; index++) await post(planning.id, `Later planning history ${index}`);
  await post(notes.id, "notes needle without the other word");
  const archivedHit = await post(archived.id, "archived needle reply kept read-only");
  await post(foreignConversation.id, "foreign needle reply must never appear");
  expect((await request.patch(`${api}/conversations/${archived.id}/lifecycle`, { data: { actorIdentityId: human.id, state: "settled" } })).ok()).toBe(true);
  const markRead = async () => {
    for (const id of [planning.id, notes.id, archived.id, thread.id, foreignConversation.id]) {
      const { messages } = await (await request.get(`${api}/conversations/${id}/messages`)).json();
      for (const identity of [human, other]) await request.post(`${api}/conversations/${id}/read`, {
        headers: { "x-minu-actor-id": identity.id }, data: { sequence: messages.at(-1).sequence } });
    }
  };
  const unread = async (conversationId: string) => {
    const { summaries } = await (await request.get(`${api}/identities/me/inbox`, { headers: { "x-minu-actor-id": human.id } })).json();
    return summaries.find((item: { conversationId: string }) => item.conversationId === conversationId)?.count as number | undefined;
  };
  return { human, main, foreign, planning, notes, archived, thread, oldMain, root, reply, archivedHit, markRead, post, unread };
}

async function launch(page: Page, request: APIRequestContext, destination: string) {
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?actor=member&destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);
}

async function openWorkspaceSearch(page: Page, name: string) {
  await page.getByRole("button", { name: `Search ${name}`, exact: true }).click();
  await expect(page.getByRole("dialog", { name: `Search ${name}`, exact: true })).toBeVisible();
}

async function submitAdvanced(page: Page) {
  if (await page.getByRole("dialog", { name: /^Search / }).isVisible()) await page.getByRole("button", { name: "Advanced search", exact: true }).click();
  else await page.getByRole("search", { name: "Workspace search" }).getByRole("textbox").press("Enter");
}

test("Search: contextual and Workspace search open exact historical messages and replies with Back", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await seed(request, "desktop");
  const lifecycleWrites: string[] = [];
  page.on("request", outgoing => {
    if (outgoing.method() !== "GET" && /lifecycle|agent-actions|\/threads$/.test(new URL(outgoing.url()).pathname)) lifecycleWrites.push(outgoing.url());
  });
  try {
    await launch(page, request, `/app/workspaces/${s.main.id}/conversations/${s.planning.id}`);
    await expect(page.getByRole("heading", { name: `${s.planning.name}`, exact: true })).toBeVisible();
    const field = page.getByRole("search", { name: "Workspace search" }).getByRole("textbox");

    // Contextual entry opens a scoped modal without navigating.
    const entry = page.getByRole("log").first();
    await entry.click();
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleName(`Search in #${s.planning.name}`);
    await field.fill("needle REPLY");
    await capture(page, "a3-contextual-search");
    await field.press("Escape");
    await expect(entry).toBeVisible();
    await expect(page.getByRole("dialog", { name: `Search ${s.main.name}`, exact: true })).toHaveCount(0);

    // Cmd/Ctrl+F opens the same contextual modal; Advanced search carries its scope.
    await page.getByRole("log").first().click();
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleName(`Search in #${s.planning.name}`);
    await field.fill("needle REPLY");
    await submitAdvanced(page);
    await expect(page).toHaveURL(new RegExp(`/workspaces/${encodeBrowserId(s.main.id, "workspace")}/search\\?`));
    const url = new URL(page.url());
    expect(url.searchParams.get("q")).toBe("needle REPLY");
    expect(url.searchParams.get("in")).toBe(s.planning.id);
    const results = page.getByRole("list", { name: "Search results" });
    await expect(results.locator("[data-search-result]")).toHaveCount(1);
    const replyResult = results.locator(`[data-search-result="${s.reply.id}"]`);
    await expect(replyResult).toContainText("Thread reply");
    await expect(replyResult.locator("mark")).toHaveText(["REPLY", "needle", "reply"]); // SEARCH_REPLY_TARGET also contains a term
    await expect(replyResult).toContainText("<b>not bold</b>"); // markup is plain text
    await expect(page.getByRole("combobox", { name: "In", exact: true })).toHaveValue(s.planning.id);
    await capture(page, "a4-results-scope");

    // Editable scope: widen to the Workspace with the same query; another Workspace never appears.
    await page.getByRole("combobox", { name: "In", exact: true }).selectOption("");
    await expect(page).not.toHaveURL(/in=/);
    await expect(results.locator("[data-search-result]")).toHaveCount(2);
    await expect(results.locator(`[data-search-result="${s.archivedHit.id}"]`)).toContainText("Archived");
    await expect(page.getByText("foreign needle reply")).toHaveCount(0);
    await field.fill("needle");
    await submitAdvanced(page);
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    await capture(page, "a1-workspace-results");

    // Thread reply destination: real parent, existing thread, exact reply focused and highlighted.
    await results.locator(`[data-search-result="${s.reply.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/conversations/${encodeBrowserId(s.planning.id, "conversation")}\\?`));
    expect(new URL(page.url()).searchParams.get("threadId")).toBe(s.thread.id);
    const panel = page.getByRole("region", { name: "Thread", exact: true });
    await expect(panel.getByRole("heading", { name: "Kickoff root for the thread", level: 1, exact: true })).toBeVisible();
    const target = panel.getByRole("log").locator(`[data-message-sequence="${s.reply.sequence}"]`);
    await expect(target).toBeFocused();
    await expect(target).toContainText("SEARCH_REPLY_TARGET");
    await expect(target).toHaveAttribute("data-target-highlight", "");
    await capture(page, "a5-thread-reply-destination");

    // Back restores the same results; then open an old main-timeline message.
    await page.goBack();
    expect(new URL(page.url()).searchParams.get("q")).toBe("needle");
    expect(new URL(page.url()).searchParams.has("in")).toBe(false);
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    // Later unseen messages must stay unread when an old result is opened.
    for (let index = 0; index < 3; index++) await s.post(s.planning.id, `Unseen after search ${index}`);
    await expect.poll(() => s.unread(s.planning.id)).toBe(3);
    await results.locator(`[data-search-result="${s.oldMain.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`#message-${s.oldMain.sequence}$`));
    const oldMessage = page.getByRole("log").first().locator(`[data-message-sequence="${s.oldMain.sequence}"]`);
    await expect(oldMessage).toBeFocused();
    await expect(oldMessage).toBeInViewport();
    await expect(oldMessage).toHaveAttribute("data-target-highlight", "");
    await page.reload();
    await expect(oldMessage).toBeFocused(); // refresh keeps the exact destination
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect(await s.unread(s.planning.id)).toBe(3);

    // Reading/opening results changed no lifecycle, created no thread, and triggered no agent action.
    expect((await (await request.get(`${api}/conversations/${s.archived.id}/lifecycle`)).json()).lifecycle.state).toBe("settled");
    expect((await (await request.get(`${api}/conversations/${s.planning.id}/threads`)).json()).threads).toHaveLength(1);
    expect(lifecycleWrites).toEqual([]);

    // The same search modal handles conversation-title lookup, including Archived.
    await openWorkspaceSearch(page, s.main.name);
    await page.getByRole("dialog", { name: `Search ${s.main.name}`, exact: true }).getByRole("combobox", { name: "Search content", exact: true }).selectOption("titles");
    await field.fill("ARCHIVE-desk");
    const options = page.getByRole("list", { name: "Conversation results", exact: true }).getByRole("link");
    await expect(options).toHaveCount(1);
    await expect(options.first()).toContainText("Archived");
    await capture(page, "a2-find-conversation");
    await field.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: `${s.archived.name}`, exact: true })).toBeVisible();

    // Failure keeps the query and scope and retries explicitly.
    let fail = true;
    const searchRequests = (url: URL) => url.pathname.endsWith("/messages/search");
    await page.route(searchRequests, route => fail ? route.fulfill({ status: 503, json: { error: "unavailable" } }) : route.fallback());
    await openWorkspaceSearch(page, s.main.name);
    await field.fill("kept read-only");
    await submitAdvanced(page);
    await expect(page.getByRole("alert")).toContainText("Search failed");
    await expect(field).toHaveValue("kept read-only");
    await capture(page, "a6-error-retry");
    fail = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(results.locator(`[data-search-result="${s.archivedHit.id}"]`)).toBeVisible();
    await page.unroute(searchRequests);

    // Escape from results returns to the view that opened search.
    await field.focus();
    await field.press("Escape");
    await expect(page.getByRole("heading", { name: `${s.archived.name}`, exact: true })).toBeVisible();

    // Switching Workspaces clears the draft and scope; the old query never carries over.
    await page.keyboard.press("ControlOrMeta+f");
    await field.fill("stale draft");
    await page.getByRole("button", { name: "Close search", exact: true }).click();
    await page.locator("#workspace-switcher").selectOption(s.foreign.id);
    await openWorkspaceSearch(page, s.foreign.name);
    await expect(field).toHaveAccessibleName(`Search ${s.foreign.name}`);
    await expect(field).toHaveValue("");
  } finally {
    await s.markRead();
  }
});

test("Search filters: In/From/When chips, Clear filters, Back/refresh, exact reply, and stale responses", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await seed(request, "filters");
  // A thread reply by the other participant so From has something distinct to select.
  const memberReply = await s.post(s.thread.id, "member needle answer in the thread", s.human.id);
  try {
    await launch(page, request, `/app/workspaces/${s.main.id}/conversations/${s.planning.id}`);
    await openWorkspaceSearch(page, s.main.name);
    await page.getByRole("button", { name: "Advanced search", exact: true }).click();
    const field = page.getByRole("search", { name: "Workspace search" }).getByRole("textbox");
    const results = page.getByRole("list", { name: "Search results" }).locator("[data-search-result]");
    const from = page.getByRole("combobox", { name: "From", exact: true });
    const when = page.getByRole("combobox", { name: "When", exact: true });
    const filterParams = () => Object.fromEntries([...new URL(page.url()).searchParams].filter(([name]) => name !== "q"));
    await field.fill("needle");
    await submitAdvanced(page);
    await expect(results).toHaveCount(5);
    await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);

    // From: one participant by stable identity ID; the submitted query is unchanged.
    await from.selectOption({ label: "Workspace Member" });
    await expect.poll(filterParams).toEqual({ from: s.human.id });
    await expect(results).toHaveCount(1);
    await expect(results.first()).toHaveAttribute("data-search-result", memberReply.id);
    await expect(field).toHaveValue("needle");
    await expect(page.locator('[data-search-filter="from"]')).toHaveAttribute("data-applied", "");

    // When: Past week shortcut, combined with From.
    await when.selectOption("week");
    await expect.poll(filterParams).toEqual({ from: s.human.id, when: "week" });
    await expect(results).toHaveCount(1);
    await expect(page.locator("[data-search-summary]")).toContainText("from Workspace Member · past week");
    await capture(page, "b1-filters-applied");

    // Exact thread reply, then Back and refresh keep every filter and the same results.
    await results.first().click();
    const panel = page.getByRole("region", { name: "Thread", exact: true });
    await expect(panel.getByRole("log").locator(`[data-message-sequence="${memberReply.sequence}"]`)).toBeFocused();
    await page.goBack();
    await expect.poll(filterParams).toEqual({ from: s.human.id, when: "week" });
    await expect(from).toHaveValue(s.human.id);
    await expect(when).toHaveValue("week");
    await expect(results).toHaveCount(1);
    await page.reload();
    await expect(from).toHaveValue(s.human.id);
    await expect(results).toHaveCount(1);
    await expect(field).toHaveValue("needle");

    // A new query from the top bar keeps the applied filters.
    await field.fill("answer");
    await submitAdvanced(page);
    await expect.poll(filterParams).toEqual({ from: s.human.id, when: "week" });
    await expect(results).toHaveCount(1);
    await field.fill("needle");
    await submitAdvanced(page);

    // Remove one chip; the other stays.
    await page.getByRole("button", { name: "Remove When filter" }).click();
    await expect.poll(filterParams).toEqual({ from: s.human.id });

    // Custom range is pending until Apply; a range ending yesterday excludes today's messages.
    await when.selectOption("custom");
    const range = page.getByRole("form", { name: /Date range/ });
    await expect(range).toContainText("not applied until you choose Apply");
    const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    await range.getByLabel("Start date").fill(day(-30));
    await range.getByLabel("End date").fill(day(-1));
    await expect.poll(filterParams).toEqual({ from: s.human.id });
    await capture(page, "b2-custom-range-pending");
    await range.getByRole("button", { name: "Apply" }).click();
    await expect.poll(filterParams).toEqual({ from: s.human.id, start: day(-30), end: day(-1) });
    await expect(page.getByRole("status").filter({ hasText: "No messages match" })).toContainText("with these filters");
    // A range ending today includes today (end date is a whole local day).
    await when.selectOption("edit");
    await range.getByLabel("End date").fill(day(0));
    await range.getByRole("button", { name: "Apply" }).click();
    await expect(results).toHaveCount(1);

    // Clear filters keeps the query and widens In, From and When together.
    await page.getByRole("combobox", { name: "In", exact: true }).selectOption(s.planning.id);
    await expect.poll(filterParams).toEqual({ in: s.planning.id, from: s.human.id, start: day(-30), end: day(0) });
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect.poll(filterParams).toEqual({});
    await expect(field).toHaveValue("needle");
    await expect(results).toHaveCount(5);

    // Stale responses: a slow From response must not replace the newer unfiltered results.
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const slow = (url: URL) => url.pathname.endsWith("/messages/search") && url.searchParams.get("participantId") === s.human.id;
    await page.route(slow, async route => { await held; await route.continue().catch(() => undefined); });
    await from.selectOption({ label: "Workspace Member" });
    await page.getByRole("button", { name: "Remove From filter" }).click();
    await expect(results).toHaveCount(5);
    release();
    await page.waitForTimeout(300);
    await expect(results).toHaveCount(5);
    await page.unroute(slow);
  } finally {
    await s.markRead();
  }
});

test("Search: narrow screens use the search modal and shared advanced results", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const s = await seed(request, "narrow");
  try {
    await launch(page, request, `/app/workspaces/${s.main.id}/conversations/${s.planning.id}`);
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    await page.getByRole("button", { name: "Open navigation" }).click();
    await openWorkspaceSearch(page, s.main.name);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: `Search ${s.main.name}`, exact: true })).toBeFocused();
    await openWorkspaceSearch(page, s.main.name);
    const field = page.getByRole("search", { name: "Workspace search" }).getByRole("textbox");
    await field.fill("needle");
    await submitAdvanced(page);
    await expect(page.getByRole("list", { name: "Search results" }).locator("[data-search-result]")).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const filters = page.getByRole("group", { name: "Search filters" });
    const firstFilter = (await filters.getByRole("combobox", { name: "Search content" }).boundingBox())!;
    const lastFilter = (await filters.getByRole("combobox", { name: "Group results" }).boundingBox())!;
    expect(lastFilter.y).toBeCloseTo(firstFilter.y, 0);
    await capture(page, "a7-narrow-results");
    await page.screenshot({ path: info.outputPath("search-mobile.png") });
    // Filters stay usable at 390px: controls wrap without horizontal overflow and chips remain removable.
    await page.getByRole("combobox", { name: "From", exact: true }).selectOption({ label: "David Kennedy" });
    await page.getByRole("combobox", { name: "When", exact: true }).selectOption("month");
    await expect(page.getByRole("list", { name: "Search results" }).locator("[data-search-result]")).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Remove From filter" })).toBeInViewport();
    await expect(page.getByRole("button", { name: "Clear filters" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await capture(page, "b3-narrow-filters");
    await page.getByRole("list", { name: "Search results" }).locator(`[data-search-result="${s.reply.id}"]`).click();
    const panel = page.getByRole("region", { name: "Thread", exact: true });
    await expect(panel.getByRole("log").locator(`[data-message-sequence="${s.reply.sequence}"]`)).toBeFocused();
  } finally {
    await s.markRead();
  }
});

test("Search freshness: an explicit identical submission fetches new arrivals; Back keeps each entry's results", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await seed(request, `fresh${test.info().repeatEachIndex || ""}`);
  const searches: string[] = [];
  page.on("request", outgoing => { if (new URL(outgoing.url()).pathname.endsWith("/messages/search") && new URL(page.url()).pathname.endsWith("/search")) searches.push(outgoing.url()); });
  try {
    await launch(page, request, `/app/workspaces/${s.main.id}/conversations/${s.planning.id}`);
    await openWorkspaceSearch(page, s.main.name);
    await page.getByRole("button", { name: "Advanced search", exact: true }).click();
    const field = page.getByRole("search", { name: "Workspace search" }).getByRole("textbox");
    const results = page.getByRole("list", { name: "Search results" });
    const hit = (id: string) => results.locator(`[data-search-result="${id}"]`);
    await field.fill("needle");
    await submitAdvanced(page);
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    expect(searches).toHaveLength(1);

    // A new arrival never reshuffles displayed results; it appears on an explicit identical re-submission.
    const arrival = await s.post(s.notes.id, "SEARCH_FRESH_ARRIVAL needle");
    await page.waitForTimeout(500);
    await expect(hit(arrival.id)).toHaveCount(0);
    await field.click();
    await submitAdvanced(page);
    await expect(hit(arrival.id)).toBeVisible();
    await expect(results.locator("[data-search-result]")).toHaveCount(5);
    expect(searches).toHaveLength(2);

    // Opening a match and going Back reuses this entry's loaded results without a new request.
    await hit(s.oldMain.id).click();
    await expect(page.locator(`[data-message-sequence="${s.oldMain.sequence}"]`).first()).toBeFocused();
    await page.goBack();
    await expect(hit(arrival.id)).toBeVisible();
    await expect(results.locator("[data-search-result]")).toHaveCount(5);
    // The earlier submission keeps its own earlier result context.
    await page.goBack();
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    await expect(hit(arrival.id)).toHaveCount(0);
    expect(searches).toHaveLength(2);

    // Leaving Search and submitting the same query again is also fresh.
    await page.getByRole("link", { name: s.planning.name }).first().click();
    await expect(page.getByRole("heading", { name: `${s.planning.name}`, exact: true })).toBeVisible();
    const second = await s.post(s.planning.id, "SEARCH_FRESH_SECOND needle");
    await openWorkspaceSearch(page, s.main.name);
    await field.fill("needle");
    await submitAdvanced(page);
    await expect(hit(second.id)).toBeVisible();
    await expect(results.locator("[data-search-result]")).toHaveCount(6);
    expect(searches).toHaveLength(3);
  } finally {
    await s.markRead();
  }
});

test("Workspace search icon opens quick results without leaving context and promotes scope to advanced search", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const s = await seed(request, "modal");
  try {
    await launch(page, request, `/app/workspaces/${s.main.id}/conversations/${s.planning.id}`);
    const heading = page.getByRole("heading", { name: `${s.planning.name}`, exact: true });
    await expect(heading).toBeVisible();
    // Search stays in the sidebar, with no extra row above or below the work tabs.
    const tabs = (await page.locator(".work-tabs-header").boundingBox())!;
    const header = page.getByRole("tabpanel", { name: s.planning.name, exact: true }).locator(".conversation-primary");
    expect(tabs.y).toBe(0);
    expect(tabs.height).toBe(48);
    expect((await header.boundingBox())!.y).toBe(tabs.y + tabs.height);
    const trigger = page.getByRole("button", { name: `Search ${s.main.name}`, exact: true });
    const parentUrl = page.url();
    await expect(trigger).toHaveCSS("border-top-width", "0px");
    const adjacent = page.getByRole("button", { name: `Workspace actions for ${s.main.name}`, exact: true });
    expect((await trigger.boundingBox())!.width).toBe((await adjacent.boundingBox())!.width);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(trigger).toHaveCSS("color", await adjacent.evaluate(element => getComputedStyle(element).color));
    }
    const slot = await trigger.evaluate(element => {
      const header = element.closest(".pane-header")!;
      return header.getBoundingClientRect().right - parseFloat(getComputedStyle(header).paddingRight);
    });
    const searchBox = (await trigger.boundingBox())!;
    expect(Math.abs(searchBox.x + searchBox.width - slot)).toBeLessThan(1);
    await expect(page.getByRole("button", { name: "Add Workspace", exact: true })).toHaveCount(0);
    await trigger.click();
    const modal = page.getByRole("dialog", { name: `Search ${s.main.name}`, exact: true });
    await expect(modal.locator(".pane-header")).toHaveCSS("height", "48px");
    const field = modal.getByRole("textbox");
    await expect(field).toBeFocused();
    await field.fill("needle");
    await field.press("Enter");
    const results = modal.getByRole("list", { name: "Quick search results" });
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    await expect(modal.getByText("foreign needle reply must never appear")).toHaveCount(0);
    expect(page.url()).toBe(parentUrl);
    await page.screenshot({ path: info.outputPath("workspace-search-modal.png") });
    await field.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(field).toBeFocused();
    await modal.getByRole("button", { name: "Close search", exact: true }).click();
    await page.keyboard.press("ControlOrMeta+f");
    await field.fill("needle REPLY");
    await expect(results.locator("[data-search-result]")).toHaveCount(1);
    await modal.getByRole("button", { name: "Advanced search", exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "In", exact: true })).toHaveValue(s.planning.id);
    await expect(page.getByRole("search", { name: "Workspace search" }).locator("..").locator("..")).toHaveCSS("height", "48px");
    expect(new URL(page.url()).searchParams.get("q")).toBe("needle REPLY");
    await page.getByRole("search", { name: "Workspace search" }).getByRole("textbox").press("Escape");
    await expect(heading).toBeVisible();
    await trigger.click();
    await field.fill("needle REPLY");
    await expect(results.locator(`[data-search-result="${s.reply.id}"]`)).toBeVisible();
    await results.locator(`[data-search-result="${s.reply.id}"]`).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Thread", exact: true }).getByRole("log").locator(`[data-message-sequence="${s.reply.sequence}"]`)).toBeFocused();
    // Removing the app-wide bar keeps search discoverable from the settings sidebar.
    await page.goto(`/workspaces/${encodeBrowserId(s.main.id, "workspace")}/settings`);
    const settingsSearch = page.getByRole("button", { name: "Search Workspace", exact: true });
    await settingsSearch.click();
    await expect(field).toBeFocused();
    await field.press("Escape");
    await expect(settingsSearch).toBeFocused();
  } finally { await s.markRead(); }
});

test("Unified search matches titles and messages, supports title-only lookup, and groups by conversation", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const s = await seed(request, "unified");
  try {
    await s.post(s.notes.id, "planning-unified mentioned in a different conversation");
    await launch(page, request, `/app/workspaces/${s.main.id}/conversations/${s.planning.id}`);
    await expect(page.getByRole("textbox", { name: "Find a conversation", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Conversations", exact: true })).toBeVisible();
    await openWorkspaceSearch(page, s.main.name);
    const modal = page.getByRole("dialog", { name: `Search ${s.main.name}`, exact: true });
    const field = page.getByRole("search", { name: "Workspace search" }).getByRole("textbox");
    await field.fill(s.planning.name);
    await expect(modal.locator(`[data-search-conversation="${s.planning.id}"]`)).toBeVisible();
    await expect(modal.getByRole("list", { name: "Quick search results" }).locator("[data-search-result]")).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("unified-search-modal.png") });

    // Titles use the authorized navigation metadata; message search is never called in title-only mode.
    await modal.getByRole("combobox", { name: "Search content", exact: true }).selectOption("titles");
    const titleOnlyRequests: string[] = [];
    const record = (outgoing: import("@playwright/test").Request) => {
      if (new URL(outgoing.url()).pathname.endsWith("/messages/search")) titleOnlyRequests.push(outgoing.url());
    };
    page.on("request", record);
    await field.fill("archive-unified");
    await expect(modal.locator(`[data-search-conversation="${s.archived.id}"]`)).toContainText("Archived");
    await modal.getByRole("button", { name: "Advanced search", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "Search content", exact: true })).toHaveValue("titles");
    await expect(page.getByRole("combobox", { name: "From", exact: true })).toBeDisabled();
    await expect(page.locator(`[data-search-conversation="${s.archived.id}"]`)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Search content", exact: true })).toHaveValue("titles");
    await expect(page.locator(`[data-search-conversation="${s.archived.id}"]`)).toContainText("Archived");
    expect(titleOnlyRequests).toEqual([]);
    page.off("request", record);

    // Grouping submits the server ordering, includes thread replies under their parent, and survives history.
    await page.getByRole("combobox", { name: "Search content", exact: true }).selectOption("messages");
    await field.fill("needle");
    await field.press("Enter");
    await page.getByRole("combobox", { name: "Group results", exact: true }).selectOption("conversation");
    const results = page.getByRole("list", { name: "Search results", exact: true });
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    await expect(results.locator("[data-search-group] > h2")).toHaveText([`#${s.archived.name}`, `#${s.notes.name}`, `#${s.planning.name}`]);
    await expect(results.locator(`[data-search-group="${s.planning.id}"] [data-search-result="${s.reply.id}"]`)).toBeVisible();
    expect(new URL(page.url()).searchParams.get("sort")).toBe("conversation");
    await expect(results.locator(`[data-search-group="${s.planning.id}"] [data-search-result]`).first()).not.toContainText(`#${s.planning.name}`);
    await page.screenshot({ path: info.outputPath("unified-search-grouped.png") });
    // Focusing search on the results page preserves the submitted type and scope.
    await page.keyboard.press("ControlOrMeta+k");
    await expect(field).toBeFocused();
    await field.press("Enter");
    expect(new URL(page.url()).searchParams.get("type")).toBe("messages");
    await page.getByRole("combobox", { name: "Sort results", exact: true }).selectOption("newest");
    await expect(results.locator("[data-search-group]")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has("group")).toBe(false);
    await page.goBack();
    await expect(page.getByRole("combobox", { name: "Group results", exact: true })).toHaveValue("conversation");
    await expect(results.locator("[data-search-group]")).toHaveCount(3);
    await page.reload();
    await expect(results.locator("[data-search-group]")).toHaveCount(3);
    await expect(results.locator("[data-search-result]")).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await s.markRead(); }
});
