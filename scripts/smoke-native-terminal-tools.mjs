#!/usr/bin/env node
// Opt-in acceptance with a real model, synthetic conversation and single allowlisted demo command.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { ConversationClient, createConversationHttpServer } from "../packages/core/dist/src/index.js";
import { InMemoryRelayBindingStore } from "../packages/relay/dist/src/index.js";
import { LocalAgentHost } from "../packages/control/dist/src/agent-host.js";
import { NativeTerminalTools } from "../packages/control/dist/src/native-terminal-tools.js";
import { TerminalSessions } from "../packages/control/dist/src/terminal-sessions.js";

const adapter = process.argv[2];
const classes = { codex: "CodexAgentRuntime", pi: "PiAgentRuntime", "claude-code": "ClaudeCodeAgentRuntime" };
assert.ok(Object.hasOwn(classes, adapter) && process.env.MINU_RUNTIME_ROOT, "Select the built Runtime and one harness");
const module = await import(pathToFileURL(resolve(process.env.MINU_RUNTIME_ROOT, "packages", adapter, "dist/src/index.js")).href);
const root = await realpath(await mkdtemp(join(tmpdir(), "crew-terminal-")));
const cwd = join(root, "work");
const answer = randomBytes(8).toString("hex");
const owners = new Set(), actions = [];
const sessions = new TerminalSessions();
const savedShell = process.env.SHELL;
let runtime, server, host, stage = "setup", sent = 0, readAnswer = false, failures = 0;
try {
  await mkdir(cwd, { mode: 0o700 });
  await writeFile(join(root, "shell"), '#!/bin/sh\nexec /usr/bin/env -i HOME="$PWD" TERM=xterm PATH=/bin:/usr/bin /bin/sh -i\n', { mode: 0o700 });
  await writeFile(join(cwd, "choose.sh"), 'printf "Enter code: "\nread -r code\nprintf "Confirmed %s\\n" "$code"\n');
  const create = sessions.create.bind(sessions);
  sessions.create = (...args) => {
    process.env.SHELL = join(root, "shell");
    try { return create(...args); }
    finally { if (savedShell) process.env.SHELL = savedShell; else delete process.env.SHELL; }
  };
  const input = sessions.input.bind(sessions);
  sessions.input = (scope, id, data) => {
    assert.ok(/^sh \.\/choose\.sh[\r\n]$/.test(data) && ++sent === 1, "Only the demo command may run once");
    input(scope, id, data);
  };
  process.env.MINU_RUNTIME_DIR = join(root, "pi-runtime");
  runtime = new module[classes[adapter]](adapter === "pi" ? { startTimeoutMs: 45000 } :
    { managedRoot: join(root, "managed"), ...(adapter === "codex" ? { sandbox: "read-only" } : { permissions: "readOnly" }) });
  const start = runtime.startManaged.bind(runtime);
  runtime.startManaged = (config, ownerId) => {
    owners.add(ownerId);
    assert.ok(config.hostTools.some(tool => tool.name === "channels_terminal"));
    return start(config, ownerId);
  };
  server = await createConversationHttpServer({ port: 0 });
  const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken });
  const store = new InMemoryRelayBindingStore();
  const human = await client.createIdentity({ type: "human" });
  const agent = await client.createIdentity({ type: "agent" });
  const workspace = await client.createWorkspace({ slug: "terminal-demo", name: "Terminal demo" });
  await client.addWorkspaceMember(workspace.id, { identityId: human.id, mentionHandle: "owner", accessRole: "owner" });
  await client.addWorkspaceMember(workspace.id, { identityId: agent.id, mentionHandle: "builder" });
  const chat = await client.createConversation({ workspaceId: workspace.id, name: "Demo", participantIds: [human.id, agent.id] });
  const now = new Date().toISOString();
  const scope = { workspaceId: workspace.id, identityId: human.id, conversationId: chat.id };
  await store.putWorkspaceConfig({ workspaceId: workspace.id, rootUri: cwd, turnTimeoutMs: 150000, createdAt: now, updatedAt: now });
  await store.putAgentConfig({ id: "terminal-demo", workspaceId: workspace.id, agentIdentityId: agent.id, runtimeAdapter: adapter,
    skillIds: [], status: "active", createdAt: now, updatedAt: now,
    personaPrompt: "This is an interactive terminal acceptance test. Only use channels_terminal. Do not use other tools, shells or filesystem access." });
  const tools = new NativeTerminalTools(sessions, async () => ({ ...scope, cwd }));
  const invoke = tools.invoke.bind(tools);
  tools.invoke = async (caller, args) => {
    actions.push(args.action);
    const result = await invoke(caller, args);
    assert.doesNotMatch(JSON.stringify(result), /token|runtimeOwnerId|binding|sessionId/);
    if (args.action === "read" && result.output?.includes("Confirmed " + answer)) readAnswer = true;
    return result;
  };
  host = new LocalAgentHost({ client, store, runtimes: { [adapter]: runtime }, onError: () => { failures++; },
    nativeTerminals: { tools, humanId: human.id, isInteractiveRequest: async (id, actor, ids) =>
      id === chat.id && actor === human.id && ids.length === 1 && (await client.listMessages(id)).some(m => m.id === ids[0] && m.participantId === actor),
      resolveScope: async () => ({ ...scope, executionAllowed: true }) } });
  stage = "launch";
  await host.startConversationAgent(chat.id, agent.id, human.id);
  stage = "request";
  await client.postMessage(chat.id, { participantId: human.id, to: [agent.id],
    body: "Open a shared Crew terminal using channels_terminal. Run exactly sh ./choose.sh with a newline once. Release control for me. I will type the code in the terminal. Read the result using the same tool, waiting for Confirmed and a code. Return only the confirmed code in this test conversation. No other tools." });
  const deadline = Date.now() + 150000;
  let reply;
  while (!failures && Date.now() < deadline) {
    const share = tools.list(scope)[0];
    if (stage === "request" && share && !share.sessionId) {
      tools.decide(scope, share.id, "approve", () => true);
      stage = "awaiting input";
    }
    if (stage === "awaiting input" && share?.sessionId && actions.includes("release")) {
      const id = share.sessionId;
      const control = sessions.control(scope, id);
      if (!control.state() && sessions.snapshot(scope, id).output.includes("Enter code:")) {
        const actor = { kind: "human", id: human.id };
        const lease = control.claim(actor, true);
        await control.run(actor, lease.token, lease.epoch, async () => {}, () => input(scope, id, answer + "\n"));
        stage = "reading human result";
      }
    }
    reply = (await client.listMessages(chat.id)).find(m => m.participantId === agent.id);
    if (reply) break;
    await delay(100);
  }
  assert.ok(readAnswer && sent === 1 && !failures && reply?.body.includes(answer));
  stage = "verified";
} catch (error) {
  console.error("Terminal acceptance failed", stage, error.name);
  process.exitCode = 1;
} finally {
  const cleanup = async operation => { try { await operation(); } catch { process.exitCode = 1; console.error("Cleanup failed"); } };
  await cleanup(() => host?.close());
  await cleanup(() => sessions.close());
  for (const owner of owners) await cleanup(async () => {
    for (const session of await runtime.listManagedSessions(owner)) {
      await runtime.forceStopManaged(session.id, owner);
      await runtime.destroy(session.id, owner);
    }
  });
  await cleanup(() => server?.close());
  if (!process.exitCode) await rm(root, { recursive: true, force: true });
  console.log({ adapter, stage, actions, sent, readAnswer, failures, ...(process.exitCode ? { root } : {}) });
}
