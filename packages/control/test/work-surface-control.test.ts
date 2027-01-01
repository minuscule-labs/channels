import test from "node:test";
import assert from "node:assert/strict";
import { SurfaceControl } from "../src/work-surface-control.ts";
import { AgentWorkSurfaces } from "../src/agent-work-surfaces.ts";
import type { AgentCredentialRecord } from "@minu/channels-relay-storage-drizzle";
const human = { kind: "human" as const, id: "human" }, agent = { kind: "agent" as const, id: "key", generation: 1 };
const deferred = () => { let resolve!: () => void; return { promise: new Promise<void>(r => { resolve = r; }), release: () => resolve() }; };
test("takeover fences queued commands after authority awaits; abandoned leases expire", async () => {
  let now = 0; const control = new SurfaceControl(() => now), lease = control.claim(agent);
  const gate = deferred(), admitted = deferred(); let effects = 0;
  const first = control.run(agent, lease.token, lease.epoch, async () => { admitted.release(); await gate.promise; }, () => { effects++; });
  const queued = control.run(agent, lease.token, lease.epoch, async () => {}, () => { effects++; });
  await admitted.promise;
  const takeover = control.claim(human, true); gate.release();
  await assert.rejects(first, /stale/); await assert.rejects(queued, /stale/); assert.equal(effects, 0);
  await control.run(human, takeover.token, takeover.epoch, async () => {}, () => { effects++; }); assert.equal(effects, 1);
  now = 30001; assert.equal(control.state(), undefined); assert.throws(() => control.check(human, takeover.token, takeover.epoch));
});
test("agent mutation authority separates capabilities and fences late revocation, principal and scope changes", async () => {
  let record: AgentCredentialRecord = { id: "key", workspaceId: "workspace", principalIdentityId: "human", requestId: "request", name: "fixture", capabilities: ["conversation.inspect"], scope: { mode: "locked", conversationId: "conversation", includeThreads: false }, revision: 1, secretGeneration: 1, secretHash: "", createdAt: "", updatedAt: "", expiresAt: new Date(Date.now() + 60000).toISOString() };
  let active = true, duringPolicy: (() => void) | undefined;
  const authorization = new AgentWorkSurfaces({ credentials: { async authenticate() { if (!active) throw new Error("revoked"); return structuredClone(record); }, async authorizeAdministrator() { if (!active) throw new Error("forbidden"); } }, conversations: { async getConversation(id) { return { id, name: "Fixture", workspaceId: "workspace", rosterRevision: 1, participants: [], createdAt: "" }; } }, async resolveScope(id) { duringPolicy?.(); return { conversationId: id, workspaceId: "workspace" }; } });
  await assert.rejects(authorization.admit("fixture", "conversation", "terminal.control"));
  record.capabilities = ["terminal.control"];
  const admission = await authorization.admit("fixture", "conversation", "terminal.control");
  await assert.rejects(authorization.admit("fixture", "other", "terminal.control"));
  await assert.rejects(authorization.admit("fixture", "conversation", "browser.control"));
  duringPolicy = () => { record.revision++; record.secretGeneration++; };
  await assert.rejects(admission.recheck()); duringPolicy = undefined;
  const current = await authorization.admit("fixture", "conversation", "terminal.control");
  active = false; await assert.rejects(current.recheck());
});

test("native terminal handback outlives a disconnected or expired human lease", () => {
  let now = 0;
  const control = new SurfaceControl(() => now);
  control.claim(human, true);
  now = 35_000;
  assert.equal(control.state(), undefined);
  assert.ok(control.awaitingHandback);
  control.handBack(human);
  assert.equal(control.awaitingHandback, false);
});
