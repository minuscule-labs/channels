import assert from "node:assert/strict";
import { chmod, copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openDevice } from "../src/host-device.ts";
import { runHostConnector } from "../src/host-connector.ts";
import { reviewedRuntimeRoot } from "./runtime-prerequisites.ts";

// One disposable OS process per device. Use only Runtime's scripted peers.
const [directory, conversationId] = process.argv.slice(2);
const source = reviewedRuntimeRoot(process.env);
assert.ok(directory && conversationId && source);
const device = await openDevice(join(directory, "device"));
const assignment = JSON.parse(await readFile(join(directory, "assignment.json"), "utf8"));
const binding = device.bind(assignment);
const { ownerId } = await binding.session(conversationId);
const adapter = device.adapter;
assert.ok(adapter === "codex" || adapter === "pi");
const dist = join(source, "packages", adapter, "dist");
const log = join(directory, "inputs");
const managedRoot = join(directory, "managed");
await mkdir(managedRoot, { mode: 0o700 });
const peer = join(directory, "test-pi.mjs");
if (adapter === "pi") {
  await copyFile(join(dist, "test/fixtures/auth-rpc.js"), peer);
  await chmod(peer, 0o700);
  Object.assign(process.env, { PI_COMMAND: peer, MINU_RUNTIME_DIR: managedRoot, PI_AUTH_INPUTS: log });
}
const module = await import(pathToFileURL(join(dist, "src/index.js")).href);
const runtime = adapter === "pi" ? new module.PiAgentRuntime() : new module.CodexAgentRuntime({
  managedRoot, command: process.execPath, args: [join(dist, "test/fixtures/app-server.js"), "lifecycle", log],
});
try {
  const signal = AbortSignal.timeout(20_000);
  assert.equal(await runHostConnector(device, assignment, runtime, { signal, once: true }), "committed");
  if (adapter === "pi") {
    const first = (await binding.session(conversationId)).known;
    assert.ok(first);
    assert.equal(await runHostConnector(device, assignment, new module.PiAgentRuntime(), { signal, once: true }), "committed");
    assert.deepEqual((await binding.session(conversationId)).known, first);
  }
  assert.equal(await runHostConnector(device, assignment, runtime, { signal, once: true }), "idle");
} finally {
  for (const session of await runtime.listManagedSessions(ownerId)) {
    if (adapter === "pi") await runtime.forceStopManaged(session.id, ownerId);
    else await runtime.stop(session.id);
  }
}
