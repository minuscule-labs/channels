/** Safe browser catalog; native configuration and session references stay server-only. */
export interface SharedAgentAvailability {
  configId: string;
  workspaceId: string;
  label: string;
  adapter: string;
  fingerprint: string;
  revision: number;
  state: "unapproved" | "approved" | "revoked" | "stale";
  nativeAccess: "full-os-user";
  canApprove: boolean;
  /** Durable approval exists, even when the designated/current profile is stale. */
  canRevoke: boolean;
}
export interface SharedAgentCatalog {
  agents: SharedAgentAvailability[];
  role: "owner" | "admin" | "member";
}
export interface SharedAgentGrantInput {
  expectedRevision: number;
  fingerprint: string;
  state: "approved" | "revoked";
  acknowledgeNativeFullAccess?: boolean;
}
