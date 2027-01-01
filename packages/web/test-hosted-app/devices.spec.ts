import { expect, test } from "@playwright/test";
import { createServer, type AddressInfo } from "node:net";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHostedProductApp } from "../../control/dist/src/hosted.js";
import { initDevice, openDevice } from "../../control/dist/src/host-device.js";
import { acknowledgeCode, fillAccount } from "../test-team-access/account";

test("device owner pairs, requests, approves and revokes without exposing private state", async ({ page }, info) => {
  // Isolate onboarding from the main hosted fixture, including its restore test.
  const listener = createServer();
  await new Promise<void>(done => listener.listen(0, "127.0.0.1", done));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>(done => listener.close(() => done()));
  const origin = "http://127.0.0.1:" + port;
  const directory = await mkdtemp(join(tmpdir(), "crew-devices-browser-"));
  const project = join(directory, "source"), device = join(directory, "device");
  let app: Awaited<ReturnType<typeof createHostedProductApp>> | undefined;
  try {
    await mkdir(project);
    app = await createHostedProductApp({ origin, port, webDirectory: fileURLToPath(new URL("../dist", import.meta.url)),
      dataDirectory: join(directory, "state"), workspaceRoot: project, runtimes: {},
      agents: [{ key: "builder", label: "Builder", adapter: "codex", connectedOnly: true }] });
    const begin = await initDevice(device, origin, project, "codex", "Studio laptop");
    const outgoing: string[] = [];
    page.on("request", req => {
      if (req.url().endsWith("/execution-hosts") && req.method() === "POST") outgoing.push(req.postData()!);
    });
    await page.goto(app.setupUrl!);
    await fillAccount(page, "setup", "owner", "Alex", "Hosted browser password 123!");
    await page.getByLabel("Workspace name", { exact: true }).fill("Studio");
    await page.getByRole("button", { name: "Create workspace", exact: true }).click();
    await acknowledgeCode(page);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Manage workspace agents").click();
    await page.getByRole("dialog").getByRole("button", { name: "Devices", exact: true }).click();
    await button("Pair device").click();
    const field = page.getByLabel("Public pairing request");
    await field.fill(JSON.stringify({ ...begin, privateKey: "never-send-this" }));
    await button("Create challenge").click();
    await expect(page.getByText(/Paste only the public request/)).toBeVisible();
    expect(outgoing).toHaveLength(0);
    await field.fill(JSON.stringify(begin));
    await button("Create challenge").click();
    async function download(name: string) {
      const file = page.waitForEvent("download");
      await button(name).click();
      return JSON.parse(await readFile(await (await file).path(), "utf8"));
    }
    const challenge = await download("Download challenge");
    const proof = await (await openDevice(device)).prove(challenge);
    await page.getByLabel("Device proof").fill(JSON.stringify(proof));
    await button("Verify device").click();
    await page.getByRole("combobox", { name: "Workspace agent" }).selectOption({ label: "Builder · codex" });
    await button("Request assignment").click();
    await expect(page.getByText("Pending approval", { exact: true })).toBeVisible();
    await expect(button("Download assignment")).toHaveCount(0);
    await button("Approve assignment").click();
    await expect(page.getByText("Offline", { exact: true })).toBeVisible();
    await page.getByText("Show command", { exact: true }).click();
    await expect(page.getByText(/connect run --data-dir/)).toBeVisible();
    const assignment = await download("Download assignment");
    expect((await openDevice(device)).bind(assignment).scope.hostId).toBe(challenge.hostId);
    const dialog = page.getByRole("dialog");
    await expect(dialog).not.toContainText(challenge.hostId);
    await expect(dialog).not.toContainText(assignment.assignmentId);
    await dialog.screenshot({ path: info.outputPath("devices.png") });
    await button("Revoke assignment").click();
    await button("Confirm revocation").click();
    await expect(button("Download assignment")).toHaveCount(0);
    await button("Revoke device").click();
    await button("Confirm revocation").click();
    await expect(button("Revoke device")).toHaveCount(0);
    expect(outgoing.map(body => JSON.parse(body).action)).toEqual([
      "begin", "complete", "request-assignment", "approve-assignment", "revoke-assignment", "revoke-host",
    ]);
    expect(outgoing.join("")).not.toMatch(/privateKey|never-send-this|credential|crew-devices-browser/);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
