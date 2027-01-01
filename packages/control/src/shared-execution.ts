import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { ConversationStorage } from "@minu/channels-core";
import type { ConversationClient } from "@minu/channels-core/client";
import { sameExecutionTarget } from "@minu/channels-relay";
import type { ConversationAgentBindingRecord, LocalWorkspaceConfig, RelayBindingStore, SharedExecutionSession, SharedExecutionGrantContext, SharedExecutionStore, WorkspaceAgentConfig } from "@minu/channels-relay";
import type { WorkspaceAgentAvailability } from "./shared-execution-contracts.ts";

export class SharedExecutionDeniedError extends Error {
  constructor() { super("Workspace agent execution is unavailable or disabled"); }
}
export interface SharedExecutionProfile {
  /** Operator-supplied assignment. Routine settings are read from current configuration. */
  workspace: LocalWorkspaceConfig;
  agent: WorkspaceAgentConfig;
  cwd: string;
  label: string;
  connectedOnly?: boolean;
}
export interface SharedExecutionAdmission {
  /** Immutable actual launch snapshot, not a continuing availability grant. */
  fingerprint: string;
  assignmentFingerprint: string;
}
export interface SharedExecutionPolicy {
  readonly client: ConversationClient;
  readonly bindingStore: RelayBindingStore;
  authorizeLaunch(input: { conversationId: string; actorIdentityId: string; workspace: LocalWorkspaceConfig; agent: WorkspaceAgentConfig; cwd: string }): Promise<SharedExecutionAdmission>;
  rememberSession(session: SharedExecutionSession): Promise<void>;
  authorizeBinding(binding: ConversationAgentBindingRecord, actorIdentityId?: string): Promise<void>;
}
function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
type PublicExecutionResources = Pick<ConversationStorage, "getIdentity" | "getWorkspace" | "listWorkspaceMembers" | "getConversationMetadata">;
const authorities = new WeakMap<object, Readonly<{ resources?: PublicExecutionResources; store: SharedExecutionStore }>>();
export function sharedExecutionAuthority(policy: object) { return authorities.get(policy); }
function deny(): never { throw new SharedExecutionDeniedError(); }
export async function createSharedExecutionPolicy(options: {
  client: ConversationClient; bindingStore: RelayBindingStore; store: SharedExecutionStore;
  profiles: readonly SharedExecutionProfile[]; resources?: PublicExecutionResources;
}) {
  const { client, bindingStore, store, resources } = options;
  const prepare = async (value: SharedExecutionProfile) => {
    const profile = structuredClone(value);
    if (!profile.label.trim() || profile.label.length > 80 || /[\u0000-\u001f\u007f]/.test(profile.label)
      || profile.agent.workspaceId !== profile.workspace.workspaceId || !profile.agent.runtimeAdapter
      || !/^[a-zA-Z0-9_-]{1,80}$/.test(profile.agent.runtimeAdapter)) deny();
    const cwd = await realpath(profile.cwd), root = await realpath(profile.workspace.rootUri.startsWith("file:") ? new URL(profile.workspace.rootUri) : profile.workspace.rootUri);
    const assignmentFingerprint = hash({workspaceId:profile.workspace.workspaceId,configId:profile.agent.id,agentIdentityId:profile.agent.agentIdentityId,
      runtimeAdapter:profile.agent.runtimeAdapter,cwd,root,contract:2});
    const legacyFingerprint = hash({workspace:profile.workspace,agent:profile.agent,cwd,resolvedRoot:root,nativeAccess:"full-os-user",contract:1});
    return {...profile,resolvedCwd:cwd,resolvedRoot:root,assignmentFingerprint,legacyFingerprint};
  };
  let profiles = await Promise.all(options.profiles.map(prepare));
  const key = (workspaceId: string, configId: string) => JSON.stringify([workspaceId,configId]);
  let designated = new Map(profiles.map(profile=>[key(profile.workspace.workspaceId,profile.agent.id),profile]));
  if (designated.size !== profiles.length || new Set(profiles.map(profile=>key(profile.workspace.workspaceId,profile.agent.agentIdentityId))).size !== profiles.length) deny();
  const current = async (workspaceId: string, configId: string, source: Pick<RelayBindingStore,"getWorkspaceConfig"|"getAgentConfig"> = bindingStore) => {
    const profile = designated.get(key(workspaceId,configId)); if (!profile) deny();
    const [workspace,agent,cwd] = await Promise.all([source.getWorkspaceConfig(workspaceId),source.getAgentConfig(configId),realpath(profile.cwd)]);
    if (!workspace || !agent || workspace.workspaceId !== workspaceId || agent.id !== configId || agent.workspaceId !== workspaceId
      || agent.agentIdentityId !== profile.agent.agentIdentityId || agent.runtimeAdapter !== profile.agent.runtimeAdapter || agent.status !== "active"
      || cwd !== profile.resolvedCwd) deny();
    const root = await realpath(workspace.rootUri.startsWith("file:") ? new URL(workspace.rootUri) : workspace.rootUri);
    if (root !== profile.resolvedRoot || designated.get(key(workspaceId,configId))!==profile) deny();
    return {profile,workspace,agent};
  };
  const override = async (workspaceId:string,configId:string) => {
    const record=await store.getGrant(workspaceId,configId);
    if(record && (record.workspaceId!==workspaceId || record.configId!==configId || !Number.isSafeInteger(record.revision) || record.revision<1
      || !["approved","revoked"].includes(record.state) || record.nativeAccess!=="full-os-user")) deny();
    return record;
  };
  const enabled = async (workspaceId: string, configId: string) => {
    const context = await current(workspaceId,configId), record = await override(workspaceId,configId);
    // Historical revoked overrides remain OFF. Absence is the configured default, never an implicit write/re-enable.
    if (record?.state === "revoked") deny();
    return context;
  };
  const publicAdmission = async (workspaceId:string, actorId:string, targetId?:string, conversationId?:string, admin=false) => {
    const ids=[...new Set([actorId,...(targetId?[targetId]:[])])];
    const [members,workspace,conversation,identities]=await Promise.all([
      resources?resources.listWorkspaceMembers(workspaceId):client.listWorkspaceMembers(workspaceId),
      resources?resources.getWorkspace(workspaceId):client.getWorkspace(workspaceId),
      conversationId?(resources?resources.getConversationMetadata(conversationId):client.getConversation(conversationId)):Promise.resolve(undefined),
      Promise.all(ids.map(id=>resources?resources.getIdentity(id):client.getIdentity(id))),
    ]);
    if (!workspace || workspace.id!==workspaceId || workspace.status!=="active" || (conversationId && (!conversation || conversation.workspaceId!==workspaceId || conversation.deletionPending))) deny();
    for (const id of ids) {
      const identity=identities.find(item=>item?.id===id), member=members.find(item=>item.workspaceId===workspaceId && item.identityId===id && item.status==="active");
      if (!identity || identity.status!=="active" || !member
        || (conversationId && !conversation!.participants.some(item=>item.id===id && item.status!=="disabled"))
        || (admin && id===actorId && (identity.type!=="human" || !["owner","admin"].includes(member.accessRole)))) deny();
    }
    return identities.find(item=>item?.id===actorId)!;
  };
  const participants = async (workspaceId:string, actorId:string, targetId:string, conversationId:string) => {
    const actor=await publicAdmission(workspaceId,actorId,targetId,conversationId);
    if (actor.type!=="human" && actorId!==targetId) {
      const own=profiles.find(profile=>profile.workspace.workspaceId===workspaceId && profile.agent.agentIdentityId===actorId);
      if (!own) deny();
      await enabled(workspaceId,own.agent.id);
      await publicAdmission(workspaceId,actorId,targetId,conversationId);
    }
  };
  const safe = async <T>(operation:()=>Promise<T>):Promise<T> => {try{return await operation();}catch{return deny();}};
  const policy = {
    client,bindingStore,
    /** Trusted in-process operator configuration only; no browser can supply a root or adapter. */
    async replaceProfiles(values: readonly SharedExecutionProfile[]) {
      const next=await Promise.all(values.map(prepare));
      const map=new Map(next.map(profile=>[key(profile.workspace.workspaceId,profile.agent.id),profile]));
      if(map.size!==next.length || new Set(next.map(profile=>key(profile.workspace.workspaceId,profile.agent.agentIdentityId))).size!==next.length)deny();
      profiles=next;designated=map; // Publish only after the complete replacement validates.
    },
    authorizeLaunch:(input:{conversationId:string;actorIdentityId:string;workspace:LocalWorkspaceConfig;agent:WorkspaceAgentConfig;cwd:string})=>safe(async()=>{
      const {profile,workspace,agent}=await enabled(input.workspace.workspaceId,input.agent.id);
      if (profile.connectedOnly) deny();
      if (canonical(input.workspace)!==canonical(workspace) || canonical(input.agent)!==canonical(agent) || input.cwd!==profile.resolvedCwd) deny();
      await participants(workspace.workspaceId,input.actorIdentityId,agent.agentIdentityId,input.conversationId);
      if(designated.get(key(workspace.workspaceId,agent.id))!==profile)deny();
      return {fingerprint:hash({workspace,agent,cwd:input.cwd,resolvedRoot:profile.resolvedRoot,nativeAccess:"full-os-user",contract:1}),assignmentFingerprint:profile.assignmentFingerprint};
    }),
    rememberSession:(session:SharedExecutionSession)=>safe(()=>store.putSession(session)),
    authorizeBinding:(binding:ConversationAgentBindingRecord,actorId=binding.agentIdentityId)=>safe(async()=>{
      const [session,fresh]=await Promise.all([store.getSession(binding.runtimeAdapter,binding.runtimeSessionId),bindingStore.getBinding(binding.id)]);
      if (!fresh || fresh.state==="disabled" || fresh.agentIdentityId!==binding.agentIdentityId || fresh.id!==binding.id || fresh.generation!==binding.generation
        || fresh.workspaceId!==binding.workspaceId || fresh.workspaceAgentConfigId!==binding.workspaceAgentConfigId || fresh.conversationId!==binding.conversationId
        || !sameExecutionTarget(fresh,binding) || fresh.runtimeSessionId!==binding.runtimeSessionId || fresh.runtimeOwnerId!==binding.runtimeOwnerId) deny();
      if (!session || session.runtimeAdapter!==binding.runtimeAdapter || session.sessionId!==binding.runtimeSessionId || !binding.runtimeOwnerId
        || !/^[a-f0-9]{64}$/.test(session.fingerprint) || session.ownerId!==binding.runtimeOwnerId || session.workspaceId!==binding.workspaceId || session.configId!==binding.workspaceAgentConfigId || session.conversationId!==binding.conversationId) deny();
      const {profile}=await enabled(binding.workspaceId,binding.workspaceAgentConfigId);
      if (profile.connectedOnly || profile.agent.agentIdentityId!==binding.agentIdentityId || profile.agent.runtimeAdapter!==binding.runtimeAdapter
        || (session.assignmentFingerprint ? session.assignmentFingerprint!==profile.assignmentFingerprint : session.fingerprint!==profile.legacyFingerprint)) deny();
      await participants(binding.workspaceId,actorId,binding.agentIdentityId,binding.conversationId);
      if(designated.get(key(binding.workspaceId,binding.workspaceAgentConfigId))!==profile)deny();
    }),
    catalog:(workspaceId:string,actorId:string):Promise<WorkspaceAgentAvailability[]>=>safe(async()=>{
      await publicAdmission(workspaceId,actorId);
      const snapshot=profiles;
      const result=await Promise.all(snapshot.filter(profile=>profile.workspace.workspaceId===workspaceId).map(async profile=>{
        const record=await override(workspaceId,profile.agent.id);let available=true;
        try{await current(workspaceId,profile.agent.id);await publicAdmission(workspaceId,actorId,profile.agent.agentIdentityId);}catch{available=false;}
        const isEnabled=record?.state!=="revoked";
        return {configId:profile.agent.id,workspaceId,label:profile.label,adapter:profile.agent.runtimeAdapter!,revision:record?.revision??0,
          enabled:isEnabled,available,state:!isEnabled?"disabled":available?"enabled":"unavailable"} satisfies WorkspaceAgentAvailability;
      }));
      await publicAdmission(workspaceId,actorId);if(snapshot!==profiles)deny();return result;
    }),
    changeAvailability:(input:{workspaceId:string;configId:string;actorIdentityId:string;expectedRevision:number;enabled:boolean},admit?:(context:SharedExecutionGrantContext)=>Promise<void>)=>safe(async()=>{
      const profile=designated.get(key(input.workspaceId,input.configId));
      if (!profile || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision<0 || typeof input.enabled!=="boolean") deny();
      if(input.enabled)await current(input.workspaceId,input.configId);
      await publicAdmission(input.workspaceId,input.actorIdentityId,undefined,undefined,true);
      if(designated.get(key(input.workspaceId,input.configId))!==profile)deny();
      if (!await store.putGrant({workspaceId:input.workspaceId,configId:input.configId,fingerprint:profile.assignmentFingerprint,revision:input.expectedRevision+1,
        state:input.enabled?"approved":"revoked",actorIdentityId:input.actorIdentityId,nativeAccess:"full-os-user",updatedAt:new Date().toISOString()},input.expectedRevision,admit?async context=>{
          if(input.enabled)await current(input.workspaceId,input.configId,context.profiles);
          await publicAdmission(input.workspaceId,input.actorIdentityId,undefined,undefined,true);await admit(context);
          if(designated.get(key(input.workspaceId,input.configId))!==profile)deny();
        }:undefined))deny();
    }),
  };
  authorities.set(policy,Object.freeze({resources,store}));return policy;
}
