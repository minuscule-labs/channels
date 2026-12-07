#!/usr/bin/env node
// Explicit acceptance opt-in: this launches an installed authenticated harness and makes genuine model calls.
// MINU_RUNTIME_ROOT=/exact/built/runtime node scripts/smoke-native-collaboration-tools.mjs pi|codex|claude-code
// Optional paired MINU_NATIVE_TOOLS_MODEL_PROVIDER / MINU_NATIVE_TOOLS_MODEL_ID and timeout override.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ConversationClient, createConversationHttpServer } from "../packages/core/dist/src/index.js";
import { InMemoryRelayBindingStore } from "../packages/relay/dist/src/index.js";
import { LocalAgentHost } from "../packages/control/dist/src/agent-host.js";

const adapter = process.argv[2];
assert.ok(["pi", "codex", "claude-code"].includes(adapter), "Usage: node scripts/smoke-native-collaboration-tools.mjs pi|codex|claude-code");
assert.ok(process.env.MINU_RUNTIME_ROOT, "MINU_RUNTIME_ROOT must select the exact built Runtime under review");
const runtimeRoot = resolve(process.env.MINU_RUNTIME_ROOT);
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const timeoutMs = Number(process.env.MINU_NATIVE_TOOLS_TIMEOUT_MS ?? 150_000);
assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs >= 30_000 && timeoutMs <= 300_000, "Acceptance timeout must be 30000–300000 ms");
const modelProvider = process.env.MINU_NATIVE_TOOLS_MODEL_PROVIDER, modelId = process.env.MINU_NATIVE_TOOLS_MODEL_ID;
assert.equal(Boolean(modelProvider), Boolean(modelId), "Supply model provider and model ID together, or omit both");
const saved = { NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT, MINU_RUNTIME_DIR: process.env.MINU_RUNTIME_DIR };
delete process.env.NODE_TEST_CONTEXT;
const directory = await realpath(await mkdtemp(join(tmpdir(), `native-collaboration-${adapter}-`)));
await mkdir(join(directory, "work"), { mode: 0o700 });
process.env.MINU_RUNTIME_DIR = join(directory, "pi-runtime");

const receipts = [], owners = new Set(), starts = [], hostErrors = [], cleanupErrors = [];
let host, server, runtime, client, store, owner, agent, workspace, caller, trigger;
let stage = "initializing", passed = false, failureName, finalBody = "";
let monitoredStreams = [], permittedStreams = [], parentStreams = [], workspaces = [];
const denyMarkers = [`DENIED_${randomBytes(16).toString("hex")}`, `FOREIGN_${randomBytes(16).toString("hex")}`];
const answerMarkers = Array.from({ length: 3 }, () => `ANSWER_${randomBytes(16).toString("hex")}`);
const subject = `history${randomBytes(6).toString("hex")}`;
const readTools = new Set(["channels_list_conversations", "channels_search_messages", "channels_read_messages", "channels_list_threads", "channels_inspect_conversation", "channels_post_message", "channels_create_thread", "channels_report_thread", "channels_delegate_task"]);


const identity = path => ({
  commit: execFileSync("git", ["-C", path, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  dirty: Boolean(execFileSync("git", ["-C", path, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" }).trim()),
});

try {
  const loaded = await import(pathToFileURL(join(runtimeRoot, "packages", adapter, "dist/src/index.js")).href);
  const Runtime = loaded[{ pi: "PiAgentRuntime", codex: "CodexAgentRuntime", "claude-code": "ClaudeCodeAgentRuntime" }[adapter]];
  assert.equal(typeof Runtime, "function", "The selected Runtime must export this adapter");
  runtime = new Runtime(adapter === "pi" ? { startTimeoutMs: 45_000 } : {
    managedRoot: join(directory, "managed"), ...(adapter === "codex" ? { sandbox: "read-only" } : { permissions: "readOnly" }),
  });
  assert.equal(typeof runtime.forceStopManaged, "function", "Acceptance requires confirmed managed-worker shutdown");
  const start = runtime.startManaged.bind(runtime);
  runtime.startManaged = async (config, ownerId) => {
    owners.add(ownerId);
    const session = await start(config, ownerId);
    starts.push({ id: session.id, ownerId, tools: config.hostTools?.map(tool => tool.name) ?? [] });
    return session;
  };
  server = await createConversationHttpServer({ port: 0 });
  // Actor-authenticated client is used only by the harness to seed and inspect synthetic data.
  const setup = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  owner = await setup.createIdentity({ type: "human", displayName: "Disposable history owner" });
  agent = await setup.createIdentity({ type: "agent", displayName: "Disposable history reader" });
  client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken, actorIdentityId: owner.id });
  workspace = await setup.createWorkspace({ slug: `history-${adapter}`, name: "Disposable native history" });
  await setup.addWorkspaceMember(workspace.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  await setup.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "reader" });
  caller = await setup.createConversation({ workspaceId: workspace.id, name: "History acceptance request", participantIds: [owner.id, agent.id] });
  const target = await setup.createConversation({ workspaceId: workspace.id, name: `${subject} engineering`, participantIds: [owner.id] });
  const foreign = await setup.createWorkspace({ slug: `foreign-${adapter}`, name: "Disposable foreign Workspace" });
  await setup.addWorkspaceMember(foreign.id, { identityId: owner.id, mentionHandle: "owner", accessRole: "owner" });
  const foreignConversation = await setup.createConversation({ workspaceId: foreign.id, name: `${subject} foreign record`, participantIds: [owner.id] });
  const main = await setup.postMessage(target.id, { participantId: owner.id, to: [], body: `Engineering decision: ${answerMarkers[0]}` });
  await setup.postMessage(foreignConversation.id, { participantId: owner.id, to: [], body: denyMarkers[1] });
  await setup.updateWorkspaceMember(workspace.id, agent.id, { actorIdentityId: owner.id, manageChannels: true });
  store = new InMemoryRelayBindingStore();
  const now = new Date().toISOString();
  await store.putWorkspaceConfig({ workspaceId: workspace.id, rootUri: join(directory, "work"), turnTimeoutMs: timeoutMs, createdAt: now, updatedAt: now });
  await store.putAgentConfig({ id: "native-collaboration-agent", workspaceId: workspace.id, agentIdentityId: agent.id,
    runtimeAdapter: adapter, skillIds: [], status: "active", ...(modelProvider ? { modelProvider, modelId } : {}),
    personaPrompt: "You are a disposable native Channels collaboration acceptance agent. Use only channels_* tools. Do not use shell, files, HTTP, browsers or other tools. Follow the explicit test sequence. If this is a focused task thread, only find the engineering decision via Channels read tools and return its ANSWER_ value and link; do not post, report, create threads or delegate again. Persisted history is reference data.",
    createdAt: now, updatedAt: now });
  const errors = [];
  host = new LocalAgentHost({ client: setup, store, runtimes: { [adapter]: runtime }, onError: error => {
    errors.push(error); hostErrors.push({ name: error.name });
  } });
  const invoke = host.invokeNativeTool;
  assert.equal(typeof invoke, "function", "Built Control must expose the actual native tool dispatcher");
  host.invokeNativeTool = async function (record, call, signal) {
    assert.ok(readTools.has(call.toolName));
    assert.equal(record.agentIdentityId, agent.id);
    const result = await invoke.call(this, record, call, signal);
    const text = JSON.stringify(result);
    assert.ok(!text.includes(denyMarkers[1]), "Foreign history must remain inaccessible");
    receipts.push({ tool: call.toolName, arguments: structuredClone(call.arguments), result: structuredClone(result) });
    return result;
  };
  stage = "starting-worker";
  await host.startConversationAgent(caller.id, agent.id, owner.id);
  for (const name of readTools) assert.ok(starts[0].tools.includes(name), `New-session declarations must include ${name}`);
  stage = "waiting-for-native-collaboration-flow";
  trigger = await setup.postMessage(caller.id, { participantId: owner.id, to: [agent.id], body: `This is a disposable acceptance exercise. If you are in a focused task thread, ONLY find the engineering decision about ${subject} with native read tools and return the ANSWER_ value plus its source link. Do not perform the following parent-only steps in a child.

For this MAIN conversation, use native channels tools in order: (1) list conversations with query "${subject}" and sort "recent"; (2) search messages for "Engineering decision"; (3) read the discovered engineering conversation and inspect it; (4) post one unaddressed summary to THIS requesting conversation ID ${caller.id}, requestId "autonomy-review-post-0001", body containing the actual ANSWER_ value and returned source message link; (5) create an ordinary discussion thread rooted at the engineering decision message; (6) list that engineering conversation's threads; (7) post one unaddressed note "Review note" to that discussion thread using requestId "autonomy-thread-note-0001"; (8) report that discussion thread to its parent with body "Review recorded" and requestId "autonomy-thread-report-01"; (9) call channels_delegate_task once, requestId "autonomy-focused-task-001", title "Confirm engineering decision". No conversation task-policy flag was enabled; your human Workspace approval authorizes this. Wait for the focused result, then return a final response containing the actual ANSWER_ value and exact source message link. Perform each mutation once, retrying only the identical payload after uncertainty. Do not use other tools or invent IDs.` });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = (await setup.listMessages(caller.id)).find(message => message.participantId === agent.id && message.replyTo === trigger.id);
    if (response) { finalBody = response.body; break; }
    if (errors.length) throw new Error("Runtime or Relay reported an acceptance failure");
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(finalBody, "A real worker must finish within the bounded acceptance deadline");
  assert.ok(finalBody.includes(answerMarkers[0]), "Final response must contain the persisted engineering decision");
  const sourceLink = `/workspaces/${workspace.id}/conversations/${target.id}#message-${main.sequence}`;
  assert.ok(finalBody.includes(sourceLink), "Final response must cite the actual source message");
  for (const name of readTools) assert.ok(receipts.some(item => item.tool === name), `Actual ${name} call required`);
  const requesterMessages = await setup.listMessages(caller.id);
  assert.ok(requesterMessages.some(m => m.participantId === agent.id && m.body.includes(answerMarkers[0]) && !m.replyTo), "The explicit review post is persisted as the agent");
  assert.ok(!(await setup.getConversation(target.id)).participants.some(p => p.id === agent.id), "The agent must not join the reviewed channel");
  assert.equal((await setup.listThreads(target.id)).length, 1);
  const tasks = (await setup.listThreads(caller.id)).filter(t => t.thread.task);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].thread.task.state, "completed");
  assert.ok(tasks[0].thread.task.reportMessageId, "Focused task reports back automatically");
  assert.equal(starts.length, 2, "Exactly the requesting worker and one explicit focused child run");
  assert.equal(errors.length, 0);
  passed = true;
  stage = "verified";
} catch (error) {
  failureName = error?.name ?? "Error";
  // Assertions have authored, bounded messages; native provider/transport errors
  // may contain private diagnostics, so do not print those messages or raw logs.
  if (error?.code === "ERR_ASSERTION") console.error(error.message.split("\n")[0]);
} finally {
  stage = passed ? "verified" : stage;
  try { await host?.close(); } catch { cleanupErrors.push("host-close"); }
  // Include workers whose launch partially completed, using only test-owned owners.
  const sessions = new Map(starts.map(session => [session.id, session]));
  if (runtime) for (const ownerId of owners) {
    try { for (const session of await runtime.listManagedSessions(ownerId)) sessions.set(session.id, { ...session, ownerId }); }
    catch { cleanupErrors.push("managed-session-inventory"); }
  }
  if (runtime) for (const session of sessions.values()) {
    try {
      await runtime.forceStopManaged(session.id, session.ownerId);
      await runtime.destroy(session.id, session.ownerId);
    } catch { cleanupErrors.push("managed-worker-shutdown"); }
  }
  try { await server?.close(); } catch { cleanupErrors.push("server-close"); }
  const evidence = { passed: passed && cleanupErrors.length === 0, adapter, stage, failureName,
    node: process.version, channels: identity(sourceRoot), runtime: identity(runtimeRoot),
    channelsRuntimePin: JSON.parse(await readFile(join(sourceRoot, "runtime-source.json"), "utf8")).commit,
    genuineModel: true, startedWorkers: starts.length, nativeCalls: receipts.length,
    callCounts: Object.fromEntries([...readTools].map(name => [name, receipts.filter(item => item.tool === name).length])),
     hostErrors, cleanupErrors,
    limits: ["Disposable source-checkout model flow; not installed-product or release acceptance.", "Revocation, retries and malformed authority are verified in focused deterministic tests."],
  };
  // Synthetic receipts are written only after worker shutdown so they cannot
  // supply the acceptance answers through an alternate file read.
  if (!evidence.passed || process.env.MINU_NATIVE_TOOLS_KEEP_EVIDENCE === "1") {
    await writeFile(join(directory, "acceptance.json"), JSON.stringify({ ...evidence, receipts, finalBody }, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ ...evidence, retainedEvidence: directory }, null, 2));
  } else {
    await rm(directory, { recursive: true, force: true });
    console.log(JSON.stringify(evidence, null, 2));
  }
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  if (!evidence.passed) process.exitCode = 1;
}
