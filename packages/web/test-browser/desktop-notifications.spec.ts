import { canonicalBrowserPath } from "@minu/channels-core/browser-urls";
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import type { ConversationMetadata } from "@minu/channels-core/types";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
type Banner = { title: string; options: NotificationOptions; closed: boolean; onclick?: () => void; onerror?: () => void };
type MockWindow = Window & { __desktopBanners: Banner[]; __permissionRequests: number };

async function mockNotifications(context: BrowserContext, permission: NotificationPermission | "unavailable" = "granted", result: NotificationPermission | "error" = "granted") {
  await context.addInitScript(({ permission, result }) => {
    const state = window as unknown as MockWindow;
    state.__desktopBanners = [];
    state.__permissionRequests = 0;
    if (permission === "unavailable") {
      Object.defineProperty(window, "Notification", { value: undefined, configurable: true });
      return;
    }
    class MockNotification {
      static permission = localStorage.getItem("test:desktop-permission") ?? permission;
      static async requestPermission() {
        state.__permissionRequests++;
        if (result === "error") throw Error("permission request failed");
        this.permission = result;
        localStorage.setItem("test:desktop-permission", result);
        return result;
      }
      closed = false;
      close() { this.closed = true; }
      constructor(public title: string, public options: NotificationOptions) { state.__desktopBanners.push(this); }
    }
    Object.defineProperty(window, "Notification", { value: MockNotification, configurable: true });
  }, { permission, result });
}

async function setup(page: Page, request: APIRequestContext, actor = "owner") {
  const { workspaces } = await (await request.get(`${api}/workspaces`)).json();
  const workspace = workspaces.find((item: { name: string }) => item.name === "Browser Test");
  const { conversations } = await (await request.get(`${api}/workspaces/${workspace.id}/conversations`)).json() as { conversations: ConversationMetadata[] };
  const primary = conversations.find(({ name }) => name === "browser-collaboration")!;
  const destination = canonicalBrowserPath(actor === "member" ? `/app/workspaces/${workspace.id}/settings` : `/app/workspaces/${workspace.id}/conversations/${primary.id}`);
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}&actor=${actor}`)).json();
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
  if (actor === "member") await expect(page.getByRole("main", { name: "Workspace Settings" })).toBeVisible();
  else await expect(page.getByLabel("Live updates live")).toBeVisible();
  return { workspace, primary, destination };
}

async function settings(page: Page, workspaceName: string) {
  const navigation = page.getByRole("navigation", { name: "Workspace settings", exact: true });
  const actions = page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true });
  await expect(navigation.or(actions)).toBeVisible();
  if (await navigation.isVisible()) await navigation.getByRole("link", { name: "General", exact: true }).click();
  else {
    await page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
  }
  const main = page.getByRole("main", { name: "Workspace Settings", exact: true });
  await expect(main).toBeVisible();
  return main;
}

async function agents(page: Page, workspaceName: string) {
  const navigation = page.getByRole("navigation", { name: "Workspace settings", exact: true });
  const actions = page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true });
  await expect(navigation.or(actions)).toBeVisible();
  if (await navigation.isVisible()) await navigation.getByRole("link", { name: "Agents", exact: true }).click();
  else {
    await page.getByRole("button", { name: `Workspace actions for ${workspaceName}`, exact: true }).click();
    await page.getByRole("link", { name: "Agents", exact: true }).click();
  }
  await expect(page.getByRole("heading", { name: "Workspace agents", exact: true })).toBeVisible();
}

async function backToConversation(page: Page) {
  await page.getByRole("button", { name: "Back to workspace", exact: true }).click();
  await expect(page.getByLabel("Live updates live")).toBeVisible();
}

const banners = (page: Page) => page.evaluate(() => (window as unknown as MockWindow).__desktopBanners.map(({ title, options, closed }) => ({ title, options, closed })));

test("desktop native Notifications API accepts live banners on the local app origin", async ({ playwright, request }) => {
  // Use the full Chromium browser: the default headless shell denies notifications.
  const context = await playwright.chromium.launchPersistentContext(test.info().outputPath("native-profile"), { headless: true, channel: "chromium" });
  try {
    const page = await context.newPage();
    await context.addInitScript(() => {
      const state = window as unknown as Window & { __nativeBanners: Notification[] };
      state.__nativeBanners = [];
      window.Notification = new Proxy(Notification, {
        construct(target, args) {
          const banner = Reflect.construct(target, args) as Notification;
          state.__nativeBanners.push(banner);
          return banner;
        },
      });
    });
    const { workspace } = await setup(page, request);
    await context.grantPermissions(["notifications"], { origin: new URL(page.url()).origin });
    expect(await page.evaluate(() => Notification.permission)).toBe("granted");
    const dialog = await settings(page, workspace.name);
    await dialog.getByLabel("Desktop notifications", { exact: true }).selectOption("mentions");
    await backToConversation(page);
    await agents(page, workspace.name);
    expect((await request.post(`${fixture}/peer-message?body=Native%20desktop%20API%20check`)).ok()).toBe(true);
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __nativeBanners: Notification[] }).__nativeBanners.length)).toBe(1);
    expect(await page.evaluate(() => {
      const banner = (window as unknown as Window & { __nativeBanners: Notification[] }).__nativeBanners[0];
      banner.close();
      return { title: banner.title, body: banner.body };
    })).toEqual({ title: "Builder Agent · #browser-collaboration", body: "Agent reply · Browser Test" });
  } finally { await context.close(); }
});

test("desktop permission is explicit and preferences persist without configuration access", async ({ context, page, request }) => {
  await mockNotifications(context, "default");
  await page.route("**/local/workspaces/*/config", route => route.fulfill({ status: 403, json: { error: "Workspace owner or admin required" } }));
  const { workspace } = await setup(page, request, "member");
  let dialog = await settings(page, workspace.name);
  await expect(dialog.getByText(/An active Workspace owner or admin is required/)).toBeVisible();
  await expect(dialog.getByLabel("Desktop notifications", { exact: true })).toHaveValue("off");
  await expect(dialog.getByLabel("Desktop notifications", { exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Test notification" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as MockWindow).__permissionRequests)).toBe(0);
  await dialog.getByRole("button", { name: "Enable desktop notifications", exact: true }).click();
  await expect(dialog.getByLabel("Desktop notifications", { exact: true })).toHaveValue("mentions");
  expect(await page.evaluate(() => (window as unknown as MockWindow).__permissionRequests)).toBe(1);
  await expect(dialog.getByLabel("Notification sound")).toHaveValue("off");
  await dialog.getByLabel("Desktop notifications", { exact: true }).selectOption("all");
  await page.reload({ waitUntil: "domcontentloaded" });
  dialog = await settings(page, workspace.name);
  await expect(dialog.getByLabel("Desktop notifications", { exact: true })).toHaveValue("all");
  await expect(dialog.getByText(/Message text is hidden in banners/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("desktop-settings.png") });
  await dialog.getByRole("button", { name: "Test notification" }).click();
  await expect(dialog.getByText(/Notification requested/)).toBeVisible();
  expect(await banners(page)).toEqual([{ title: "MinuCrew", options: { body: "This is a test notification." }, closed: false }]);
  await page.evaluate(() => (window as unknown as MockWindow).__desktopBanners[0]!.onerror?.());
  await expect(dialog.getByText(/couldn’t show a test notification/)).toBeVisible();
  await dialog.getByLabel("Desktop notifications", { exact: true }).selectOption("off");
  await expect(dialog.getByRole("button", { name: "Test notification" })).toHaveCount(0);
});

for (const state of ["denied", "unavailable", "error"] as const) {
  test(`desktop settings explain ${state} permission`, async ({ context, page, request }) => {
    await mockNotifications(context, state === "error" ? "default" : state, state === "error" ? "error" : "granted");
    const { workspace } = await setup(page, request);
    const dialog = await settings(page, workspace.name);
    await expect(dialog.getByLabel("Desktop notifications", { exact: true })).toBeDisabled();
    if (state === "error") {
      await dialog.getByRole("button", { name: "Enable desktop notifications", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("Could not request notification permission");
      await expect(dialog.getByRole("button", { name: "Enable desktop notifications", exact: true })).toBeEnabled();
    } else {
      await expect(dialog.getByRole("status").filter({ hasText: state === "denied" ? "Desktop notifications are blocked" : "Desktop notifications are unavailable" })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Enable desktop notifications", exact: true })).toHaveCount(0);
    }
  });
}

test("live banners deduplicate across tabs, suppress reading, and open their source", async ({ context, page, request }) => {
  await mockNotifications(context);
  const { workspace, primary, destination } = await setup(page, request);
  const dialog = await settings(page, workspace.name);
  await dialog.getByLabel("Desktop notifications", { exact: true }).selectOption("mentions");
  await backToConversation(page);
  const peer = await context.newPage();
  await peer.goto(new URL(canonicalBrowserPath(destination), page.url()).href);
  await expect(peer.getByLabel("Live updates live")).toBeVisible();
  await agents(page, workspace.name);
  await agents(peer, workspace.name);
  const count = async () => (await banners(page)).length + (await banners(peer)).length;
  expect((await request.post(`${fixture}/peer-message?duplicate=true&body=Desktop%20live%20reply`)).ok()).toBe(true);
  await expect.poll(count).toBe(1);
  const recipient = (await banners(page)).length ? page : peer;
  await recipient.evaluate(() => (window as unknown as MockWindow).__desktopBanners[0].onclick!());
  await expect(recipient.getByRole("heading", { name: primary.name, exact: true })).toBeVisible();
  await recipient.bringToFront();
  await recipient.getByRole("combobox", { name: "Conversation message", exact: true }).click();
  expect((await request.post(`${fixture}/peer-message?body=Already%20reading%20desktop`)).ok()).toBe(true);
  await expect(recipient.getByRole("log").getByText("Already reading desktop", { exact: true })).toBeVisible();
  await expect.poll(count).toBe(1);
  expect((await request.post(`${fixture}/peer-message?author=human&body=Own%20desktop%20message`)).ok()).toBe(true);
  await expect(recipient.getByRole("log").getByText("Own desktop message", { exact: true })).toBeVisible();
  await expect.poll(count).toBe(1);
  // Reload reconciles historical messages silently, then resumes live delivery.
  await recipient.reload({ waitUntil: "domcontentloaded" });
  await expect(recipient.getByLabel("Live updates live")).toBeVisible();
  expect(await banners(recipient)).toHaveLength(0);
  await agents(recipient, workspace.name);
  const next = await settings(recipient, workspace.name);
  await next.getByLabel("Desktop notifications", { exact: true }).selectOption("off");
  await backToConversation(recipient);
  const before = await count();
  expect((await request.post(`${fixture}/peer-message?body=Disabled%20desktop%20message`)).ok()).toBe(true);
  await expect.poll(() => recipient.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("minu-channels:desktop:"))?.[1])).toBe("off");
  await page.waitForTimeout(250);
  expect(await count()).toBe(before);
  await peer.close();
});

test("an unfocused window gets a banner for the conversation still on screen", async ({ context, page, request }) => {
  await mockNotifications(context);
  const { workspace } = await setup(page, request);
  const dialog = await settings(page, workspace.name);
  await dialog.getByLabel("Desktop notifications", { exact: true }).selectOption("all");
  const preview = dialog.getByRole("checkbox", { name: "Show message previews" });
  await expect(preview).not.toBeChecked();
  await preview.check();
  await expect(dialog.getByText(/on your lock screen/)).toBeVisible();
  await backToConversation(page);
  await page.getByRole("combobox", { name: "Conversation message", exact: true }).click();
  // Headless pages can all report focus. Simulate switching to another app
  // without leaving this conversation or hiding the document.
  await page.evaluate(() => {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
    window.dispatchEvent(new Event("blur"));
  });
  expect((await request.post(`${fixture}/peer-message?body=Unfocused%20window`)).ok()).toBe(true);
  await expect(page.getByRole("log").getByText("Unfocused window", { exact: true })).toBeVisible();
  await expect.poll(() => banners(page)).toHaveLength(1);
  expect((await banners(page))[0].options.body).toBe("Unfocused window · Browser Test");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect((await request.post(`${fixture}/peer-message?body=Hidden%20window`)).ok()).toBe(true);
  await expect.poll(() => banners(page)).toHaveLength(2);
  await expect(page.getByLabel("Live updates live")).toBeVisible();
});

test("desktop banners reach unread messages covered by Search and resume suppression after closing it", async ({ context, page, request }) => {
  await mockNotifications(context);
  const { workspace, primary, destination } = await setup(page, request);
  const human = primary.participants.find(({ type }) => type === "human")!;
  const preferences = await settings(page, workspace.name);
  await preferences.getByLabel("Desktop notifications", { exact: true }).selectOption("all");
  await backToConversation(page);
  const peer = await context.newPage();
  try {
    await peer.goto(new URL(destination, page.url()).href);
    await expect(peer.getByLabel("Live updates live")).toBeVisible();
    await agents(peer, workspace.name);
    await peer.evaluate(() => {
      Object.defineProperty(document, "hasFocus", { value: () => false, configurable: true });
      window.dispatchEvent(new Event("blur"));
    });
    await page.bringToFront();
    await page.getByRole("combobox", { name: "Conversation message", exact: true }).click();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const viewing = () => page.evaluate(({ identityId, conversationId }) => {
      const state = JSON.parse(localStorage.getItem(`minu-channels:desktop-viewing:${identityId}`) ?? "null");
      return Boolean(state?.ids?.includes(conversationId));
    }, { identityId: human.id, conversationId: primary.id });
    const count = async () => (await banners(page)).length + (await banners(peer)).length;
    await expect.poll(viewing).toBe(true);
    await page.getByRole("button", { name: `Search ${workspace.name}`, exact: true }).click();
    const search = page.getByRole("dialog", { name: `Search ${workspace.name}`, exact: true });
    await expect(search).toBeVisible();
    // Clear cross-tab reading presence before any message arrives; relying on
    // the covered tab's live callback would race another tab's delivery claim.
    await expect.poll(viewing).toBe(false);
    const response = await request.post(`${fixture}/peer-message?body=Unread%20reply%20behind%20Search`);
    expect(response.ok()).toBe(true);
    const { messages: [covered] } = await response.json();
    await expect.poll(count).toBe(1);
    const { summaries } = await (await request.get(`${api}/identities/me/inbox`, { headers: { "x-minu-actor-id": human.id } })).json();
    const summary = summaries.find((item: { conversationId: string }) => item.conversationId === primary.id);
    expect(summary.count).toBeGreaterThan(0);
    expect(summary.readSequence).toBeLessThan(covered.sequence);
    await search.getByRole("button", { name: "Close search", exact: true }).click();
    await expect(search).toHaveCount(0);
    await expect.poll(viewing).toBe(true);
    const visibleResponse = await request.post(`${fixture}/peer-message?body=Visible%20reply%20after%20Search`);
    expect(visibleResponse.ok()).toBe(true);
    const { messages: [visible] } = await visibleResponse.json();
    await expect(page.getByRole("log").getByText("Visible reply after Search", { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(({ identityId, messageId }) =>
      JSON.parse(localStorage.getItem(`minu-channels:desktop-delivered:${identityId}`) ?? "[]").includes(messageId),
    { identityId: human.id, messageId: visible.id })).toBe(true);
    expect(await count()).toBe(1);
  } finally { await peer.close(); }
});

test("desktop banner click reveals a covered message in the same Conversation", async ({ context, page, request }) => {
  await mockNotifications(context);
  const { workspace, primary } = await setup(page, request);
  const preferences = await settings(page, workspace.name);
  await preferences.getByLabel("Desktop notifications", { exact: true }).selectOption("all");
  await backToConversation(page);
  await page.getByRole("button", { name: `Search ${workspace.name}`, exact: true }).click();
  const search = page.getByRole("dialog", { name: `Search ${workspace.name}`, exact: true });
  await expect(search).toBeVisible();
  const response = await request.post(`${fixture}/peer-message?body=Open%20this%20covered%20message`);
  expect(response.ok()).toBe(true);
  const { messages: [message] } = await response.json();
  await expect.poll(() => banners(page)).toHaveLength(1);
  await page.evaluate(() => (window as unknown as MockWindow).__desktopBanners[0].onclick!());
  await expect(search).toHaveCount(0);
  await expect(page).toHaveURL(url => url.pathname === canonicalBrowserPath(`/app/workspaces/${workspace.id}/conversations/${primary.id}`)
    && url.hash === `#message-${message.sequence}`);
  await expect(page.getByRole("log").getByText("Open this covered message", { exact: true })).toBeVisible();
});

test("desktop thread banners follow pane ownership and open the exact reply in its parent", async ({ context, page, request }) => {
  await mockNotifications(context);
  const { workspace, primary } = await setup(page, request);
  const dialog = await settings(page, workspace.name);
  await dialog.getByLabel("Desktop notifications", { exact: true }).selectOption("mentions");
  await backToConversation(page);
  const human = primary.participants.find(({ type }) => type === "human")!;
  const agent = primary.participants.find(({ type }) => type === "agent")!;
  const rootResponse = await request.post(`${api}/conversations/${primary.id}/messages`, { data: { participantId: human.id, body: "Desktop thread root" } });
  expect(rootResponse.ok()).toBe(true);
  const { message: root } = await rootResponse.json();
  const response = await request.post(`${api}/conversations/${primary.id}/threads`, { data: { actorIdentityId: human.id, rootMessageId: root.id } });
  expect(response.ok()).toBe(true);
  const { thread } = await response.json();
  await page.getByRole("button", { name: `Open actions for message ${root.sequence}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Open thread", exact: true }).click();
  const panel = page.getByRole("region", { name: "Thread", exact: true });
  await expect(panel.getByLabel("Live updates live")).toBeVisible();
  await panel.getByRole("combobox", { name: "Thread reply", exact: true }).click();
  const send = async (body: string) => {
    const response = await request.post(`${api}/conversations/${thread.id}/messages`, { data: { participantId: agent.id, body } });
    expect(response.ok()).toBe(true);
    return (await response.json()).message as { sequence: number };
  };
  await send("Thread currently being read");
  await expect(panel.getByRole("log").getByText("Thread currently being read", { exact: true })).toBeVisible();
  expect(await banners(page)).toHaveLength(0);
  // A visible thread can still be unread when the person is using its parent pane.
  await page.getByRole("button", { name: "Split view", exact: true }).click();
  await page.getByRole("menuitem", { name: primary.name, exact: true }).click();
  await page.getByRole("combobox", { name: "Conversation message", exact: true }).click();
  await send("Reply in the inactive thread pane");
  await expect.poll(() => banners(page)).toHaveLength(1);
  await panel.getByRole("combobox", { name: "Thread reply", exact: true }).click();
  await send("Reply in the active thread pane");
  await expect(panel.getByRole("log").getByText("Reply in the active thread pane", { exact: true })).toBeVisible();
  expect(await banners(page)).toHaveLength(1);
  // Headless Chromium keeps focus emulation enabled across tabs. Model a real
  // background tab's focus change while retaining the actual live connection.
  await page.evaluate(() => {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
    window.dispatchEvent(new Event("blur"));
  });
  const backgroundReply = await send("Background desktop thread reply");
  await expect.poll(() => banners(page)).toHaveLength(2);
  expect((await banners(page))[1]).toMatchObject({
    title: "Builder Agent · #browser-collaboration · Thread",
    options: { body: "Thread reply · Browser Test" },
  });
  await page.evaluate(() => (window as unknown as MockWindow).__desktopBanners[1].onclick!());
  await expect(page).toHaveURL(url => url.pathname === canonicalBrowserPath(`/app/workspaces/${workspace.id}/conversations/${primary.id}`)
    && url.searchParams.get("threadId") === thread.id && url.searchParams.get("threadMessage") === String(backgroundReply.sequence)
    && url.hash === `#message-${root.sequence}`);
  await expect(panel.getByRole("log").getByText("Background desktop thread reply", { exact: true })).toBeVisible();
});
