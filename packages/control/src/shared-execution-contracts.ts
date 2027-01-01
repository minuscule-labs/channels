/** Safe workspace-agent availability; native configuration/session details stay private. */
export interface WorkspaceAgentAvailability {
  configId: string;
  workspaceId: string;
  label: string;
  adapter: string;
  /** Present only for slots that can run on an approved device. */
  device?: "online" | "offline" | "unavailable";
  revision: number;
  enabled: boolean;
  available: boolean;
  state: "enabled" | "disabled" | "unavailable";
}
export interface WorkspaceAgentCatalog {
  agents: WorkspaceAgentAvailability[];
  role: "owner" | "admin" | "member";
}
export interface WorkspaceAgentAvailabilityInput {
  expectedRevision: number;
  enabled: boolean;
}
