import { AccountAccessError } from "../src/account-principal.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { ConversationClient, ConversationService, InMemoryConversationStorage, createConversationHttpServer } from "@minu/channels-core";
import { cookie, requestHeaders, teamFixture } from "./team-access-fixture.ts";
import { createSharedExecutionPolicy } from "../src/shared-execution.ts";
import { HostedSharedExecution } from "../src/hosted-shared-execution.ts";
import { createHostedServer } from "../src/hosted-server.ts";
import { LocalAgentHost, type LocalManagedRuntimePort } from "../src/agent-host.ts";
import type { WorkspaceAgentCatalog } from "../src/shared-execution-contracts.ts";
import { deferred } from "./hosted-http-fixture.ts";

async function until(check:()=>Promise<boolean>|boolean) { const deadline=Date.now()+5000; while(!await check()) {assert.ok(Date.now()<deadline,"condition timed out");await new Promise(resolve=>setTimeout(resolve,10));} }
async function fixture(t:TestContext) {
  const portServer=createServer();await new Promise<void>(resolve=>portServer.listen(0,"127.0.0.1",resolve));
  const port=(portServer.address() as AddressInfo).port;await new Promise<void>(resolve=>portServer.close(()=>resolve()));
  const origin=`http://127.0.0.1:${port}`, f=await teamFixture(t,origin), owner=await f.bootstrap();
  const ownerHeaders=requestHeaders(owner.value.session,cookie(owner),origin), workspaceId=owner.value.workspace.id;
  const invite=await f.membership.create(new Headers(ownerHeaders),workspaceId,{requestId:randomUUID(),role:"member"});
  const token=new URLSearchParams(new URL(invite.invitationUrl).hash.slice(1)).get("invite")!;
  const member=await f.auth.register({token,accountName:"member",password:"member secure password 123",displayName:"Member"});
  const memberHeaders=requestHeaders(member.value.session,cookie(member),origin);await f.membership.accept(new Headers(memberHeaders),token);
  const service=new ConversationService(f.publicStore), internal=await createConversationHttpServer({service,port:0});t.after(()=>internal.close());
  const client=new ConversationClient(internal.endpoint,{serviceToken:internal.serviceToken}), agent=await client.createIdentity({type:"agent"});
  await client.addWorkspaceMember(workspaceId,{identityId:agent.id,mentionHandle:"builder"});
  const conversation=await client.createConversation({workspaceId,participantIds:[owner.value.session.principal.identityId,member.value.session.principal.identityId,agent.id]});
  const now=new Date().toISOString(),cwd=await realpath(f.directory);
  await f.privateStore.putWorkspaceConfig({workspaceId,rootUri:cwd,createdAt:now,updatedAt:now});
  await f.privateStore.putAgentConfig({id:"configured-builder",workspaceId,agentIdentityId:agent.id,runtimeAdapter:"fake",status:"active",createdAt:now,updatedAt:now});
  const policyOptions={client,bindingStore:f.privateStore,store:f.privateStore.sharedExecution,resources:f.publicStore,
    profiles:[{workspace:(await f.privateStore.getWorkspaceConfig(workspaceId))!,agent:(await f.privateStore.getAgentConfig("configured-builder"))!,cwd,label:"Team builder"}]};
  const policy=await createSharedExecutionPolicy(policyOptions),sharing=new HostedSharedExecution(f.auth,policy);
  const server=await createHostedServer({...f,service,sharedExecution:sharing,origin,port,webDirectory:f.webDirectory});t.after(()=>server.close());
  let dispatches=0;const sessions=new Map<string,string>();
  const runtime:LocalManagedRuntimePort={async start(config){return this.startManaged!(config,"legacy");},async startManaged(_config,ownerId){const id=randomUUID();sessions.set(id,ownerId);return{id,ownerId};},
    async status(){return"idle";},async messages(){return[];},async send(){throw new Error("No legacy send");},async forceStopManaged(){},
    async getManagedSession(id,ownerId){return sessions.get(id)===ownerId?{id,ownerId,state:"active"}:undefined;},async connectManaged(id,ownerId){return{id,ownerId};},
    async turn(){return undefined;},async startTurn(_session,id,input){dispatches++;return{id,input,status:"completed",response:{role:"assistant",content:"Shared execution result"},createdAt:now,updatedAt:now};}};
  const host=new LocalAgentHost({client,store:f.privateStore,runtimes:{fake:runtime},executionPolicy:policy});t.after(()=>host.close());
  const path=`/api/crew/workspaces/${workspaceId}/workspace-agents`;
  const call=(url=path,body?:unknown,headers:Record<string,string>=ownerHeaders)=>fetch(origin+url,{method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body)});
  const catalog=async(headers=ownerHeaders)=>(await(await call(path,undefined,headers)).json()) as WorkspaceAgentCatalog;
  return{...f,origin,service,client,agent,owner,member,workspaceId,ownerHeaders,memberHeaders,conversation,policyOptions,policy,sharing,host,path,call,catalog,dispatches:()=>dispatches};
}

test("actual hosted sessions use configured agents by default and admins disable or enable future dispatch",async t=>{
  const f=await fixture(t),entry=(await f.catalog()).agents[0]!,route=`${f.path}/${entry.configId}/availability`;
  assert.equal(entry.state,"enabled");assert.equal((await f.catalog(f.memberHeaders)).agents.length,1);
  const disable={expectedRevision:0,enabled:false};
  assert.equal((await f.call(route,{...disable,acknowledgeNativeFullAccess:true})).status,400);
  assert.equal((await f.call(route,{...disable,cwd:"/"})).status,400);
  assert.equal((await f.call(route,disable,f.memberHeaders)).status,403);
  assert.equal((await f.call(route,disable,{...f.ownerHeaders,origin:"https://other.test"})).status,403);
  assert.equal((await f.call(f.path+"?sessionId=arbitrary")).status,400);
  assert.equal((await f.call(route,disable,{...f.ownerHeaders,"x-minu-team-account":"other"})).status,401);
  const serialized=JSON.stringify(await f.catalog());assert.ok(!serialized.includes(f.directory));assert.ok(!serialized.includes("fingerprint"));
  assert.equal((await f.call(`/api/crew/conversations/${f.conversation.id}/agents`,{})).status,404);
  await f.host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.value.session.principal.identityId);
  const send=(body:string)=>f.call(`/api/crew/conversations/${f.conversation.id}/messages`,{body,to:[f.agent.id]},{...f.memberHeaders,"idempotency-key":randomUUID()});
  assert.equal((await send("Do configured work")).status,201);await until(()=>f.dispatches()===1);
  await until(async()=> (await f.client.listMessages(f.conversation.id)).some(message=>message.body==="Shared execution result"));
  const config=(await f.privateStore.getAgentConfig(entry.configId))!;
  await f.privateStore.putAgentConfig({...config,personaPrompt:"Routine update",modelProvider:"provider",modelId:"new-model",skillIds:["updated"]});
  assert.equal((await f.catalog()).agents[0]?.state,"enabled");
  assert.equal((await send("Continue existing session after routine update")).status,201);await until(()=>f.dispatches()===2);
  assert.equal((await f.call(route,disable)).status,200);
  assert.equal((await f.call(route,{expectedRevision:0,enabled:true})).status,409);
  const response=await send("Do not run while disabled"),trigger=(await response.json()).message;
  await until(async()=> await f.privateStore.getCursor(f.conversation.id,f.agent.id)===trigger.sequence);
  assert.equal(f.dispatches(),2);assert.equal((await f.catalog(f.memberHeaders)).agents.length,0);
  assert.equal((await f.catalog()).agents[0]?.state,"disabled");
  assert.equal((await f.call(route,{expectedRevision:1,enabled:true})).status,200);
  assert.equal((await f.catalog(f.memberHeaders)).agents[0]?.state,"enabled");
  assert.equal((await send("Continue after administrator enables")).status,201);await until(()=>f.dispatches()===3);
});

test("hosted sharing requires factory-captured exact authoritative resources and private store",async t=>{
  const f=await fixture(t);
  const wrong=await createSharedExecutionPolicy({...f.policyOptions,resources:new InMemoryConversationStorage()});
  assert.throws(()=>new HostedSharedExecution(f.auth,wrong),/composition mismatch/);
  const options={...f.policyOptions,resources:f.publicStore as InMemoryConversationStorage | typeof f.publicStore},captured=await createSharedExecutionPolicy(options);
  options.resources=new InMemoryConversationStorage();
  assert.doesNotThrow(()=>new HostedSharedExecution(f.auth,captured));
  assert.equal((await captured.catalog(f.workspaceId,f.owner.value.session.principal.identityId)).length,1);
  const entry=(await f.catalog()).agents[0]!;
  await assert.rejects(f.sharing.change(new Headers(f.ownerHeaders),f.owner.value.session.principal,"substituted-session",f.workspaceId,entry.configId,
    {expectedRevision:0,enabled:false},()=>assert.fail("Session substitution cannot reach CAS")),
    (error:unknown)=>error instanceof AccountAccessError && error.code==="unauthenticated");
  assert.equal(await f.privateStore.sharedExecution.getGrant(f.workspaceId,entry.configId),undefined);
});

for(const revoke of ["session","role"] as const)test(`grant CAS rechecks pinned ${revoke} after queued admission using transaction-local authority`,async t=>{
  const f=await fixture(t),identityId=f.member.value.session.principal.identityId;
  await f.service.updateWorkspaceMember(f.workspaceId,identityId,{actorIdentityId:f.owner.value.session.principal.identityId,accessRole:"admin"});
  const entered=deferred(),resume=deferred();t.after(resume.release);
  const store=f.privateStore.sharedExecution,put=store.putGrant.bind(store),library=f.auth.library.bind(f.auth);let inTransaction=false;
  t.mock.method(f.auth,"library",(...args:Parameters<typeof library>)=>{assert.equal(inTransaction,false,"Never renew BetterAuth through another database context under grant transaction");return library(...args);});
  t.mock.method(store,"putGrant",async(...args:Parameters<typeof put>)=>{
    if(args[2]){entered.release();await resume.promise;const admit=args[2];return put(args[0],args[1],async context=>{inTransaction=true;try{await admit(context);}finally{inTransaction=false;}});}
    return put(...args);
  });
  const entry=(await f.catalog(f.memberHeaders)).agents[0]!;
  const pending=f.call(`${f.path}/${entry.configId}/availability`,{expectedRevision:0,enabled:false},f.memberHeaders);
  await entered.promise;
  if(revoke==="session")await f.auth.signOut(f.auth.headers(cookie(f.member)));
  else await f.service.updateWorkspaceMember(f.workspaceId,identityId,{actorIdentityId:f.owner.value.session.principal.identityId,accessRole:"member"});
  resume.release();const result=await pending;
  assert.equal(result.status,revoke==="session"?401:409);
  assert.equal(await store.getGrant(f.workspaceId,entry.configId),undefined);
});

test("hosted grant route rejects same-account session substitution after its initial request pin without committing",async t=>{
  const f=await fixture(t),entry=(await f.catalog()).agents[0]!;
  const requireAccess=f.auth.resolver.requireWorkspaceAccess.bind(f.auth.resolver);
  let substituted=false;
  t.mock.method(f.auth.resolver,"requireWorkspaceAccess",async(...args:Parameters<typeof requireAccess>)=>{
    const verified=await requireAccess(...args);
    // Keep real cookie/account/service/role validation. Substitute only the session
    // returned at the wrapper's manage-members step, after the route's read pin.
    if(args[0].action==="manage-members"){
      substituted=true;
      return {...verified,sessionId:"same-account-substituted-session"};
    }
    return verified;
  });
  const response=await f.call(`${f.path}/${entry.configId}/availability`,{expectedRevision:0,enabled:false});
  assert.equal(substituted,true);
  assert.equal(response.status,401);
  assert.equal(await f.privateStore.sharedExecution.getGrant(f.workspaceId,entry.configId),undefined,"the route must deny before grant CAS, not commit and only reject the response");
});

test("legacy disabled availability persists through routine configuration and exact configuration restoration",async t=>{
  const f=await fixture(t),entry=(await f.catalog()).agents[0]!,route=`${f.path}/${entry.configId}/availability`,original=(await f.privateStore.getAgentConfig(entry.configId))!;
  await f.privateStore.sharedExecution.putGrant({workspaceId:f.workspaceId,configId:entry.configId,fingerprint:"a".repeat(64),revision:1,state:"revoked",actorIdentityId:f.owner.value.session.principal.identityId,nativeAccess:"full-os-user",updatedAt:new Date().toISOString()},0);
  await f.privateStore.putAgentConfig({...original,personaPrompt:"Routine updated instructions"});
  assert.equal((await f.catalog()).agents[0]?.state,"disabled");
  await f.privateStore.putAgentConfig(original);
  assert.equal((await f.catalog()).agents[0]?.state,"disabled");
  await assert.rejects(f.host.startConversationAgent(f.conversation.id,f.agent.id,f.owner.value.session.principal.identityId));
  assert.equal((await f.call(route,{expectedRevision:0,enabled:true})).status,409);
  assert.equal((await f.call(route,{expectedRevision:1,enabled:true})).status,200);
  assert.equal((await f.catalog()).agents[0]?.state,"enabled");
});
