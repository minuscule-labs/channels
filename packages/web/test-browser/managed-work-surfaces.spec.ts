import { test, expect } from "@playwright/test";
import { createServer, type Server } from "node:http";

const core = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
const control = `http://127.0.0.1:${process.env.MINU_TEST_CONTROL_PORT ?? 58411}`;
const sitePort = Number(process.env.MINU_TEST_MANAGED_SITE_PORT ?? 58417);
let site: Server;
test.use({ extraHTTPHeaders: {} });
test.beforeAll(async () => {
  site = createServer((_req, res) => {
    res.setHeader("content-type", "text/html"); res.setHeader("content-security-policy", "frame-ancestors 'none'");
    res.end(`<style>body{font:18px sans-serif}input{position:absolute;left:20px;top:20px;width:280px;height:35px}button{position:absolute;left:20px;top:80px;width:150px;height:40px}h1{position:absolute;left:20px;top:140px}</style><input aria-label="Shared value"><button onclick="document.querySelector('h1').textContent=document.querySelector('input').value">Apply value</button><h1>Managed page ready</h1>`);
  });
  await new Promise<void>(r => site.listen(sitePort, "127.0.0.1", r));
});
test.afterAll(async () => { await new Promise<void>(r => site.close(() => r())); });

test("human and agent share managed page and terminal, control takeover fences stale input", async ({ page, request }, testInfo) => {
  const serviceHeaders = { authorization: "Bearer browser-fixture-service-token" };
  const workspace = (await (await request.get(`${core}/workspaces`, { headers: serviceHeaders })).json()).workspaces[0];
  const conversation = (await (await request.get(`${core}/workspaces/${workspace.id}/conversations`, { headers: serviceHeaders })).json()).conversations.find((c: any) => c.name === "alternate-collaboration");
  const launch = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(`/app/workspaces/${workspace.id}/conversations/${conversation.id}`)}`)).json();
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    (window as any).__surfaceSockets = [];
    window.WebSocket = class extends NativeSocket { constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); (window as any).__surfaceSockets.push(this); } };
  });
  await page.goto(launch.launchUrl, { waitUntil: "domcontentloaded" });
  const issue = await page.evaluate(async ({ workspaceId, conversationId }) => {
    const response = await fetch(`/local/workspaces/${workspaceId}/agent-credentials`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: `ui_managed_${crypto.randomUUID().replaceAll("-", "")}`, name: "Managed fixture key", capabilities: ["terminal.control", "browser.control"], scope: { mode: "locked", conversationId, includeThreads: false } }) });
    if (response.status !== 201) throw new Error(`Fixture key creation ${response.status}`);
    return response.json();
  }, { workspaceId: workspace.id, conversationId: conversation.id });
  const agent = async (kind: "terminal" | "browser", input: Record<string, unknown>, expected = 200) => {
    const response = await request.post(`${control}/api/agent/v1/work-surfaces/${kind}`, { headers: { authorization: `Bearer ${issue.secret}` }, data: { conversationId: conversation.id, ...input } });
    expect(response.status()).toBe(expected); return response.json();
  };
  const browserSnapshot = async () => {
    let snapshot: any;
    await expect.poll(async () => {
      const response = await request.post(`${control}/api/agent/v1/work-surfaces/browser`, { headers: { authorization: `Bearer ${issue.secret}` }, data: { conversationId: conversation.id, operation: "snapshot", sessionId: browser.id } });
      const body = await response.json();
      // Navigation may replace the document during a read. Retry only the
      // documented snapshot-readiness responses, never actions or auth failures.
      if (response.status() === 409 && ["Page snapshot unavailable", "Page changed during snapshot; retry", "Browser changed while capturing; retry"].includes(body.error)) return false;
      expect(response.status()).toBe(200);
      snapshot = body; return true;
    }).toBe(true);
    return snapshot;
  };
  const pane = page.getByLabel("Conversation work pane");
  const add = async (name: string) => { await pane.getByRole("button", { name: "Add work tab", exact: true }).click(); await page.getByRole("menuitem", { name, exact: true }).click(); };
  await add("New browser");
  await expect(pane.getByRole("img", { name: "Managed browser live page" })).toBeVisible();
  await pane.getByRole("textbox", { name: "Managed browser URL", exact: true }).fill(`http://127.0.0.1:${sitePort}`);
  await pane.getByRole("button", { name: "Navigate browser" }).click();
  const browser = (await agent("browser", { operation: "list" })).sessions[0];
  await expect(pane.getByRole("tab", { selected: true })).toHaveAttribute("id", new RegExp(browser.id));
  await expect.poll(async () => (await browserSnapshot()).text).toContain("Managed page ready");
  const rendered = await browserSnapshot();
  await expect(pane.getByRole("img", { name: "Managed browser live page" })).toHaveAttribute("data-frame-epoch", String(rendered.session.inputEpoch));
  const click = async (x: number, y: number) => {
    const image = pane.getByRole("img", { name: "Managed browser live page" });
    const box = (await image.boundingBox())!;
    const scale = Math.min(box.width / 1024, box.height / 720);
    await image.click({ position: { x: (box.width - 1024 * scale) / 2 + x * scale, y: (box.height - 720 * scale) / 2 + y * scale } });
  };
  await click(80, 35);
  await pane.getByRole("textbox", { name: "Managed browser keyboard input", exact: true }).evaluate(element => {
    const data = new DataTransfer(); data.setData("text/plain", "Human on same page"); element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.keyboard.type("!");
  await pane.getByRole("textbox", { name: "Managed browser keyboard input", exact: true }).evaluate(element => {
    element.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, "文");
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", isComposing: true, data: "文" }));
    element.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "文" }));
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromComposition", data: "文" }));
  });
  await click(70, 100);
  await expect.poll(async () => (await browserSnapshot()).text).toContain("Human on same page!文");
  await pane.getByRole("button", { name: "Release browser control" }).click();
  const browserLease = (await agent("browser", { operation: "claim", sessionId: browser.id })).lease;
  await expect(pane.getByRole("status")).toContainText("Agent controlling");
  const before = await pane.getByRole("img", { name: "Managed browser live page" }).getAttribute("src");
  const frameEpoch = (await browserSnapshot()).session.inputEpoch;
  for (const input of [{ action: "click", x: 80, y: 35 }, { action: "key", key: process.platform === "darwin" ? "Meta+A" : "Control+A" }, { action: "paste", text: "Agent on same page" }, { action: "click", x: 70, y: 100 }]) await agent("browser", { operation: "action", sessionId: browser.id, lease: browserLease, input: { ...input, frameEpoch } });
  await expect.poll(async () => (await browserSnapshot()).text).toContain("Agent on same page");
  await expect.poll(() => pane.getByRole("img", { name: "Managed browser live page" }).getAttribute("src")).not.toBe(before);
  await pane.getByRole("button", { name: "Take browser control" }).click();
  await expect(pane.getByRole("status")).toContainText("Human control");
  await agent("browser", { operation: "action", sessionId: browser.id, lease: browserLease, input: { action: "paste", text: "STALE", frameEpoch } }, 409);
  await add("New terminal");
  const terminal = pane.getByLabel("Interactive terminal");
  await expect(terminal.locator("textarea")).toBeVisible();
  await terminal.locator("textarea").pressSequentially("printf '%s%s\\n' __HUMAN_ SHARED__"); await terminal.locator("textarea").press("Enter");
  await expect(terminal.locator(".xterm-rows")).toContainText("__HUMAN_SHARED__");
  const terminalSession = (await agent("terminal", { operation: "list" })).sessions[0];
  await expect(pane.getByRole("tab", { selected: true })).toHaveAttribute("id", new RegExp(terminalSession.id));
  await expect.poll(async () => (await agent("terminal", { operation: "snapshot", sessionId: terminalSession.id })).output).toContain("__HUMAN_SHARED__");
  await pane.getByRole("button", { name: "Release terminal control" }).click();
  const terminalLease = (await agent("terminal", { operation: "claim", sessionId: terminalSession.id })).lease;
  await agent("terminal", { operation: "action", sessionId: terminalSession.id, lease: terminalLease, input: { action: "input", data: "printf '%s%s\\n' __AGENT_ SHARED__\n" } });
  await expect(terminal.locator(".xterm-rows")).toContainText("__AGENT_SHARED__");
  const oldConnections = await page.evaluate(() => (window as any).__surfaceSockets.length as number);
  await page.evaluate(() => { for (const ws of (window as any).__surfaceSockets as WebSocket[]) if (ws.url.includes('/terminals/') && ws.readyState === WebSocket.OPEN) ws.close(); });
  await expect.poll(() => page.evaluate(() => (window as any).__surfaceSockets.length as number)).toBeGreaterThan(oldConnections);
  await expect(pane.getByRole("status").filter({ hasText: "Connected" })).toBeVisible();
  await expect.poll(async () => (await terminal.locator(".xterm-rows").innerText()).match(/__AGENT_SHARED__/g)?.length ?? 0).toBe(1);
  await pane.getByRole("button", { name: "Take terminal control" }).click();
  await expect(pane.getByRole("status").filter({ hasText: "Human terminal control" })).toBeVisible();
  await agent("terminal", { operation: "action", sessionId: terminalSession.id, lease: terminalLease, input: { action: "input", data: "echo STALE\n" } }, 409);
  await pane.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(pane.getByText("stopped", { exact: true })).toBeVisible();
  await pane.getByRole("tab", { name: /^Browser(?: · .*)?$/ }).click();
  await expect(pane.getByRole("img", { name: "Managed browser live page" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("managed-shared-surface.png") });
  await pane.getByRole("button", { name: "Close browser page" }).click();
  await expect(pane.getByText("Browser page closed. Create a new browser from +.")).toBeVisible();
});

test("native terminal approval opens beside chat, hands off input and revokes sharing without Stop", async ({ page, request }, testInfo) => {
  const headers = { authorization: "Bearer browser-fixture-service-token" };
  const workspace = (await (await request.get(`${core}/workspaces`, { headers })).json()).workspaces[0];
  const conversation = (await (await request.get(`${core}/workspaces/${workspace.id}/conversations`, { headers })).json()).conversations
    .find((c: { name: string }) => c.name === "alternate-collaboration");
  const destination = `/app/workspaces/${workspace.id}/conversations/${conversation.id}`;
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
  const pane = page.getByLabel("Conversation work pane");
  const terminal = page.getByLabel("Interactive terminal");
  const opening = request.post(`${fixture}/native-terminal`);
  await expect(pane.getByLabel("Terminal access request")).toContainText("Allow Builder", { timeout: 10000 });
  await expect(terminal).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("terminal-request.png") });
  await pane.getByRole("button", { name: "Allow terminal" }).click();
  expect((await opening).status()).toBe(200);
  await expect(terminal.locator(".xterm-rows")).toContainText("Choose color:");
  await expect(pane.getByRole("tabpanel")).toHaveCount(2);
  await expect(pane.getByText(/Agent controls terminal/)).toBeVisible();
  await pane.getByRole("button", { name: "Take terminal control" }).click();
  await expect(pane.getByText(/Human terminal control/)).toBeVisible();
  await terminal.locator("textarea").pressSequentially("TEAL");
  await terminal.locator("textarea").press("Enter");
  const read = async () => (await request.post(`${fixture}/native-terminal?read`)).status();
  await expect.poll(read).toBe(200);
  await page.screenshot({ path: testInfo.outputPath("terminal-handoff.png") });
  const claim = async () => (await request.post(`${fixture}/native-terminal?claim`)).status();
  expect(await claim()).toBe(409);
  await pane.getByRole("button", { name: "Release terminal control" }).click();
  await expect(pane.getByText(/Input available/)).toBeVisible();
  expect(await claim()).toBe(200);
  await expect(pane.getByText(/Agent controls terminal/)).toBeVisible();
  await pane.getByRole("button", { name: "Stop sharing" }).click();
  await expect.poll(read).toBe(403);
  await expect(pane.getByRole("button", { name: "Stop sharing" })).toHaveCount(0);
  await expect(terminal).toBeVisible();
  await pane.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(pane.getByText("stopped", { exact: true })).toBeVisible();
});
