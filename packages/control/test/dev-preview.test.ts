import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createLocalProductApp } from "../src/local.ts";
import { ConversationClient } from "@minu/channels-core";

const snapshotScript = resolve("scripts/snapshot-dev-data.mjs");
const { snapshotDevelopmentData } = await import(pathToFileURL(snapshotScript).href);

test("online preview snapshot includes committed WAL, refuses overwrite and excludes credentials and runtime files", async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "channels-preview-copy-")));
  const source = join(directory, "source"), destination = join(directory, "preview");
  await mkdir(source);
  const publicDb = new DatabaseSync(join(source, "channels.db"));
  const privateDb = new DatabaseSync(join(source, "relay.db"));
  try {
    publicDb.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE messages(body TEXT); INSERT INTO messages VALUES ('committed in WAL'); BEGIN IMMEDIATE; INSERT INTO messages VALUES ('uncommitted');");
    privateDb.exec("CREATE TABLE local_workspace_config(workspace_id TEXT, root_uri TEXT, notes_folder_id TEXT); INSERT INTO local_workspace_config VALUES ('workspace-a','file:///production','notes-prod'); CREATE TABLE agent_credentials(id TEXT); INSERT INTO agent_credentials VALUES ('production-key');");
    await writeFile(join(source, "local-profile.json"), "{\"test\":true}");
    await writeFile(join(source, "browser-session.key"), "production signing key");
    await mkdir(join(source, "run"));
    await mkdir(join(source, "attachments"));
    await writeFile(join(source, "attachments/image.png"), "image bytes");
    await symlink(join(source, "browser-session.key"), join(source, "attachments/unsafe-link"));
    await snapshotDevelopmentData({ source, destination });
    const copied = new DatabaseSync(join(destination, "channels.db"), { readOnly: true });
    try { assert.deepEqual(copied.prepare("SELECT body FROM messages").all().map(row => row.body), ["committed in WAL"]); }
    finally { copied.close(); }
    const relay = new DatabaseSync(join(destination, "relay.db"), { readOnly: true });
    try {
      assert.equal(relay.prepare("SELECT count(*) AS n FROM agent_credentials").get()!.n, 0);
      const config = relay.prepare("SELECT * FROM local_workspace_config").get()!;
      assert.ok(String(config.root_uri).startsWith(pathToFileURL(destination).href + "/workspaces/"));
      assert.equal(config.notes_folder_id, null);
    } finally { relay.close(); }
    for (const path of ["browser-session.key", "run", "attachments/unsafe-link"]) await assert.rejects(readFile(join(destination, path)), { code: "ENOENT" });
    assert.equal(await readFile(join(destination, "attachments/image.png"), "utf8"), "image bytes");
    await assert.rejects(snapshotDevelopmentData({ source, destination }), { code: "EEXIST" });
    await assert.rejects(snapshotDevelopmentData({ source, destination: join(source, "nested") }), /outside the source/);
    assert.equal(privateDb.prepare("SELECT count(*) AS n FROM agent_credentials").get()!.n, 1);
    publicDb.exec("ROLLBACK");
    assert.equal(publicDb.prepare("SELECT count(*) AS n FROM messages").get()!.n, 1);
  } finally { publicDb.close(); privateDb.close(); await rm(directory, { recursive: true, force: true }); }
});

test("copied app runs beside source with no Runtime access, and refuses accidental live startup", async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "channels-preview-app-")));
  const source = join(directory, "source"), destination = join(directory, "preview"), workspace = join(directory, "workspace");
  await mkdir(workspace);
  const sourceApp = await createLocalProductApp({ dataDirectory: source, workspaceRoot: workspace,
    conversationsPort: 0, controlPort: 0, runtimeAdapter: "pi", runtime: { async status() { return "offline"; } } });
  let preview;
  try {
    // Match dev:snapshot. Keep node:sqlite in a separate process so closing its
    // connections cannot release the live libSQL app's process-scoped WAL locks.
    await promisify(execFile)(process.execPath, [snapshotScript, "--source", source, "--destination", destination]);
    const runtime = new Proxy({}, { get() { throw new Error("Preview touched a real Runtime adapter"); } }) as never;
    await assert.rejects(createLocalProductApp({ dataDirectory: source, uiPreview: true, runtimeAdapter: "pi", runtime }), /requires data created/);
    await assert.rejects(createLocalProductApp({ dataDirectory: destination, runtimeAdapter: "pi", runtime }), /must be opened with pnpm dev:preview/);
    preview = await createLocalProductApp({ dataDirectory: destination, uiPreview: true, conversationsPort: 0, controlPort: 0,
      webUrl: "http://localhost:47512/", runtimeAdapter: "pi", runtime, runtimes: { pi: runtime, codex: runtime, "claude-code": runtime } });
    const client = new ConversationClient(preview.conversationsEndpoint, { serviceToken: preview.conversationsServiceToken });
    const original = new ConversationClient(sourceApp.conversationsEndpoint, { serviceToken: sourceApp.conversationsServiceToken });
    assert.deepEqual(await client.listWorkspaces(), await original.listWorkspaces());
    assert.equal(preview.humanIdentityId, sourceApp.humanIdentityId);
    const launch = new URL(preview.issueBrowserLaunchUrl());
    launch.host = new URL(preview.controlEndpoint).host;
    const response = await fetch(launch, { redirect: "manual" });
    assert.equal(response.status, 303);
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    assert.equal(sourceApp.authenticateBrowser(cookie), undefined, "preview browser key is independent");
    const capabilities = await fetch(preview.controlEndpoint + "/local/capabilities", { headers: { cookie } });
    assert.equal(capabilities.status, 200);
    assert.equal((await capabilities.json()).features.agentStart, false);
    assert.equal(preview.workSnapshot().activeTurns, 0);
    const workspaceId = (await client.listWorkspaces())[0]!.id;
    const conversationId = (await client.listWorkspaceConversations(workspaceId))[0]!.id;
    const before = await original.listMessages(conversationId);
    await client.postMessage(conversationId, { participantId: preview.humanIdentityId, body: "Preview-only edit", to: [] });
    assert.equal((await client.listMessages(conversationId)).length, before.length + 1);
    assert.deepEqual(await original.listMessages(conversationId), before, "preview writes stay out of source");
  } finally { await preview?.close(); await sourceApp.close(); await rm(directory, { recursive: true, force: true }); }
});
