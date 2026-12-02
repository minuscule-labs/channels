import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { ConversationClient, createConversationHttpServer } from "@minu/channels-core";
import { InMemoryRelayBindingStore } from "@minu/channels-relay";
import { LocalAgentHost, type LocalManagedRuntimePort } from "../src/agent-host.ts";

// Explicitly opt in: these use the installed harness/login and make genuine model calls.
// MINU_REAL_FOCUSED_TASK_ADAPTER=codex (or claude-code) MINU_RUNTIME_ROOT=/built/runtime node --test <this compiled file>
for (const adapter of ["codex", "claude-code"] as const) test(`${adapter}: genuine Channels focused task returns to the original main session`, {
  skip: process.env.MINU_REAL_FOCUSED_TASK_ADAPTER !== adapter, timeout: 180_000,
}, async t => {
  assert.ok(process.env.MINU_RUNTIME_ROOT, "MINU_RUNTIME_ROOT must select the built Runtime under review");
  const root = await realpath(await mkdtemp(join(tmpdir(), `channels-${adapter}-task-`)));
  const check = "const assert=require('node:assert/strict');const test=require('node:test');test('disposable acceptance arithmetic',()=>assert.equal(6*7,42));\n";
  await writeFile(join(root, "check.test.cjs"), check);
  const server = await createConversationHttpServer({ port: 0 });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const store = new InMemoryRelayBindingStore(), errors: Error[] = [];
  const module = await import(pathToFileURL(join(process.env.MINU_RUNTIME_ROOT, "packages", adapter, "dist/src/index.js")).href);
  const Runtime = module[adapter === "codex" ? "CodexAgentRuntime" : "ClaudeCodeAgentRuntime"] as new (options: object) => LocalManagedRuntimePort;
  const runtime = new Runtime({ managedRoot: join(root, "managed"), ...(adapter === "claude-code" ? { permissions: "full" } : {}) });
  const starts: Array<{ id: string; toolNames: string[] }> = [];
  const start = runtime.startManaged!.bind(runtime);
  runtime.startManaged = async (config, ownerId) => {
    const session = await start(config, ownerId);
    starts.push({ id: session.id, toolNames: config.hostTools?.map(tool => tool.name) ?? [] });
    return session;
  };
  const host = new LocalAgentHost({ client, store, runtimes: { [adapter]: runtime }, onError: error => errors.push(error) });
  t.after(async () => { await host.close(); await server.close(); await rm(root, { recursive: true, force: true }); });
  const owner = await client.createIdentity({ type: "human", displayName: "Disposable acceptance owner" });
  const agent = await client.createIdentity({ type: "agent", displayName: "Disposable acceptance agent" });
  const workspace = await client.createWorkspace({ slug: "focused-acceptance", name: "Disposable acceptance" });
  await client.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "agent" });
  const parent = await client.createConversation({ workspaceId: workspace.id, participantIds: [owner.id, agent.id] });
  const now = new Date().toISOString();
  await store.putWorkspaceConfig({ workspaceId: workspace.id, rootUri: root, createdAt: now, updatedAt: now });
  await store.putAgentConfig({ id: "acceptance-agent", workspaceId: workspace.id, agentIdentityId: agent.id, runtimeAdapter: adapter,
    skillIds: [], status: "active", personaPrompt: "Disposable acceptance check. Run only the explicitly requested synthetic test in the assigned working folder. Do not edit source repositories or perform unrelated actions.", createdAt: now, updatedAt: now });
  await client.setAgentTaskPolicy(parent.id, owner.id, "allowed");
  await host.startConversationAgent(parent.id, agent.id, owner.id);
  const original = (await store.listConversationBindings(parent.id))[0]!;
  const arguments_ = { requestId: "acceptance-focused-task-0001", title: "Arithmetic acceptance" };
  await client.postMessage(parent.id, { participantId: owner.id, to: [agent.id],
    body: `The child must run node --test check.test.cjs in the assigned working folder and report its actual result. Do not edit files or run unrelated commands. Invoke channels_delegate_task exactly once with these arguments: ${JSON.stringify(arguments_)}. Wait for its result message, then reply exactly FOCUSED_ACCEPTANCE_COMPLETE if the evidence says the check passed. Explain failures honestly. Do not run the child check in this main session.` });
  const end = Date.now() + 150_000;
  let continued = false;
  while (Date.now() < end) {
    t.signal.throwIfAborted();
    const messages = await client.listMessages(parent.id);
    if (messages.some(message => message.participantId === agent.id && message.body.trim() === "FOCUSED_ACCEPTANCE_COMPLETE")) { continued = true; break; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(continued, "original main agent must continue after the native tool result");
  const children = (await client.listThreads(parent.id)).filter(thread => thread.thread.task);
  assert.equal(children.length, 1);
  const task = children[0]!.thread.task!;
  assert.equal(task.state, "completed");
  const result = (await client.listMessages(children[0]!.id)).find(message => message.id === task.resultMessageId);
  assert.ok(result); assert.ok(result.body.trim());
  assert.ok(task.reportMessageId);
  assert.equal((await client.listMessages(parent.id)).filter(message => message.id === task.reportMessageId).length, 1);
  assert.equal((await store.listConversationBindings(parent.id))[0]!.runtimeSessionId, original.runtimeSessionId);
  assert.equal(starts.length, 2); assert.notEqual(starts[0]!.id, starts[1]!.id);
  assert.deepEqual(starts[0]!.toolNames, ["channels_delegate_task"]); assert.deepEqual(starts[1]!.toolNames, []);
  assert.equal(await readFile(join(root, "check.test.cjs"), "utf8"), check);
  assert.equal(errors.length, 0, errors.map(error => error.message).join("; "));
  t.diagnostic(JSON.stringify({ adapter, parentRuntimeSessionId: original.runtimeSessionId, childRuntimeSessionId: starts[1]!.id,
    taskId: children[0]!.id, reportMessageId: task.reportMessageId, checkSha256: createHash("sha256").update(check).digest("hex"), resultMessageId: task.resultMessageId, resultBody: result.body }));
});
