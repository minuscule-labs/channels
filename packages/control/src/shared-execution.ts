import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { ConversationStorage } from "@minu/channels-core";
import type { ConversationClient } from "@minu/channels-core/client";
import type { ConversationAgentBindingRecord, LocalWorkspaceConfig, RelayBindingStore, SharedExecutionSession, SharedExecutionGrantContext, SharedExecutionStore, WorkspaceAgentConfig } from "@minu/channels-relay";
import type { SharedAgentAvailability } from "./shared-execution-contracts.ts";

export class SharedExecutionDeniedError extends Error {
  constructor() { super("Shared execution is unavailable or not approved"); }
}
export interface SharedExecutionProfile {
  /** Immutable operator-supplied configuration snapshot; never accepted from HTTP. */
  workspace: LocalWorkspaceConfig;
  agent: WorkspaceAgentConfig;
  cwd: string;
  label: string;
}
export interface SharedExecutionPolicy {
  readonly client: ConversationClient;
  readonly bindingStore: RelayBindingStore;
  authorizeLaunch(input: { conversationId: string; actorIdentityId: string; workspace: LocalWorkspaceConfig; agent: WorkspaceAgentConfig; cwd: string }): Promise<string>;
  rememberSession(session: SharedExecutionSession): Promise<void>;
  authorizeBinding(binding: ConversationAgentBindingRecord, actorIdentityId?: string): Promise<void>;
}
function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${JSON.stringify(key)}:${canonical(value)}`).join(",")}}`;
}
type PublicExecutionResources = Pick<ConversationStorage, "getIdentity" | "getWorkspace" | "listWorkspaceMembers" | "getConversationMetadata">;
const authorities = new WeakMap<object, Readonly<{ resources?: PublicExecutionResources; store: SharedExecutionStore }>>();
/** Factory registration, not a caller-provided label claiming resource authority. */
export function sharedExecutionAuthority(policy: object) { return authorities.get(policy); }
const deny = (): never => { throw new SharedExecutionDeniedError(); };
/** Factory is deliberately optional: no hosted route can create a policy or designate profiles. */
export async function createSharedExecutionPolicy(options: {
  client: ConversationClient; bindingStore: RelayBindingStore; store: SharedExecutionStore;
  profiles: readonly SharedExecutionProfile[];
  resources?: PublicExecutionResources;
}) {
  const { client, bindingStore, store, resources } = options;
  const profiles = await Promise.all(options.profiles.map(async profile => {
    const copy = structuredClone(profile);
    if (!copy.label.trim() || copy.label.length > 80 || /[\u0000-\u001f\u007f]/.test(copy.label)
      || copy.agent.workspaceId !== copy.workspace.workspaceId || !copy.agent.runtimeAdapter || !/^[a-zA-Z0-9_-]{1,80}$/.test(copy.agent.runtimeAdapter) || copy.agent.status !== "active") deny();
    const cwd = await realpath(copy.cwd);
    const resolvedRoot = await realpath(copy.workspace.rootUri.startsWith("file:") ? new URL(copy.workspace.rootUri) : copy.workspace.rootUri);
    const fingerprint = createHash("sha256").update(canonical({ workspace: copy.workspace, agent: copy.agent, cwd, resolvedRoot, nativeAccess: "full-os-user", contract: 1 })).digest("hex");
    return { ...copy, resolvedCwd: cwd, resolvedRoot, fingerprint };
  }));
  const key = (workspaceId: string, configId: string) => JSON.stringify([workspaceId, configId]);
  const designated = new Map(profiles.map(profile => [key(profile.workspace.workspaceId, profile.agent.id), profile]));
  if (designated.size !== profiles.length || new Set(profiles.map(profile => key(profile.workspace.workspaceId, profile.agent.agentIdentityId))).size !== profiles.length) deny();
  const current = async (workspaceId: string, configId: string, source: Pick<RelayBindingStore, "getWorkspaceConfig" | "getAgentConfig"> = bindingStore) => {
    const profile = designated.get(key(workspaceId, configId));
    if (!profile) return deny();
    const [workspace, agent, cwd, root] = await Promise.all([source.getWorkspaceConfig(workspaceId), source.getAgentConfig(configId), realpath(profile.cwd), realpath(profile.workspace.rootUri.startsWith("file:") ? new URL(profile.workspace.rootUri) : profile.workspace.rootUri)]);
    if (canonical(workspace) !== canonical(profile.workspace) || canonical(agent) !== canonical(profile.agent) || cwd !== profile.resolvedCwd || root !== profile.resolvedRoot) deny();
    return profile;
  };
  const approved = async (workspaceId: string, configId: string) => {
    const profile = await current(workspaceId, configId);
    const grant = await store.getGrant(workspaceId, configId);
    if (!grant || grant.workspaceId !== workspaceId || grant.configId !== configId || grant.state !== "approved"
      || grant.nativeAccess !== "full-os-user" || grant.fingerprint !== profile.fingerprint) deny();
    return profile;
  };
  const actor = async (workspaceId: string, identityId: string, conversationId?: string, admin = false, verifyAgent = true) => {
    const [members, identity, workspace, conversation] = await Promise.all([
      resources ? resources.listWorkspaceMembers(workspaceId) : client.listWorkspaceMembers(workspaceId),
      resources ? resources.getIdentity(identityId) : client.getIdentity(identityId),
      resources ? resources.getWorkspace(workspaceId) : client.getWorkspace(workspaceId),
      conversationId ? (resources ? resources.getConversationMetadata(conversationId) : client.getConversation(conversationId)) : Promise.resolve(undefined)]);
    const member = members.find(member => member.identityId === identityId && member.workspaceId === workspaceId && member.status === "active");
    if (!identity || !workspace || !member || workspace.id !== workspaceId || workspace.status !== "active" || identity.id !== identityId || identity.status !== "active"
      || (admin && (identity.type !== "human" || !["owner", "admin"].includes(member.accessRole)))
      || (conversationId && (!conversation || conversation.workspaceId !== workspaceId || conversation.deletionPending
        || !conversation.participants.some(participant => participant.id === identityId && participant.status !== "disabled")))) deny();
    if (verifyAgent && identity!.type !== "human") {
      const candidates = profiles.filter(profile => profile.workspace.workspaceId === workspaceId && profile.agent.agentIdentityId === identityId);
      if (candidates.length !== 1) deny();
      await approved(workspaceId, candidates[0]!.agent.id);
    }
  };
  const safe = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await operation(); } catch { return deny(); }
  };
  const policy = {
    client: client,
    bindingStore: bindingStore,
    authorizeLaunch: (input: { conversationId: string; actorIdentityId: string; workspace: LocalWorkspaceConfig; agent: WorkspaceAgentConfig; cwd: string }) => safe(async () => {
      const profile = await current(input.workspace.workspaceId, input.agent.id);
      // Compare the actual resolved launch inputs, not only a mutable config ID.
      if (canonical(input.workspace) !== canonical(profile.workspace) || canonical(input.agent) !== canonical(profile.agent)
        || input.cwd !== profile.resolvedCwd) deny();
      await actor(profile.workspace.workspaceId, input.actorIdentityId, input.conversationId);
      await actor(profile.workspace.workspaceId, profile.agent.agentIdentityId, input.conversationId);
      await approved(profile.workspace.workspaceId, profile.agent.id);
      // Public admission is repeated after private configuration, filesystem and
      // grant I/O. These independent stores do not form a global transaction.
      await actor(profile.workspace.workspaceId, input.actorIdentityId, input.conversationId, false, false);
      await actor(profile.workspace.workspaceId, profile.agent.agentIdentityId, input.conversationId, false, false);
      return profile.fingerprint;
    }),
    rememberSession: (session: SharedExecutionSession) => safe(() => store.putSession(session)),
    authorizeBinding: (binding: ConversationAgentBindingRecord, actorIdentityId = binding.agentIdentityId) => safe(async () => {
      const [session, fresh] = await Promise.all([store.getSession(binding.runtimeAdapter, binding.runtimeSessionId), bindingStore.getBinding(binding.id)]);
      if (!fresh || fresh.state === "disabled" || fresh.agentIdentityId !== binding.agentIdentityId
        || fresh.id !== binding.id || fresh.generation !== binding.generation || fresh.workspaceId !== binding.workspaceId
        || fresh.workspaceAgentConfigId !== binding.workspaceAgentConfigId || fresh.conversationId !== binding.conversationId
        || fresh.runtimeAdapter !== binding.runtimeAdapter || fresh.runtimeSessionId !== binding.runtimeSessionId
        || fresh.runtimeOwnerId !== binding.runtimeOwnerId) deny();
      if (!session || session.runtimeAdapter !== binding.runtimeAdapter || session.sessionId !== binding.runtimeSessionId
        || !binding.runtimeOwnerId || session.ownerId !== binding.runtimeOwnerId || session.workspaceId !== binding.workspaceId
        || session.configId !== binding.workspaceAgentConfigId || session.conversationId !== binding.conversationId) deny();
      await actor(binding.workspaceId, actorIdentityId, binding.conversationId);
      await actor(binding.workspaceId, binding.agentIdentityId, binding.conversationId);
      const profile = await approved(binding.workspaceId, binding.workspaceAgentConfigId);
      if (profile.agent.agentIdentityId !== binding.agentIdentityId || profile.agent.runtimeAdapter !== binding.runtimeAdapter
        || profile.fingerprint !== session!.fingerprint) deny();
      await actor(binding.workspaceId, actorIdentityId, binding.conversationId, false, false);
      await actor(binding.workspaceId, binding.agentIdentityId, binding.conversationId, false, false);
    }),
    catalog: (workspaceId: string, actorIdentityId: string): Promise<SharedAgentAvailability[]> => safe(async () => {
      await actor(workspaceId, actorIdentityId);
      const result: SharedAgentAvailability[] = await Promise.all(profiles.filter(profile => profile.workspace.workspaceId === workspaceId).map(async profile => {
        const grant = await store.getGrant(workspaceId, profile.agent.id);
        let stale = grant !== undefined && grant.fingerprint !== profile.fingerprint, canApprove = true;
        try { await current(workspaceId, profile.agent.id); } catch { stale = true; canApprove = false; }
        return { configId: profile.agent.id, workspaceId, label: profile.label, adapter: profile.agent.runtimeAdapter!, fingerprint: profile.fingerprint,
          revision: grant?.revision ?? 0, canApprove, canRevoke: grant?.state === "approved", state: stale ? "stale" : grant?.state ?? "unapproved", nativeAccess: "full-os-user" } satisfies SharedAgentAvailability;
      }));
      await actor(workspaceId, actorIdentityId);
      return result;
    }),
    changeGrant: (input: { workspaceId: string; configId: string; actorIdentityId: string; expectedRevision: number; fingerprint: string; state: "approved" | "revoked"; acknowledgeNativeFullAccess?: boolean }, admit?: (context: SharedExecutionGrantContext) => Promise<void>) => safe(async () => {
      if (!["approved", "revoked"].includes(input.state) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) deny();
      const profile = designated.get(key(input.workspaceId, input.configId));
      if (!profile || input.fingerprint !== profile.fingerprint) deny();
      if (input.state === "approved") {
        if (input.acknowledgeNativeFullAccess !== true) deny();
        await current(input.workspaceId, input.configId);
      }
      await actor(input.workspaceId, input.actorIdentityId, undefined, true);
      if (!await store.putGrant({ workspaceId: input.workspaceId, configId: input.configId, fingerprint: input.fingerprint,
        revision: input.expectedRevision + 1, state: input.state, actorIdentityId: input.actorIdentityId,
        nativeAccess: "full-os-user", updatedAt: new Date().toISOString() }, input.expectedRevision, admit ? async context => {
          if (input.state === "approved") await current(input.workspaceId, input.configId, context.profiles);
          await actor(input.workspaceId,input.actorIdentityId,undefined,true);
          await admit(context);
        } : undefined)) deny();
    }),
  };
  authorities.set(policy, Object.freeze({ resources, store }));
  return policy;
}
