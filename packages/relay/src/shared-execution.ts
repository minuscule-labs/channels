import type { RelayBindingStore } from "./binding-store.ts";
/** Durable workspace availability overrides. Historical approved/revoked values mean enabled/disabled. */
export interface SharedExecutionGrant {
  workspaceId: string;
  configId: string;
  fingerprint: string;
  revision: number;
  state: "approved" | "revoked";
  actorIdentityId: string;
  nativeAccess: "full-os-user";
  updatedAt: string;
}
export interface SharedExecutionSession {
  runtimeAdapter: string;
  sessionId: string;
  ownerId: string;
  workspaceId: string;
  configId: string;
  conversationId: string;
  fingerprint: string;
  /** Stable execution assignment, distinct from the immutable launch snapshot. */
  assignmentFingerprint?: string;
}
export interface SharedExecutionGrantContext {
  store: SharedExecutionStore;
  profiles: Pick<RelayBindingStore, "getWorkspaceConfig" | "getAgentConfig">;
}
export interface SharedExecutionStore {
  getGrant(workspaceId: string, configId: string): Promise<SharedExecutionGrant | undefined>;
  /** expectedRevision=0 creates only; a revoked record is never silently recreated. */
  putGrant(grant: SharedExecutionGrant, expectedRevision: number, admit?: (context: SharedExecutionGrantContext) => Promise<void>): Promise<boolean>;
  getSession(runtimeAdapter: string, sessionId: string): Promise<SharedExecutionSession | undefined>;
  putSession(session: SharedExecutionSession): Promise<void>;
}
