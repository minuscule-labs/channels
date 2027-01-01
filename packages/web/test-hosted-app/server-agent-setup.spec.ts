import { expect, test, type Page } from "@playwright/test";
import { createServer, type AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHostedProductApp } from "../../control/dist/src/hosted.js";
import { acknowledgeCode, fillAccount } from "../test-team-access/account";

async function withNewWorkspace(page: Page, run: (install: () => void) => Promise<void>, preconfigured = false) {
  const listener = createServer();
  await new Promise<void>(done => listener.listen(0, "127.0.0.1", done));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>(done => listener.close(() => done()));
  const directory = await mkdtemp(join(tmpdir(), "crew-agent-setup-"));
  const project = join(directory, "source");
  let app: Awaited<ReturnType<typeof createHostedProductApp>> | undefined;
  let installed = false;
  const runtime = { async status() { return "offline" as const; }, async messages() { return []; } };
  try {
    await mkdir(project);
    app = await createHostedProductApp({ origin: "http://127.0.0.1:" + port, port,
      webDirectory: fileURLToPath(new URL("../dist", import.meta.url)), dataDirectory: join(directory, "state"),
      workspaceRoot: project, agents: preconfigured ? [{ key: "scout", label: "Scout", adapter: "codex" }] : [],
      runtimes: { codex: runtime, pi: runtime, "claude-code": runtime },
      probeHarness: async harness => harness === "claude-code" ? "signed-out" : !installed ? "missing"
        : harness === "pi" ? "unknown" : "signed-in",
    });
    await page.goto(app.setupUrl!);
    await fillAccount(page, "setup", "owner", "Owner", "Hosted browser password 123!");
    await page.getByLabel("Workspace name", { exact: true }).fill("Studio");
    await page.getByRole("button", { name: "Create workspace", exact: true }).click();
    await expect(page.getByRole("region", { name: "Save recovery code" })).toBeVisible();
    await run(() => { installed = true; });
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test("a preconfigured workspace goes straight from recovery to its existing agent", async ({ page }) => {
  await withNewWorkspace(page, async () => {
    await acknowledgeCode(page);
    await expect(page.getByRole("heading", { name: "Welcome to Studio" })).toBeVisible();
    await expect(page.getByText("Scout", { exact: true })).toBeVisible();
  }, true);
});

test("owner creates the first agent after recovery, then adds another from workspace settings", async ({ page }, info) => {
  await withNewWorkspace(page, async install => {
    install();
    await acknowledgeCode(page);
    await expect(page.getByRole("heading", { name: "Set up your first agent" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Codex.*Signed in/ })).toBeChecked();
    await expect(page.getByRole("radio", { name: /Claude Code/ })).toBeDisabled();
    await page.getByLabel("Agent name").fill("Scout");
    await page.screenshot({ path: info.outputPath("first-agent.png") });
    await page.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByText("Scout", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Manage workspace agents" }).click();
    await page.getByRole("button", { name: "Add agent" }).click();
    await page.getByRole("radio", { name: /Pi.*unverified/ }).check();
    await page.getByLabel("Agent name").fill("Scout");
    await page.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("alert")).toContainText("name is taken");
    await page.getByLabel("Agent name").fill("Reviewer");
    await page.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name: "Reviewer" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("added-agent.png") });
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.getByRole("link", { name: "Create first conversation" }).click();
    await expect(page.getByText("Reviewer", { exact: true })).toBeVisible();
    await expect(page.getByText("Scout", { exact: true })).toBeVisible();
  });
});

test("owner can skip with no harness ready and refresh after installation", async ({ page }) => {
  await withNewWorkspace(page, async install => {
    await acknowledgeCode(page);
    await expect(page.getByText("Not installed")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Create agent" })).toBeDisabled();
    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(page.getByRole("heading", { name: "Welcome to Studio" })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Manage workspace agents" }).click();
    await page.getByRole("button", { name: "Add agent" }).click();
    await expect(page.getByText("Not installed")).toHaveCount(2);
    install();
    await page.getByRole("button", { name: "Refresh list" }).click();
    await page.getByLabel("Agent name").fill("Builder");
    await page.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name: "Builder" })).toBeVisible();
  });
});
