import { randomBytes, randomUUID } from "node:crypto";
import type { AccountPrincipal } from "@minu/channels-core";
import { HostDeliveryStore, HostEnrollmentStore, type HostRecord, type HostAssignmentRecord } from "@minu/channels-relay-storage-drizzle";
import type { HostedRequestAuthorization } from "./hosted-authorization.ts";
import { TeamAccessError, TEAM_AUTH_PROVIDER, type TeamAuth } from "./team-auth.ts";
import {
  hostManagementInput, deviceExchange, type ExecutionScope, type ExecutionHostSummary,
  type AssignmentSummary, type HostManagementResult,
} from "./host-enrollment-contracts.ts";
import { digest, enrollmentPayload, exchangePayload, verifyDeviceProof } from "./host-proof.ts";

const proofLifetime = 5 * 60_000;
const credentialLifetime = 30 * 24 * 60 * 60_000;
const secret = () => randomBytes(32).toString("base64url");
function deny(): never { throw new TeamAccessError("forbidden", 403, "Device or assignment unavailable."); }
function owned(host: HostRecord | undefined, actor: AccountPrincipal): host is HostRecord {
  return !!host && host.serviceId === actor.serviceId && host.ownerAccountId === actor.accountId
    && host.ownerIdentityId === actor.identityId;
}
function hostSummary(host: HostRecord): ExecutionHostSummary {
  if (host.enrolledAt === null) deny();
  return { hostId: host.id, label: host.label, enrolledAt: host.enrolledAt,
    lastSeenAt: host.lastSeenAt, revoked: host.revokedAt !== null };
}
function assignmentSummary(row: HostAssignmentRecord): AssignmentSummary {
  return {
    assignmentId: row.id, hostId: row.hostId, workspaceId: row.workspaceId, configId: row.configId,
    agentIdentityId: row.agentIdentityId, runtimeAdapter: row.runtimeAdapter, policyDigest: row.policyDigest,
    state: row.revokedAt !== null ? "revoked" : row.approvedBy ? "approved" : "pending",
  };
}
function matches(scope: ExecutionScope, host: HostRecord, row: HostAssignmentRecord) {
  return scope.serviceId === host.serviceId && scope.hostId === host.id && row.hostId === host.id
    && scope.assignmentId === row.id && scope.workspaceId === row.workspaceId && scope.configId === row.configId
    && scope.agentIdentityId === row.agentIdentityId && scope.runtimeAdapter === row.runtimeAdapter
    && scope.policyDigest === row.policyDigest;
}

/** Only a signed claim that names the already committed successor can get this signal. */
export class RotationCommitted extends TeamAccessError {
  constructor() { super("forbidden", 403, "Device credential already rotated."); }
}

export class HostEnrollment {
  constructor(readonly auth: TeamAuth, private readonly eligible?: (configId: string) => boolean) {}

  private async transaction<T>(operation: (store: HostEnrollmentStore) => Promise<T>) {
    try {
      return await this.auth.options.storage.transaction(storage => operation(new HostEnrollmentStore(storage)));
    } catch (error) {
      if (error instanceof TeamAccessError) throw error;
      // Never expose SQL parameters (including credential digests) or native errors.
      throw new TeamAccessError("unavailable", 503, "Unable to confirm device state. Refresh before retrying.");
    }
  }
  private async human(store: HostEnrollmentStore, identityId: string, accountId?: string) {
    const account = await store.storage.accounts.existingAccountForIdentity(identityId);
    const identity = await this.auth.options.publicStorage.getIdentity(identityId);
    if (!account || account.status !== "active" || account.providerId !== TEAM_AUTH_PROVIDER
      || (accountId !== undefined && account.accountId !== accountId)
      || identity?.type !== "human" || identity.status !== "active") deny();
    return account;
  }
  private async admin(store: HostEnrollmentStore, workspaceId: string, identityId: string) {
    await this.human(store, identityId);
    const resources = this.auth.options.publicStorage;
    const member = await resources.getWorkspaceMember(workspaceId, identityId);
    if (member?.status !== "active" || !["owner", "admin"].includes(member.accessRole)
      || (await resources.getWorkspace(workspaceId))?.status !== "active") deny();
  }
  private async actor(store: HostEnrollmentStore, request: HostedRequestAuthorization) {
    // Provider authentication precedes the transaction. Recheck that exact login after any wait.
    const actor = request.principal;
    const account = await this.human(store, actor.identityId, actor.accountId);
    const authority = await store.storage.accounts.existingServiceIdentity();
    const session = await store.storage.session(request.sessionId);
    if (authority?.serviceId !== actor.serviceId || !session || session.userId !== account.subject
      || !(session.expiresAt.getTime() > this.auth.now())) deny();
    return actor;
  }
  private async target(store: HostEnrollmentStore, host: HostRecord, workspaceId: string, configId: string) {
    const resources = this.auth.options.publicStorage;
    if ((this.eligible && !this.eligible(configId)) || host.revokedAt !== null || host.enrolledAt === null
      || (await store.storage.accounts.existingServiceIdentity())?.serviceId !== host.serviceId) deny();
    await this.human(store, host.ownerIdentityId, host.ownerAccountId);
    const agent = await store.profiles.getAgentConfig(configId);
    const workspace = await store.profiles.getWorkspaceConfig(workspaceId);
    if (!workspace || agent?.workspaceId !== workspaceId || agent.status !== "active" || !agent.runtimeAdapter) deny();
    const grant = await store.profiles.getGrant(workspaceId, configId);
    const identity = await resources.getIdentity(agent.agentIdentityId);
    if (grant?.state === "revoked" || identity?.type !== "agent" || identity.status !== "active"
      || (await resources.getWorkspace(workspaceId))?.status !== "active"
      || (await resources.getWorkspaceMember(workspaceId, host.ownerIdentityId))?.status !== "active"
      || (await resources.getWorkspaceMember(workspaceId, agent.agentIdentityId))?.status !== "active") deny();
    return { agentIdentityId: agent.agentIdentityId, runtimeAdapter: agent.runtimeAdapter,
      configDigest: digest(JSON.stringify([workspace, agent, grant?.revision ?? 0])) };
  }
  private async current(store: HostEnrollmentStore, host: HostRecord, row: HostAssignmentRecord) {
    if (row.revokedAt !== null || row.hostId !== host.id) deny();
    const target = await this.target(store, host, row.workspaceId, row.configId);
    if (target.configDigest !== row.configDigest || target.agentIdentityId !== row.agentIdentityId
      || target.runtimeAdapter !== row.runtimeAdapter) deny();
    if (row.approvedBy) await this.admin(store, row.workspaceId, row.approvedBy);
  }

  async list(request: HostedRequestAuthorization, workspaceId?: string) {
    await request.check();
    return this.transaction(async store => {
      const actor = await this.actor(store, request);
      if (workspaceId !== undefined) {
        await this.admin(store, workspaceId, actor.identityId);
        const rows = await store.forWorkspace(workspaceId);
        const names = new Map((await Promise.all([...new Set(rows.map(row => row.ownerIdentityId))]
          .map(id => this.auth.options.publicStorage.getIdentity(id))))
          .map(identity => [identity?.id, identity?.displayName]));
        return { assignments: rows.map(({ assignment, label, ownerIdentityId }) => ({
          ...assignmentSummary(assignment), hostLabel: label, ownerIdentityId, ownerDisplayName: names.get(ownerIdentityId),
        })) };
      }
      const hosts = await store.owned(actor.accountId);
      const assignments: AssignmentSummary[] = [];
      for (const host of hosts) {
        if (!owned(host, actor)) deny();
        assignments.push(...(await store.forHost(host.id)).map(assignmentSummary));
      }
      return { hosts: hosts.map(hostSummary), assignments };
    });
  }

  async manage(request: HostedRequestAuthorization, input: unknown, admit: () => void): Promise<HostManagementResult> {
    const parsed = hostManagementInput.safeParse(input);
    if (!parsed.success) throw new TeamAccessError("invalid-input", 400, "Invalid device request.");
    const command = parsed.data;
    await request.check();
    return this.transaction(async store => {
      const actor = await this.actor(store, request);
      const commit = async () => { await this.actor(store, request); admit(); return this.auth.now(); };
      if (command.action === "begin") {
        const now = await commit();
        const enrollment = { serviceId: actor.serviceId, hostId: randomUUID(), publicKey: command.publicKey,
          challenge: secret(), expiresAt: now + proofLifetime };
        await store.pending({ id: enrollment.hostId, serviceId: actor.serviceId, ownerIdentityId: actor.identityId,
          ownerAccountId: actor.accountId, label: command.label, publicKey: command.publicKey,
          proofHash: digest(enrollment.challenge), proofExpiresAt: enrollment.expiresAt }, now);
        return { enrollment };
      }
      if (command.action === "approve-assignment" || command.action === "revoke-assignment") {
        const row = await store.assignment(command.assignmentId);
        if (!row || row.workspaceId !== command.workspaceId || row.revokedAt !== null) deny();
        const host = await store.host(row.hostId);
        if (!host || host.serviceId !== actor.serviceId) deny();
        if (command.action === "revoke-assignment") {
          // The owner may withdraw a machine even after losing workspace access.
          if (!owned(host, actor)) await this.admin(store, row.workspaceId, actor.identityId);
          await store.revokeAssignment(row.id, await commit());
          return { revoked: true };
        }
        if (row.approvedBy !== null) deny();
        await this.current(store, host, row);
        await this.admin(store, row.workspaceId, actor.identityId);
        if ((await store.forWorkspace(row.workspaceId)).some(({ assignment }) => assignment.configId === row.configId
          && assignment.approvedBy !== null && assignment.revokedAt === null)) {
          throw new TeamAccessError("conflict", 409, "Revoke the current assignment first.");
        }
        await commit();
        return { assignment: assignmentSummary(await store.approve(row.id, actor.identityId) ?? deny()) };
      }
      const host = await store.host(command.hostId);
      if (!owned(host, actor) || host.revokedAt !== null) deny();
      if (command.action === "revoke-host") {
        await store.revokeHost(host.id, await commit());
        return { revoked: true };
      }
      if (command.action === "complete") {
        const hash = digest(command.challenge);
        if (host.enrolledAt !== null || !host.proofExpiresAt || host.proofHash !== hash
          || !verifyDeviceProof(host.publicKey, enrollmentPayload({ serviceId: host.serviceId,
            hostId: host.id, publicKey: host.publicKey, challenge: command.challenge,
            expiresAt: host.proofExpiresAt }), command.signature)) deny();
        if (await store.enrolledKey(host.publicKey)) {
          throw new TeamAccessError("conflict", 409, "Device already enrolled. Revoke the existing device first.");
        }
        return { host: hostSummary(await store.enroll(host.id, hash, await commit()) ?? deny()) };
      }
      // Only the host owner can propose an immutable policy. A different policy needs new approval.
      const { workspaceId, configId, policyDigest } = command;
      const target = await this.target(store, host, workspaceId, configId);
      await commit();
      return { assignment: assignmentSummary(await store.propose({
        id: randomUUID(), hostId: host.id, workspaceId, configId, policyDigest, ...target,
      })) };
    });
  }

  /** Pin the exact approved assignment at Start, even when the device is absent. */
  async withAssignment<T>(workspaceId: string, configId: string,
    operation: (routes: HostDeliveryStore, row: HostAssignmentRecord) => Promise<T>) {
    return this.transaction(async store => {
      const routes = new HostDeliveryStore(store.storage.database);
      const row = await routes.assignment(workspaceId, configId);
      if (!row) deny();
      const host = await store.host(row.hostId);
      if (!host) deny();
      await this.current(store, host, row);
      return operation(routes, row);
    });
  }

  /** Connector-only. Never serialize this result through a browser management route.
   * The first signed claim uses generation zero. Each subsequent claim also consumes
   * the previous random credential, atomically invalidating the earlier connection. */
  async exchange(input: unknown) {
    const parsed = deviceExchange.safeParse(input);
    if (!parsed.success) deny();
    const proof = parsed.data;
    const { serviceId, hostId, assignmentId, workspaceId, configId, agentIdentityId, runtimeAdapter, policyDigest } = proof;
    const scope = Object.freeze({ serviceId, hostId, assignmentId, workspaceId, configId, agentIdentityId, runtimeAdapter, policyDigest });
    const result = await this.transaction(async store => {
      const host = await store.host(hostId), row = await store.assignment(assignmentId);
      if (!host || !row || !row.approvedBy || !matches(scope, host, row)
        || !verifyDeviceProof(host.publicKey, exchangePayload(proof), proof.signature)) deny();
      if (proof.generation + 1 === row.generation && proof.nextCredential && digest(proof.nextCredential) === row.credentialHash) {
        throw new RotationCommitted();
      }
      if (proof.generation !== row.generation || (row.generation === 0 ? proof.credential !== undefined || row.credentialHash !== null
        : !proof.credential || digest(proof.credential) !== row.credentialHash)) deny();
      await this.current(store, host, row);
      const now = this.auth.now();
      if (Math.abs(now - proof.issuedAt) > 60_000) deny();
      // A connector can persist the next secret before exchange so a lost response
      // never strands the device. Both secrets are covered by its signature.
      const credential = proof.nextCredential ?? secret(), expiresAt = now + credentialLifetime;
      if (credential === proof.credential) deny();
      if (!await store.rotate(row, digest(credential), now, expiresAt)) deny();
      return { credential, expiresAt, generation: row.generation + 1 };
    });
    // The connector must recheck this handle at admission and result commit. A
    // device cannot supply a new target to a connection authenticated for another.
    const generation = result.generation;
    const run = async <T>(expected: ExecutionScope, operation: (routes: HostDeliveryStore) => Promise<T>) => {
      const target = { ...expected };
      return this.transaction(async store => {
        const host = await store.host(hostId), row = await store.assignment(assignmentId);
        if (!host || !row || !row.approvedBy || !row.credentialHash || row.generation !== generation
          || !matches(scope, host, row) || !matches(target, host, row)) deny();
        await this.current(store, host, row);
        if (!row.credentialExpiresAt || row.credentialExpiresAt <= this.auth.now()) deny();
        return operation(new HostDeliveryStore(store.storage.database));
      });
    };
    return { ...result, scope, run, check: (expected: ExecutionScope) => run(expected, async () => {}) };
  }
}
