import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const bytes32 = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const signature = z.string().regex(/^[a-zA-Z0-9_-]{86}$/);

/** Browser management never accepts a private key, credential, actor, path or Runtime command. */
export const hostManagementInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("begin"), publicKey: bytes32,
    label: z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f\x7f]+$/) }),
  z.strictObject({ action: z.literal("complete"), hostId: id, challenge: bytes32, signature }),
  z.strictObject({ action: z.literal("revoke-host"), hostId: id }),
  z.strictObject({ action: z.literal("request-assignment"), hostId: id, workspaceId: id, configId: id, policyDigest: digest }),
  z.strictObject({ action: z.literal("approve-assignment"), workspaceId: id, assignmentId: id }),
  z.strictObject({ action: z.literal("revoke-assignment"), workspaceId: id, assignmentId: id }),
]);
export type HostManagementInput = z.infer<typeof hostManagementInput>;
export interface EnrollmentChallenge {
  serviceId: string;
  hostId: string;
  publicKey: string;
  challenge: string;
  expiresAt: number;
}
export interface ExecutionHostSummary {
  hostId: string;
  label: string;
  enrolledAt: number;
  lastSeenAt: number | null;
  revoked: boolean;
}
export interface AssignmentSummary {
  assignmentId: string;
  hostId: string;
  workspaceId: string;
  configId: string;
  agentIdentityId: string;
  runtimeAdapter: string;
  /** Commitment to the host owner's local policy, including the allowed source root. */
  policyDigest: string;
  state: "pending" | "approved" | "revoked";
}
export type HostManagementResult = { enrollment: EnrollmentChallenge } | { host: ExecutionHostSummary }
  | { assignment: AssignmentSummary } | { revoked: true };

/** Private device exchange. A new credential replaces the previous one on each connection. */
export const deviceExchange = z.strictObject({
  serviceId: id, hostId: id, assignmentId: id, workspaceId: id, configId: id, agentIdentityId: id,
  runtimeAdapter: id, policyDigest: digest, generation: z.number().int().nonnegative(),
  issuedAt: z.number().int().positive(), credential: bytes32.optional(), nextCredential: bytes32.optional(), signature,
});
export type DeviceExchange = z.infer<typeof deviceExchange>;
export type ExecutionScope = Pick<DeviceExchange,
  "serviceId" | "hostId" | "assignmentId" | "workspaceId" | "configId" | "agentIdentityId" | "runtimeAdapter" | "policyDigest">;

export interface OwnedDevices { hosts: ExecutionHostSummary[]; assignments: AssignmentSummary[] }
export type WorkspaceAssignment = AssignmentSummary & { hostLabel: string; ownerIdentityId: string; ownerDisplayName?: string };
export interface WorkspaceAssignments { assignments: WorkspaceAssignment[] }

// Strict import formats for the browser. Never forward arbitrary pasted JSON.
export const pairingRequest = hostManagementInput.options[0];
export const pairingProof = z.strictObject({
  complete: hostManagementInput.options[1], policyDigest: digest, adapter: id,
});
export const devicePolicy = z.strictObject({ hostId: id, policyDigest: digest, adapter: id });
export type DevicePolicy = z.infer<typeof devicePolicy>;
