import type {
  AccountPrincipal, AccountWorkspaceAccess, ConversationMetadata, ResolvedAccountSession,
} from "@minu/channels-core";
import { AccountAccessError, AccountPrincipalResolver } from "./account-principal.ts";

/** This boundary grants collaboration access only, never native execution or configuration rights. */
export type HostedResourceAction = "read" | "participate";
export interface HostedConversationReader {
  getConversationMetadata(conversationId: string): Promise<ConversationMetadata | undefined>;
}
export interface HostedWorkspaceGuard {
  readonly principal: Readonly<AccountPrincipal>;
  readonly workspaceId: string;
  readonly action: HostedResourceAction;
  /** Call at actual admission/output boundaries; this is not a transaction or cancellation mechanism. */
  readonly check: () => Promise<AccountWorkspaceAccess>;
}
export interface HostedConversationGuard extends HostedWorkspaceGuard {
  readonly conversationId: string;
}
export interface HostedRequestAuthorization {
  /** Server-only request pin; never serialize to browser resource DTOs. */
  readonly sessionId: string;
  readonly principal: Readonly<AccountPrincipal>;
  /** Revalidate the pinned account/session after non-resource I/O. */
  check(): Promise<Readonly<AccountPrincipal>>;
  workspace(workspaceId: string, action: HostedResourceAction): Promise<HostedWorkspaceGuard>;
  conversation(conversationId: string, action: HostedResourceAction): Promise<HostedConversationGuard>;
}

function validId(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
}
function requireAction(action: HostedResourceAction): void {
  if (action !== "read" && action !== "participate") throw new AccountAccessError("forbidden");
}
async function safe<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    if (error instanceof AccountAccessError) throw error;
    throw new AccountAccessError("unavailable");
  }
}

/** Server-only policy primitives. Public route wiring must explicitly invoke their guards. */
export class HostedAuthorization {
  constructor(private readonly options: { resolver: AccountPrincipalResolver; resources: HostedConversationReader }) {}

  async authenticate(headers: Headers): Promise<HostedRequestAuthorization> {
    return safe(async () => {
      // Never retain a caller-owned Headers object or pass our private copy to a verifier.
      const captured = new Headers(headers);
      const credentials = () => new Headers(captured);
      const initial = await this.options.resolver.authenticate(credentials());
      const principal = Object.freeze({ ...initial.principal });
      const sessionId = initial.sessionId;
      if (captured.get("x-minu-team-account") !== principal.accountId
        || captured.get("x-minu-team-service") !== principal.serviceId) {
        throw new AccountAccessError("unauthenticated");
      }
      const requireSameSession = (current: ResolvedAccountSession) => {
        const p = current.principal;
        if (current.sessionId !== sessionId || p.kind !== principal.kind || p.accountId !== principal.accountId
          || p.identityId !== principal.identityId || p.serviceId !== principal.serviceId) {
          throw new AccountAccessError("unauthenticated");
        }
      };
      const workspaceCheck = async (workspaceId: string, action: HostedResourceAction) => {
        requireAction(action);
        if (!validId(workspaceId)) throw new AccountAccessError("forbidden");
        const current = await this.options.resolver.requireWorkspaceAccess({
          headers: credentials(), workspaceId, action, serviceId: principal.serviceId, actorIdentityId: principal.identityId,
        });
        requireSameSession(current);
        // Membership/resource reads may await I/O after the resolver initially verified the session.
        requireSameSession(await this.options.resolver.authenticate(credentials()));
        return current;
      };
      const conversationSnapshot = (value: ConversationMetadata | undefined, conversationId: string,
        action: HostedResourceAction, workspaceId?: string) => {
        if (!value || value.id !== conversationId || !validId(value.workspaceId)
          || (workspaceId !== undefined && value.workspaceId !== workspaceId)
          || (value.deletionPending !== undefined && value.deletionPending !== false)
          || !Array.isArray(value.participants)) throw new AccountAccessError("forbidden");
        const ids = new Set<string>();
        const roster = value.participants.map(participant => {
          if (!participant || !validId(participant.id) || ids.has(participant.id)
            || !["human", "agent", "service"].includes(participant.type)
            || (participant.status !== undefined && participant.status !== "active" && participant.status !== "disabled")) {
            throw new AccountAccessError("forbidden");
          }
          ids.add(participant.id);
          return { id: participant.id, type: participant.type, status: participant.status };
        });
        if (action === "participate" && !roster.some(p => p.id === principal.identityId
          && p.type === "human" && p.status !== "disabled")) throw new AccountAccessError("forbidden");
        return { workspaceId: value.workspaceId, fingerprint: JSON.stringify([value.id, value.workspaceId, value.deletionPending, roster]) };
      };
      const request: HostedRequestAuthorization = {
        sessionId,
        principal,
        check: () => safe(async () => { requireSameSession(await this.options.resolver.authenticate(credentials())); return principal; }),
        workspace: async (workspaceId, action) => safe(async () => {
          const check = () => safe(() => workspaceCheck(workspaceId, action));
          await check();
          return Object.freeze({ principal, workspaceId, action, check });
        }),
        conversation: async (conversationId, action) => safe(async () => {
          requireAction(action);
          if (!validId(conversationId)) throw new AccountAccessError("forbidden");
          let pinnedWorkspace: string | undefined;
          const check = () => safe(async () => {
            // Authenticate before resource lookup; then check again after asynchronous metadata I/O.
            requireSameSession(await this.options.resolver.authenticate(credentials()));
            const first = await this.options.resources.getConversationMetadata(conversationId);
            const start = conversationSnapshot(first, conversationId, action, pinnedWorkspace);
            await workspaceCheck(start.workspaceId, action);
            const latest = await this.options.resources.getConversationMetadata(conversationId);
            const end = conversationSnapshot(latest, conversationId, action, start.workspaceId);
            const access = await workspaceCheck(end.workspaceId, action);
            // A reader may return a live object; do not accept a roster changed while the final check awaited.
            if (conversationSnapshot(latest, conversationId, action, end.workspaceId).fingerprint !== end.fingerprint) {
              throw new AccountAccessError("forbidden");
            }
            pinnedWorkspace = end.workspaceId;
            return access;
          });
          await check();
          return Object.freeze({ principal, workspaceId: pinnedWorkspace!, conversationId, action, check });
        }),
      };
      return Object.freeze(request);
    });
  }
}
