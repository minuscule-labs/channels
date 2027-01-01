import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { device } from "./host-device-fixture.ts";
import { HostEnrollment } from "../src/host-enrollment.ts";
import type { AssignmentSummary, EnrollmentChallenge, ExecutionScope } from "../src/host-enrollment-contracts.ts";
import { digest } from "../src/host-proof.ts";
import { hostedFixture } from "./hosted-http-fixture.ts";

export const path = "/api/crew/execution-hosts";
const policyDigest = digest("approved local source and tool policy");
export async function enrollmentFixture(t: TestContext) {
  const f = await hostedFixture(t, {}, true);
  const enrollment = new HostEnrollment(f.auth), key = device();
  const workspaceId = f.owner.value.workspace.id, serviceId = f.owner.value.session.principal.serviceId;
  const agent = await f.service.createIdentity({ type: "agent", displayName: "Builder" });
  await f.service.addWorkspaceMember(workspaceId, { identityId: agent.id, mentionHandle: "builder" });
  const now = new Date().toISOString(), configId = "builder-config";
  const config = { id: configId, workspaceId, agentIdentityId: agent.id, runtimeAdapter: "codex",
    status: "active" as const, createdAt: now, updatedAt: now };
  await f.privateStore.putWorkspaceConfig({ workspaceId, rootUri: f.directory, createdAt: now, updatedAt: now });
  await f.privateStore.putAgentConfig(config);
  const manage = (body?: unknown) => f.call(path, body, f.coworkerHeaders);
  async function begin(machine = key) {
    const response = await manage({ action: "begin", label: "Work laptop", publicKey: machine.publicKey });
    assert.equal(response.status, 200);
    return (await response.json()).enrollment as EnrollmentChallenge;
  }
  async function enroll(machine = key) {
    const proof = await begin(machine);
    assert.equal((await manage(machine.complete(proof))).status, 200);
    return proof.hostId;
  }
  const request = (hostId: string) => ({ action: "request-assignment", hostId, workspaceId, configId, policyDigest });
  async function propose(hostId: string) {
    const response = await manage(request(hostId));
    assert.equal(response.status, 200);
    const { assignmentId } = (await response.json()).assignment as AssignmentSummary;
    return { hostId, assignmentId, workspaceId, configId, serviceId, agentIdentityId: agent.id,
      runtimeAdapter: config.runtimeAdapter, policyDigest };
  }
  const approval = (scope: ExecutionScope) => ({ action: "approve-assignment", workspaceId, assignmentId: scope.assignmentId });
  const revoke = (scope: ExecutionScope) => ({ ...approval(scope), action: "revoke-assignment" });
  async function approve(hostId: string) {
    const scope = await propose(hostId);
    assert.equal((await f.call(path, approval(scope))).status, 200);
    return scope;
  }
  const claim = (scope: ExecutionScope, generation = 0, credential?: string) =>
    key.exchange({ ...scope, generation, credential, issuedAt: f.auth.now() });
  return { ...f, enrollment, config, key, begin, enroll, request, propose, approve, approval, revoke,
    workspaceId, manage, claim, workspacePath: "/api/crew/workspaces/" + workspaceId + "/execution-hosts" };
}
