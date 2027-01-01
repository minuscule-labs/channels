import type { HostDelivery } from "./host-delivery.ts";
import { resolveMessageTargets, type CreateMessageInput, type ConversationMessage, type ConversationService } from "@minu/channels-core";
import { agentActionInput, LocalAgentActions } from "./agent-actions.ts";
import { LocalConfigurationRequestError } from "./configuration.ts";
import { LocalAgentHost } from "./agent-host.ts";
import { HostedSharedExecution } from "./hosted-shared-execution.ts";
import { TeamAccessError, type TeamAuth } from "./team-auth.ts";
import type { HostedRequestAuthorization } from "./hosted-authorization.ts";
import {LocalControlService} from "./server.ts";
import {LOCAL_CONTROL_PROTOCOL_VERSION} from "./contracts.ts";
import type { LocalAgentActionReceipt } from "./contracts.ts";

/** Process-local, actor-owned receipts. Missing after restart means unknown, never safe replay. */
export class HostedAgentActions {
  private readonly actions=new LocalAgentActions();
  readonly auth:TeamAuth;
  private readonly status:LocalControlService;
  constructor(readonly service:ConversationService,private readonly sharing:HostedSharedExecution,private readonly host:LocalAgentHost,private readonly delivery?:HostDelivery){
    this.status=new LocalControlService({conversations:sharing.policy.client,bindings:sharing.policy.bindingStore,executionHost:host.executionHost,lifecycle:host});
    this.auth=sharing.auth;this.assertComposition(this.auth,service);Object.freeze(this);
  }
  assertComposition(auth:TeamAuth,service:ConversationService):void {
    if(auth!==this.auth || service!==this.service)throw new Error("Hosted action composition mismatch");
    if (this.delivery && (this.delivery.enrollment.auth !== auth || this.delivery.service !== service)) throw new Error("Hosted device composition mismatch");
    this.sharing.assertComposition(auth,service.storage);this.host.assertExecutionComposition(this.sharing.policy);
  }
  async validateDeviceMessage(conversationId: string, input: CreateMessageInput) {
    if (!this.delivery || (!input.attachmentIds?.length && typeof input.body === "string" && Buffer.byteLength(input.body) <= 64 * 1024)) return;
    const conversation = await this.service.getConversationMetadata(conversationId);
    const targets = resolveMessageTargets(conversation, { ...input, body: typeof input.body === "string" ? input.body : "" });
    const configs = await this.sharing.policy.bindingStore.listWorkspaceAgentConfigs(conversation.workspaceId);
    if (configs.some(config => targets.includes(config.agentIdentityId) && this.delivery!.connectedOnly(config.id))) {
      throw new TeamAccessError("invalid-input", 400, "Connected agents accept text up to 64 KB without attachments.");
    }
  }
  messageSaved(message: ConversationMessage): Promise<void> {
    return this.host.observeSavedMessage(message);
  }
  private view(receipt:LocalAgentActionReceipt):LocalAgentActionReceipt {
    return {...receipt,...(receipt.error?{error:receipt.state==="unconfirmed"?"Participant action outcome is unconfirmed":"Participant action was not completed"}:{})};
  }
  async workspaceActivity(scope:HostedRequestAuthorization,workspaceId:string){
    const workspace=await scope.workspace(workspaceId,"read");
    const result=await this.status.workspaceActivity(workspaceId,scope.principal.identityId),guards=[];
    for(const id of result.workingConversationIds){const guard=await scope.conversation(id,"read");if(guard.workspaceId!==workspaceId)throw new TeamAccessError("forbidden",403,"Workspace activity unavailable.");guards.push(guard);}
    await Promise.all(guards.map(guard=>guard.check()));await workspace.check();return result;
  }
  async agents(scope:HostedRequestAuthorization,conversationId:string){
    const guard=await scope.conversation(conversationId,"read"),actor=scope.principal.identityId;
    const [snapshot,catalog,conversation]=await Promise.all([this.status.listConversationAgents(conversationId),this.sharing.policy.catalog(guard.workspaceId,actor),this.service.getConversationMetadata(conversationId)]);
    const participant=conversation.participants.some(item=>item.id===actor && item.type==="human" && item.status!=="disabled");
    const configs=await this.sharing.policy.bindingStore.listWorkspaceAgentConfigs(guard.workspaceId);
    const agents=await Promise.all(snapshot.agents.map(async item=>{
      const config=configs.find(config=>config.agentIdentityId===item.identityId),entry=catalog.find(entry=>entry.configId===config?.id);
      if (config && this.delivery?.connectedOnly(config.id)) {
        const remote = await this.delivery.status(guard.workspaceId, config.id, conversationId);
        return { workspaceId: guard.workspaceId, conversationId, identityId: item.identityId,
          state: remote.state, waitingAfterSequence: remote.waitingAfterSequence,
          device: { cursor: remote.cursor, turnSequence: remote.turnSequence },
          capabilities: { start: participant && !!entry?.available && entry.enabled && !!remote.assignmentId,
            stop: false, replace: false, reconnect: false, steer: false, interrupt: false } };
      }
      // A message can be sealed before Runtime admission. Use the same progress
      // boundary as recovery, without reading transcripts on each status poll.
      const waitingAfterSequence = item.state === "offline" && item.wakePolicy !== "muted"
        && entry?.enabled && entry.available && !this.host.isAttached(conversationId, item.identityId)
        ? Math.max(...await Promise.all([
            this.sharing.policy.bindingStore.getCursor(conversationId, item.identityId),
            this.service.storage.getCursor(conversationId, item.identityId),
          ])) : undefined;
      return {workspaceId:guard.workspaceId,conversationId,identityId:item.identityId,state:item.state,
        ...(waitingAfterSequence !== undefined ? {waitingAfterSequence} : {}),
        ...(item.activity?{activity:item.activity}:{}),...(item.lastVerifiedAt?{lastVerifiedAt:item.lastVerifiedAt}:{}),
        capabilities:{start:participant && Boolean(entry?.enabled && entry.available) && item.capabilities.start,
          stop:participant && Boolean(entry) && item.capabilities.stop,replace:false,reconnect:false,steer:false,interrupt:false}};
    }));
    await guard.check();return {protocolVersion:LOCAL_CONTROL_PROTOCOL_VERSION,conversationId,agents};
  }
  async submit(scope:HostedRequestAuthorization,conversationId:string,value:unknown,admit:()=>void){
    let input;try{input=Object.freeze(agentActionInput(value));}catch{throw new TeamAccessError("invalid-input",400,"Invalid configured agent action.");}
    if(input.action!=="start" && input.action!=="stop")throw new TeamAccessError("invalid-input",400,"Only configured agent start and stop are available.");
    const guard=await scope.conversation(conversationId,"participate"),actor=scope.principal.identityId;
    const conversation=await this.service.storage.getConversationMetadata(conversationId);
    if(!conversation || conversation.workspaceId!==guard.workspaceId || !conversation.participants.some(item=>item.id===input.identityId && item.type!=="human" && item.status!=="disabled"))throw new TeamAccessError("forbidden",403,"Configured agent participant required.");
    if(this.actions.readOwned(conversationId,actor,input.requestId)){
      await guard.check();
      try{this.actions.start(conversationId,actor,input,async()=>undefined);}catch{throw new TeamAccessError("conflict",409,"Participant action ID already used with a different intent.");}
      return this.view(this.actions.readOwned(conversationId,actor,input.requestId)!);
    }
    const config=await this.sharing.policy.bindingStore.getWorkspaceAgentConfig(guard.workspaceId,input.identityId!);
    const entry=(await this.sharing.policy.catalog(guard.workspaceId,actor)).find(item=>item.configId===config?.id);
    if(!entry || (input.action==="start" && (!entry.enabled || !entry.available)))throw new TeamAccessError("forbidden",403,"Workspace agent is unavailable.");
    const remote = config && this.delivery?.connectedOnly(config.id) ? this.delivery : undefined;
    const target = remote && config ? await remote.status(guard.workspaceId, config.id, conversationId) : undefined;
    if (remote && (input.action !== "start" || !target?.assignmentId)) {
      throw new TeamAccessError("conflict", 409, "An approved, unstarted connected assignment is required.");
    }
    // Seal one fixed intent while its real account/session is still current. The
    // accepted operation thereafter uses the actor's current Host membership checks,
    // not a cookie retained on background bindings or wake operations.
    await guard.check();admit();
    try { this.actions.start(conversationId,actor,input,async()=>{
      if (remote) await remote.start(guard.workspaceId, config!.id, conversationId, actor, target!.assignmentId!);
      else if(input.action==="start")await this.host.startConversationAgent(conversationId,input.identityId!,actor);
      else await this.host.stopConversationAgent(conversationId,input.identityId!,actor);
      return undefined;
    }); } catch(error){if(error instanceof LocalConfigurationRequestError)throw new TeamAccessError("conflict",409,"Participant action conflicts with current acceptance. Refresh its receipt.");throw error;}
    return this.view(this.actions.readOwned(conversationId,actor,input.requestId)!);
  }
  async read(scope:HostedRequestAuthorization,conversationId:string,requestId:string){
    const guard=await scope.conversation(conversationId,"participate");
    const receipt=this.actions.readOwned(conversationId,scope.principal.identityId,requestId);
    if(!receipt)throw new TeamAccessError("not-found",404,"Action outcome is unknown. Refresh current agent state before deciding on another action.");
    await guard.check();return this.view(receipt);
  }
  async pending(scope:HostedRequestAuthorization,conversationId:string){
    const guard=await scope.conversation(conversationId,"participate"),receipts=this.actions.pendingOwned(conversationId,scope.principal.identityId);
    await guard.check();return receipts.map(receipt=>this.view(receipt));
  }
}
