import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const conversationsBase = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixtureBase = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

async function launchAuthenticated(page: Page, request: APIRequestContext, destination: string) {
  const response = await request.get(`${fixtureBase}/control-launch?destination=${encodeURIComponent(destination)}`);
  const { launchUrl } = await response.json() as { launchUrl: string };
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });
}

// Browser pages do not carry the fixture service credential; API reads below do.
test.use({ extraHTTPHeaders: {} });

test("real terminal serves an isolated preview, survives detach, and explicitly stops", async ({ page, request, context }, testInfo) => {
  // One session exercises two real PTYs, two previews and server shutdown.
  // Allow for slower CI workers without relaxing the individual assertions.
  test.setTimeout(60_000);
  const workspaces = (await (await request.get(`${conversationsBase}/workspaces`, { headers: { authorization: "Bearer browser-fixture-service-token" } })).json() as { workspaces: Array<{ id: string }> }).workspaces;
  const workspaceId = workspaces[0]!.id;
  const conversation = (await (await request.get(`${conversationsBase}/workspaces/${workspaceId}/conversations`, { headers: { authorization: "Bearer browser-fixture-service-token" } })).json() as { conversations: Array<{ id: string; name: string }> }).conversations.find(item => item.name === "browser-collaboration")!;
  await launchAuthenticated(page, request, `/app/workspaces/${workspaceId}/conversations/${conversation.id}`);

  const pane = page.getByLabel("Conversation work pane");
  const created: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && /\/terminals$/.test(new URL(request.url()).pathname)) created.push(request.url()); });
  async function add(name: string) {
    await page.getByRole("button", { name: "Add work tab", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  await add("New terminal");
  await expect(pane.getByRole("tab", { name: "Terminal 1", exact: true })).toHaveAttribute("aria-selected", "true");
  const terminal = page.getByLabel("Interactive terminal");
  await expect(terminal).toBeVisible();
  await terminal.locator("textarea").pressSequentially("printf '%s%s\\n' __BROWSER_ PTY__");
  await terminal.locator("textarea").press("Enter");
  await expect(terminal.locator(".xterm-rows")).toContainText("__BROWSER_PTY__");

  // A sidebar visit should hide the entire strip without starting a new PTY.
  await page.getByRole("link", { name: /^alternate-collaboration/ }).first().click();
  await expect(pane.getByRole("tab", { name: "alternate-collaboration" })).toBeVisible();
  await expect(pane.getByRole("tab", { name: "Terminal 1" })).toHaveCount(0);
  await page.getByRole("link", { name: /^browser-collaboration/ }).first().click();
  await expect(terminal).toBeVisible();
  await expect(terminal.locator(".xterm-rows")).toContainText("__BROWSER_PTY__");
  expect(created).toHaveLength(1);

  const chat = pane.getByRole("tab", { name: conversation.name, exact: true });
  await chat.click();
  await expect(terminal).toBeHidden();
  await pane.getByRole("button", { name: "Split view" }).click();
  await page.getByRole("menuitem", { name: "Terminal 1", exact: true }).click();
  await expect(pane.getByRole("tabpanel")).toHaveCount(2);
  await page.getByRole("separator", { name: "Resize conversation panes" }).press("ArrowRight");
  await terminal.locator("textarea").pressSequentially("printf '%s%s\\n' __RESIZED_ PTY__");
  await terminal.locator("textarea").press("Enter");
  await expect(terminal.locator(".xterm-rows")).toContainText("__RESIZED_PTY__");
  await pane.locator('.work-tab-group[data-side="right"]').getByRole("button", { name: "List open tabs" }).click();
  await page.getByRole("menuitem", { name: "Combine panes" }).click();
  await expect(pane.getByRole("tab", { name: "Terminal 1", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(created).toHaveLength(1);
  await expect(page.getByLabel("Interactive terminal").locator(".xterm-rows")).toContainText("__BROWSER_PTY__");

  const requestedPreviewPort = Number(process.env.MINU_TEST_PREVIEW_PORT ?? 0);
  const html = `<h1>PTY app ready</h1><output id="storage"></output><button id="popup">Try popup</button><output id="popup-result"></output><script>try { document.getElementById("storage").textContent = "ambient=" + localStorage.getItem("ambient-preview"); } catch(e) { document.getElementById("storage").textContent = "blocked:" + e.name; } document.getElementById("popup").onclick = () => { const popup = window.open("/popup", "_blank"); document.getElementById("popup-result").textContent = popup === null ? "blocked" : "opened"; };</script>`;
  const app = `let popups=0;require("http").createServer((q,s)=>{if(q.url==="/stats"){s.setHeader("content-type","application/json");s.end(JSON.stringify({popups}));return;}if(q.url==="/popup")popups++;s.setHeader("content-type","text/html");s.end(${JSON.stringify(html)}+"<pre>cookie="+(q.headers.cookie||"")+";authorization="+(q.headers.authorization||"")+";referer="+(q.headers.referer||"")+"</pre>")}).listen(${requestedPreviewPort},"127.0.0.1",function(){console.log("__PREVIEW_PORT__"+this.address().port+"__")})`;
  const activeTerminal = page.getByLabel("Interactive terminal");
  await activeTerminal.locator("textarea").focus();
  await page.keyboard.insertText(`node -e '${app}'`);
  await activeTerminal.locator("textarea").press("Enter");
  await expect(activeTerminal.locator(".xterm-rows")).toContainText(/__PREVIEW_PORT__\d+__/);
  const previewPort = Number((await activeTerminal.locator(".xterm-rows").innerText()).match(/__PREVIEW_PORT__(\d+)__/)![1]);
  const previewUrl = `http://preview.minu-channels.localhost:${previewPort}/`;
  await expect.poll(async () => { try { return (await request.get(`http://127.0.0.1:${previewPort}`)).status(); } catch { return 0; } }).toBe(200);
  // Same-site subdomain plus explicit Lax eligibility: prove this actual browser
  // sends the controlled cookie in an otherwise identical non-credentialless frame.
  await context.addCookies([{ name: "minu_local_session_probe", value: "private-preview-probe", url: previewUrl, sameSite: "Lax" }]);
  const ordinaryPage = await context.newPage();
  await ordinaryPage.goto(previewUrl);
  await expect(ordinaryPage.locator("pre")).toContainText("minu_local_session_probe=private-preview-probe");
  expect(await ordinaryPage.evaluate(() => {
    localStorage.setItem("ambient-preview", "ambient-value");
    return localStorage.getItem("ambient-preview");
  })).toBe("ambient-value");
  await ordinaryPage.close();
  await page.evaluate(url => {
    const frame = document.createElement("iframe");
    frame.id = "ordinary-preview-control";
    frame.sandbox.value = "allow-forms allow-modals allow-scripts";
    frame.referrerPolicy = "no-referrer";
    frame.src = url;
    document.body.append(frame);
  }, previewUrl);
  await expect(page.frameLocator("#ordinary-preview-control").locator("pre")).toContainText("minu_local_session_probe=private-preview-probe");
  await page.locator("#ordinary-preview-control").evaluate(frame => frame.remove());
  await add("New preview");
  const url = page.getByRole("textbox", { name: "Preview URL" });
  await url.fill("http://example.com");
  await expect(page.getByText("Remote previews must use HTTPS.")).toBeVisible();
  await expect(pane.getByRole("button", { name: "Open preview", exact: true })).toBeDisabled();
  await url.fill(previewUrl);
  await pane.getByRole("button", { name: "Open preview", exact: true }).click();
  const panel = pane.getByRole("tabpanel");
  const frame = panel.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "allow-forms allow-modals allow-scripts");
  await expect(frame).toHaveAttribute("credentialless", "");
  await expect(frame.contentFrame().getByRole("heading")).toHaveText("PTY app ready");
  await expect(frame.contentFrame().locator("pre")).toHaveText("cookie=;authorization=;referer=");
  const preview = frame.contentFrame();
  await expect(preview.locator("#storage")).toHaveText("blocked:SecurityError");
  const pageCount = context.pages().length;
  await preview.getByRole("button", { name: "Try popup" }).click();
  await expect(preview.locator("#popup-result")).toHaveText("blocked");
  expect(context.pages()).toHaveLength(pageCount);
  expect(await (await request.get(`http://127.0.0.1:${previewPort}/stats`)).json()).toEqual({ popups: 0 });
  // Add a second preview without replacing the first page or its draft.
  await url.fill(previewUrl + "unfinished");
  await add("New preview");
  await pane.getByRole("textbox", { name: "Preview URL" }).fill(previewUrl + "second");
  await pane.getByRole("button", { name: "Open preview", exact: true }).click();
  await expect(pane.getByRole("tabpanel").locator("iframe").contentFrame().getByRole("heading")).toHaveText("PTY app ready");
  const second = pane.getByRole("tab", { name: /second · preview\.minu-channels\.localhost/ });
  await second.press("Home");
  await expect(chat).toBeFocused();
  await chat.press("ArrowRight");
  await expect(pane.getByRole("tab", { name: "Terminal 1", exact: true })).toBeFocused();
  await pane.getByRole("tab", { name: "Terminal 1", exact: true }).press("ArrowRight");
  await expect(pane.getByRole("textbox", { name: "Preview URL" })).toHaveValue(previewUrl + "unfinished");
  // Switching kept the first iframe alive: its earlier popup result is still present.
  await expect(pane.getByRole("tabpanel").locator("iframe").contentFrame().locator("#popup-result")).toHaveText("blocked");
  await expect(pane.getByRole("tablist", { name: "Work tabs" }).getByRole("tab")).toHaveCount(4);
  await pane.getByRole("textbox", { name: "Preview URL" }).fill(previewUrl);
  await page.screenshot({ path: testInfo.outputPath("work-tabs.png") });
  await pane.getByRole("tab", { name: /second · preview\.minu-channels\.localhost/ }).click();
  await pane.getByRole("tab", { name: /second · preview\.minu-channels\.localhost/ }).press("Delete");
  await expect(pane.getByRole("tab", { name: /preview\.minu-channels\.localhost/ })).toBeFocused();
  await pane.getByRole("textbox", { name: "Preview URL" }).fill(previewUrl);
  await page.getByRole("button", { name: "Reload preview" }).click();
  await expect(frame.contentFrame().getByRole("heading")).toHaveText("PTY app ready");

  await pane.getByRole("tab", { name: "Terminal 1", exact: true }).click();
  await pane.getByRole("button", { name: "Close Terminal 1", exact: true }).click();
  await expect(pane.getByRole("tab", { name: "Terminal 1", exact: true })).toHaveCount(0);
  expect((await request.get(`http://127.0.0.1:${previewPort}`)).status()).toBe(200);
  // A deliberately closed terminal stays closed after hiding/reopening the pane.
  await chat.click();
  await pane.getByRole("tab", { name: /preview\.minu-channels\.localhost/ }).click();
  await expect(pane.getByRole("tab", { name: "Terminal 1", exact: true })).toHaveCount(0);
  await expect(pane.getByRole("textbox", { name: "Preview URL" })).toHaveValue(previewUrl);
  await add("Reopen Terminal 1");
  await expect(pane.getByRole("tab", { name: "Terminal 1", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(created).toHaveLength(1);
  // A second independent PTY shares the strip and has its own explicit Stop.
  await add("New terminal");
  await expect(pane.getByRole("tab", { name: "Terminal 2", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(pane.getByRole("status").filter({ hasText: /^stopped$/ })).toBeVisible();
  await pane.getByRole("button", { name: "Close Terminal 2", exact: true }).click();
  await pane.getByRole("tab", { name: "Terminal 1", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(pane.getByRole("status").filter({ hasText: /^stopped$/ })).toBeVisible();
  expect(created).toHaveLength(2);
  await expect.poll(async () => { try { await request.get(`http://127.0.0.1:${previewPort}`, { timeout: 500 }); return false; } catch { return true; } }).toBe(true);
  // One representative narrow-screen access check, without repeating the action matrix.
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(pane).toBeVisible();
  await expect(pane.getByRole("button", { name: "Add work tab" })).toBeInViewport();
  expect(await pane.evaluate(element => element.getBoundingClientRect().width)).toBeLessThanOrEqual(600);
  const publicMessages = await request.get(`${conversationsBase}/conversations/${conversation.id}/messages`, { headers: { authorization: "Bearer browser-fixture-service-token" } });
  expect(await publicMessages.text()).not.toContain("__BROWSER_PTY__");
});
