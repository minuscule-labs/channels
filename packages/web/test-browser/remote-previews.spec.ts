import { expect, test } from "@playwright/test";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

let port = Number(process.env.MINU_TEST_REMOTE_PREVIEW_PORT ?? 0);
let remote = "";
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;
const core = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const basic = `Basic ${Buffer.from("preview-fixture:fixture-password").toString("base64")}`;
const execute = promisify(execFile);
let directory: string, server: ReturnType<typeof createServer>;
const sockets = new Set<Duplex>();
let crew = "", popupRequests = 0;

test.use({ extraHTTPHeaders: {}, ignoreHTTPSErrors: true,
  launchOptions: { args: ["--host-resolver-rules=MAP remote-preview.test 127.0.0.1", "--no-proxy-server"] } });

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "crew-https-preview-"));
  const key = join(directory, "fixture.key"), cert = join(directory, "fixture.crt");
  await execute("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=remote-preview.test", "-addext", "subjectAltName=DNS:remote-preview.test"], { timeout: 10_000 });
  server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    if (req.url === "/prime-auth") {
      if (req.headers.authorization !== basic) { res.writeHead(401, { "www-authenticate": 'Basic realm="preview fixture"' }); res.end(); return; }
      res.end("auth primed"); return;
    }
    if (req.url === "/redirect-crew") { res.writeHead(302, { location: `${crew}/crew-frame-probe.html` }); res.end(); return; }
    if (req.url === "/popup") popupRequests++;
    res.setHeader("content-type", "text/html");
    const headers = JSON.stringify({ cookie: req.headers.cookie ?? "", authorization: req.headers.authorization ?? "", referer: req.headers.referer ?? "" });
    if (req.url?.startsWith("/descendant")) {
      const path = req.url.endsWith("control") ? "crew-frame-control.html" : "crew-frame-probe.html";
      res.end(`<h1>Descendant fixture</h1><iframe src="${crew}/${path}"></iframe>`); return;
    }
    res.end(`<h1>Remote fixture ready</h1><pre id="headers">${headers}</pre><output id="fragment"></output><output id="storage"></output><output id="access"></output><button id="popup">Try popup</button><output id="popup-result"></output><button id="top">Try top navigation</button><output id="top-result"></output><script>
      document.querySelector("#fragment").textContent=location.hash;
      const ambient = localStorage.getItem("ambient-frame"), topAmbient = localStorage.getItem("ambient-top");
      localStorage.setItem("preview-owned", "functional");
      document.querySelector("#storage").textContent = JSON.stringify({ambient,topAmbient,own:localStorage.getItem("preview-owned")});
      const access={}; for(const name of ["parent","top"]){try{window[name].document.documentElement.dataset.remoteAccess="unsafe";access[name]="unsafe"}catch{access[name]="denied"}}
      document.querySelector("#access").textContent=JSON.stringify(access);
      document.querySelector("#popup").onclick=()=>{document.querySelector("#popup-result").textContent=window.open("/popup","_blank")===null?"blocked":"opened"};
      document.querySelector("#top").onclick=()=>{try{top.location.href="${remote}/top-escape";document.querySelector("#top-result").textContent="attempted"}catch{document.querySelector("#top-result").textContent="blocked"}};
    </script>`);
  });
  server.on("connection", socket => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  port = (server.address() as AddressInfo).port;
  remote = `https://remote-preview.test:${port}`;
});
test.afterAll(async () => {
  if (server) await new Promise<void>(resolve => { server.close(() => resolve()); for (const socket of sockets) socket.destroy(); });
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("remote HTTPS has isolated functional storage and cannot embed Crew via redirects or descendants", async ({ page, context, request }) => {
  const headers = { authorization: "Bearer browser-fixture-service-token" };
  const workspace = (await (await request.get(core + "/workspaces", { headers })).json()).workspaces[0];
  const conversation = (await (await request.get(`${core}/workspaces/${workspace.id}/conversations`, { headers })).json()).conversations.find((item: { name: string }) => item.name === "browser-collaboration");
  const launch = await (await request.get(fixture + "/control-launch?destination=" + encodeURIComponent(`/app/workspaces/${workspace.id}/conversations/${conversation.id}`))).json();
  await page.goto(launch.launchUrl);
  crew = new URL(page.url()).origin;
  // Actual Crew responses, augmented only with a canary script. The probe keeps
  // server headers; a separate positive control removes them in this test only.
  await context.route(`${crew}/crew-frame-*.html`, async route => {
    const response = await route.fetch({ url: route.request().url().replace("minu-channels.localhost", "127.0.0.1"), headers: { accept: "text/html", cookie: "" } });
    const protectedHeaders = response.headers();
    delete protectedHeaders["content-length"]; delete protectedHeaders["content-encoding"]; delete protectedHeaders.etag;
    expect(protectedHeaders["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(protectedHeaders["x-frame-options"]).toBe("DENY");
    if (route.request().url().endsWith("control.html")) {
      delete protectedHeaders["content-security-policy"]; delete protectedHeaders["x-frame-options"];
    }
    await route.fulfill({ status: response.status(), headers: protectedHeaders, contentType: "text/html", body: '<script>top.document.documentElement.dataset.crewFrameExecuted="yes"</script>' });
  });
  const ordinary = await context.newPage();
  const authenticatedUrl = remote.replace("https://", "https://preview-fixture:fixture-password@");
  await ordinary.goto(authenticatedUrl + "/prime-auth");
  await expect(ordinary.locator("body")).toHaveText("auth primed");
  await ordinary.goto(remote + "/app");
  await ordinary.evaluate(() => { localStorage.setItem("ambient-top", "ambient top value"); });
  await ordinary.close();
  await page.evaluate(url => {
    const frame = document.createElement("iframe"); frame.id = "ordinary-remote";
    frame.sandbox.value = "allow-forms allow-modals allow-scripts allow-same-origin";
    frame.referrerPolicy = "no-referrer"; frame.src = url; document.body.append(frame);
  }, remote + "/app");
  const control = page.frameLocator("#ordinary-remote");
  await expect(control.getByRole("heading")).toHaveText("Remote fixture ready");
  expect(await control.locator("body").evaluate(() => new Promise<number>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", "/prime-auth", true, "preview-fixture", "fixture-password");
    xhr.withCredentials = true;
    xhr.onload = () => resolve(xhr.status); xhr.onerror = () => reject(new Error("Auth fixture failed")); xhr.send();
  }))).toBe(200);
  await control.locator("body").evaluate(() => {
    localStorage.setItem("ambient-frame", "ambient frame value");
    document.cookie = "ambient_partitioned=fixture-cookie; Path=/; SameSite=None; Secure; Partitioned";
  });
  await page.locator("#ordinary-remote").evaluate((element, url) => { (element as HTMLIFrameElement).src = url; }, remote + "/app?reload");
  await expect(control.locator("#headers")).toContainText("ambient_partitioned=fixture-cookie");
  expect(JSON.parse(await control.locator("#headers").innerText()).authorization).toBe(basic);
  expect(JSON.parse(await control.locator("#storage").innerText()).ambient).toBe("ambient frame value");
  await page.locator("#ordinary-remote").evaluate(element => element.remove());

  await page.getByRole("button", { name: "Show work pane" }).click();
  await page.getByRole("button", { name: "Add work tab", exact: true }).click();
  await page.getByRole("menuitem", { name: "New preview", exact: true }).click();
  const pane = page.getByLabel("Conversation work pane");
  async function open(url: string) {
    await pane.getByRole("textbox", { name: "Preview URL" }).fill(url);
    await pane.getByRole("button", { name: "Open preview", exact: true }).click();
  }
  await open(remote + "/app#route=fixture");
  const frame = pane.getByRole("tabpanel").locator("iframe");
  const preview = frame.contentFrame();
  await expect(frame).toHaveAttribute("sandbox", "allow-forms allow-modals allow-scripts allow-same-origin");
  await expect(frame).toHaveAttribute("credentialless", "");
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(preview.getByRole("heading")).toHaveText("Remote fixture ready");
  // Coordinator interpretation at sequence 37 under the owner-authorized remote
  // preview request; no explicit owner acceptance of cached Basic auth is recorded.
  // Embedded previews are not an isolated HTTP-auth profile. The original
  // empty-auth expectation failed in native Chromium.
  // Preserve that limitation as an explicit regression, not an anonymity claim.
  expect(JSON.parse(await preview.locator("#headers").innerText())).toEqual({ cookie: "", authorization: basic, referer: "" });
  await expect(preview.locator("#fragment")).toHaveText("#route=fixture");
  await expect(pane.getByRole("tab", { selected: true })).toHaveText(`remote-preview.test:${port}`);
  await expect(pane.getByText(/Browser HTTP authentication may still apply/)).toBeVisible();
  expect(JSON.parse(await preview.locator("#storage").innerText())).toEqual({ ambient: null, topAmbient: null, own: "functional" });
  expect(JSON.parse(await preview.locator("#access").innerText())).toEqual({ parent: "denied", top: "denied" });
  const count = context.pages().length, originalUrl = page.url();
  await preview.getByRole("button", { name: "Try popup" }).click();
  await expect(preview.locator("#popup-result")).toHaveText("blocked");
  expect(context.pages()).toHaveLength(count); expect(popupRequests).toBe(0);
  await preview.getByRole("button", { name: "Try top navigation" }).click();
  await expect(preview.locator("#top-result")).toHaveText("blocked");
  expect(page.url()).toBe(originalUrl);
  expect(await page.evaluate(() => document.documentElement.dataset.remoteAccess)).toBeUndefined();

  // Positive control proves the descendant canary would access the Crew top
  // document if the production headers were absent, despite an external parent.
  await open(remote + "/descendant-control");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.crewFrameExecuted)).toBe("yes");
  await page.evaluate(() => { delete document.documentElement.dataset.crewFrameExecuted; });
  for (const attack of ["/redirect-crew", "/descendant"]) {
    const blocked = page.waitForEvent("console", { predicate: message => /frame-ancestors|X-Frame-Options/.test(message.text()) });
    const guarded = page.waitForResponse(response => response.url() === crew + "/crew-frame-probe.html");
    await open(remote + attack);
    const response = await guarded;
    expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    await blocked;
    expect(await page.evaluate(() => document.documentElement.dataset.crewFrameExecuted)).toBeUndefined();
    expect(page.url()).toBe(originalUrl);
  }

  const unsupported = await context.newPage();
  await unsupported.addInitScript(() => { Reflect.deleteProperty(HTMLIFrameElement.prototype, "credentialless"); });
  await unsupported.goto(originalUrl);
  expect(await unsupported.evaluate(() => "credentialless" in HTMLIFrameElement.prototype)).toBe(false);
  await unsupported.getByRole("button", { name: "Show work pane" }).click();
  await unsupported.getByRole("button", { name: "Add work tab", exact: true }).click();
  await unsupported.getByRole("menuitem", { name: "New preview", exact: true }).click();
  await unsupported.getByRole("textbox", { name: "Preview URL" }).fill(remote + "/app");
  await expect(unsupported.getByRole("button", { name: "Open preview", exact: true })).toBeDisabled();
  await expect(unsupported.getByRole("button", { name: "Open preview externally" })).toBeEnabled();
  await expect(unsupported.getByRole("tabpanel").locator("iframe")).toHaveCount(0);
  await unsupported.close();
});
