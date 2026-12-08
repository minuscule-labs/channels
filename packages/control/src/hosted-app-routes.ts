import type {IncomingMessage,ServerResponse} from "node:http";
import {AccountAccessError} from "./account-principal.ts";
import {LOCAL_CONTROL_PROTOCOL_VERSION,type LocalControlCapabilities} from "./contracts.ts";
import type {HostedRequestAuthorization,HostedWorkspaceGuard} from "./hosted-authorization.ts";
import {onlyFields,queryFields,readObject,sendJson} from "./hosted-http.ts";
import type {HostedServerOptions} from "./hosted-server.ts";
import {TeamAccessError} from "./team-auth.ts";

export const hostedCapabilities:LocalControlCapabilities={protocolVersion:LOCAL_CONTROL_PROTOCOL_VERSION,features:{
  currentSession:true,conversationAgentStatus:true,workspaceConfigRead:false,workspaceConfigWrite:false,conversationWorkingFolders:false,
  agentCreate:false,agentRuntimeOptions:false,agentSkills:false,authoredContent:false,authoredSkillPublication:false,
  agentStart:true,agentStop:true,agentReplace:false,agentBulkStart:false,agentBulkStop:false,steer:false,interrupt:false,reconnect:false,
}};
/** Explicit existing-app facade. No forwarding to internal, native or local admin routes. */
export async function hostedAppRoute(options:HostedServerOptions,scope:HostedRequestAuthorization,request:IncomingMessage,response:ServerResponse,url:URL,admitted:()=>void):Promise<boolean>{
  const path=url.pathname.slice("/api/crew".length),service=options.service,actor=scope.principal.identityId,get=request.method==="GET";
  const reply=async(value:unknown,guard?:HostedWorkspaceGuard)=>{if(guard)await guard.check();else await scope.check();sendJson(response,value);};
  const administrator=async(guard:HostedWorkspaceGuard)=>{const access=await guard.check();if(access.role!=="owner"&&access.role!=="admin")throw new AccountAccessError("forbidden");};
  const admission=(guard:HostedWorkspaceGuard)=>async()=>{
    const access=await guard.check();if(access.role!=="owner"&&access.role!=="admin")throw new AccountAccessError("forbidden");
    if(request.aborted||response.destroyed)throw new TeamAccessError("unavailable",503,"Request closed.");admitted();
  };
  if(get && path==="/session"){queryFields(url,[]);await reply({protocolVersion:LOCAL_CONTROL_PROTOCOL_VERSION,identityId:actor,principal:scope.principal});return true;}
  if(get && path==="/capabilities"){queryFields(url,[]);await reply(hostedCapabilities);return true;}
  if(get && path==="/identities"){
    queryFields(url,[]);const workspaces=await options.membership.workspaces(options.auth.headers(request.headers.cookie)),identities=new Map(),guards:HostedWorkspaceGuard[]=[];
    for(const workspace of workspaces.workspaces){
      const guard=await scope.workspace(workspace.id,"read"),members=await service.listWorkspaceMembers(workspace.id);
      for(const member of members){const identity=await service.storage.getIdentity(member.identityId);if(identity)identities.set(identity.id,{id:identity.id,type:identity.type,displayName:identity.displayName,status:identity.status,createdAt:identity.createdAt,updatedAt:identity.updatedAt});}
      guards.push(guard);
    }
    await Promise.all(guards.map(guard=>guard.check()));
    await reply({identities:[...identities.values()]});return true;
  }
  if(get && (path==="/inbox"||path==="/activity")){
    queryFields(url,path==="/inbox"?[]:["before","workspaceId","view"]);
    const workspaceId=url.searchParams.get("workspaceId")??undefined;
    const workspaceGuard=workspaceId?await scope.workspace(workspaceId,"read"):undefined;
    const result=path==="/inbox"?{summaries:await service.listInbox(actor)}:await service.listActivity(actor,url.searchParams.get("before")??undefined,workspaceId,url.searchParams.get("view")??undefined);
    const items="summaries"in result?result.summaries:result.items,visible=[],guards=new Map<string,HostedWorkspaceGuard>();
    for(const item of items){try{const guard=await scope.conversation(item.conversationId,"read");if(guard.workspaceId!==item.workspaceId)throw new AccountAccessError("forbidden");guards.set(item.conversationId,guard);visible.push(item);}catch(error){if(!(error instanceof AccountAccessError)||error.code!=="forbidden")throw error;}}
    await Promise.all([...guards.values()].map(guard=>guard.check()));
    await reply("summaries"in result?{summaries:visible}:{...result,items:visible},workspaceGuard);return true;
  }
  const activity=/^\/workspaces\/([^/]+)\/agent-activity$/.exec(path);
  if(get&&activity){queryFields(url,[]);if(!options.agentActions)throw new TeamAccessError("not-found",404,"Workspace activity unavailable.");
    const id=decodeURIComponent(activity[1]!),guard=await scope.workspace(id,"read");await reply(await options.agentActions.workspaceActivity(scope,id),guard);return true;
  }
  const workspace=/^\/workspaces\/([^/]+)(?:\/(members|folders)(?:\/([^/]+))?)?$/.exec(path);
  if(workspace){
    const id=decodeURIComponent(workspace[1]!),route=workspace[2],folderId=workspace[3]?decodeURIComponent(workspace[3]):undefined,guard=await scope.workspace(id,get?"read":"participate");queryFields(url,[]);
    if(get && !route){await reply({workspace:await service.getWorkspace(id)},guard);return true;}
    if(get && route==="members"&&!folderId){await reply({members:await service.listWorkspaceMembers(id)},guard);return true;}
    if(route==="folders"){
      if(get&&!folderId){await reply({folders:await service.listWorkspaceFolders(id)},guard);return true;}
      if(request.method==="POST"){
        await administrator(guard);
        const body=await readObject(request);onlyFields(body,["name"]);
        const input={name:body.name as string,actorIdentityId:actor};
        const folder=folderId?await service.updateWorkspaceFolder(id,folderId,input,admission(guard)):await service.createWorkspaceFolder(id,input,admission(guard));await reply({folder},guard);return true;
      }
    }
  }
  const conversation=/^\/conversations\/([^/]+)\/(lifecycle|cursor|agents|name|participants|folder)(?:\/([^/]+))?$/.exec(path);
  if(conversation){
    const id=decodeURIComponent(conversation[1]!),route=conversation[2],identityId=conversation[3]?decodeURIComponent(conversation[3]):undefined,guard=await scope.conversation(id,get?"read":"participate");queryFields(url,[]);
    if(get&&route==="lifecycle"){await reply({lifecycle:await service.getConversationLifecycle(id)},guard);return true;}
    if(get&&route==="cursor"){await reply({sequence:await service.getCursor(id,actor)},guard);return true;}
    if(get&&route==="agents"&&options.agentActions){const result=await options.agentActions.agents(scope,id);const agent=identityId?result.agents.find(item=>item.identityId===identityId):undefined;if(identityId&&!agent)throw new TeamAccessError("not-found",404,"Agent unavailable.");await reply(identityId?{agent}:result,guard);return true;}
    if(request.method==="POST"&&!identityId){
      await administrator(guard);
      const body=await readObject(request);
      if(route==="lifecycle"){onlyFields(body,["state","snoozedUntil"]);const lifecycle=await service.updateConversationLifecycle(id,{state:body.state as "active",...(body.snoozedUntil===undefined?{}:{snoozedUntil:body.snoozedUntil as string}),actorIdentityId:actor},admission(guard));await reply({lifecycle},guard);return true;}
      if(route==="name"){onlyFields(body,["name"]);await reply({conversation:await service.updateConversation(id,{name:body.name as string,actorIdentityId:actor},admission(guard))},guard);return true;}
      if(route==="participants"){onlyFields(body,["participantIds","expectedRosterRevision"]);await reply({conversation:await service.updateConversationParticipants(id,{participantIds:body.participantIds as string[],expectedRosterRevision:body.expectedRosterRevision as number,actorIdentityId:actor},admission(guard))},guard);return true;}
      if(route==="folder"){onlyFields(body,["folderId"]);await reply({conversation:await service.assignConversationFolder(id,{folderId:body.folderId as string|null,actorIdentityId:actor},admission(guard))},guard);return true;}
    }
  }
  return false;
}
