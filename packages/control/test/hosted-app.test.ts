import { initDevice, openDevice } from "../src/host-device.ts";
import { runHostConnector } from "../src/host-connector.ts";
import { fileURLToPath, pathToFileURL } from "node:url";
import { reviewedRuntimeRoot } from "./runtime-prerequisites.ts";
import { promisify } from "node:util";
import {HostedAgentActions} from "../src/hosted-agent-actions.ts";
import assert from "node:assert/strict";
import test,{type TestContext} from "node:test";
import {createServer} from "node:net";
import {execFile,execFileSync} from "node:child_process";
import {request as httpsRequest} from "node:https";
import type {AddressInfo} from "node:net";
import {mkdir,mkdtemp,readFile,realpath,rm,stat,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {generateKeyPairSync,randomUUID} from "node:crypto";
import {createRequire,syncBuiltinESMExports} from "node:module";
import {createResourceId,ConversationService} from "@minu/channels-core";
import {DrizzleLibSqlRelayStorage,localRelayLibSqlUrl} from "@minu/channels-relay-storage-drizzle";
import {DrizzleLibSqlConversationStorage,localLibSqlUrl} from "@minu/channels-storage-drizzle";
import {createHostedProductApp,hostedStartupFailure,type HostedProductOptions} from "../src/hosted.ts";
import type {LocalManagedRuntimePort} from "../src/agent-host.ts";
import type {TeamSession} from "../src/team-access-contracts.ts";
import type {LocalAgentActionReceipt} from "../src/contracts.ts";

async function until(check:()=>boolean|Promise<boolean>){const deadline=Date.now()+6000;while(!await check()){assert.ok(Date.now()<deadline,"hosted condition timed out");await new Promise(resolve=>setTimeout(resolve,10));}}
async function fixture(t:TestContext){
  const directory=await mkdtemp(join(tmpdir(),"crew-hosted-app-")),data=join(directory,"state"),root=join(directory,"source"),web=join(directory,"web");
  await mkdir(root);await mkdir(web);await writeFile(join(web,"team.html"),"<!doctype html><title>Team fixture</title>");await writeFile(join(web,"hosted.html"),'<!doctype html><meta name="minu-crew-mode" content="hosted"><title>MinuCrew</title>');
  const listener=createServer();await new Promise<void>(resolve=>listener.listen(0,"127.0.0.1",resolve));const port=(listener.address()as AddressInfo).port;await new Promise<void>(resolve=>listener.close(()=>resolve()));
  const origin=`http://127.0.0.1:${port}`,sessions=new Map<string,{ownerId:string;state:"active"|"suspended"}>();
  let starts=0,dispatches=0;const events:unknown[]=[];
  const runtime:LocalManagedRuntimePort={async start(config){return this.startManaged!(config,"legacy");},async startManaged(_config,ownerId){const id=`native-${++starts}`;sessions.set(id,{ownerId,state:"active"});return{id,ownerId};},
    async status(id){return sessions.get(id)?.state==="active"?"idle":"offline";},async messages(){return[];},async send(){throw new Error("No legacy send expected");},
    async getManagedSession(id,ownerId){const value=sessions.get(id);return value?.ownerId===ownerId?{id,ownerId,state:value.state}:undefined;},
    async connectManaged(id,ownerId){assert.equal(sessions.get(id)?.ownerId,ownerId);return{id,ownerId};},async resume(id,ownerId){sessions.get(id)!.state="active";return{id,ownerId};},
    async suspend(id){sessions.get(id)!.state="suspended";},async forceStopManaged(id){sessions.get(id)!.state="suspended";},async interrupt(){},
    async turn(){return undefined;},async startTurn(_session,id,input){dispatches++;const now=new Date().toISOString();return{id,input,status:"completed",response:{role:"assistant",content:"Hosted configured result"},createdAt:now,updatedAt:now};}};
  const options:HostedProductOptions={dataDirectory:data,origin,workspaceRoot:root,webDirectory:web,port,agents:[{key:"builder",label:"Builder",adapter:"fake"}],runtimes:{fake:runtime},onDiagnostic:event=>events.push(event)};
  const apps=new Set<Awaited<ReturnType<typeof createHostedProductApp>>>();
  const open=async(overrides:Partial<HostedProductOptions>={})=>{const app=await createHostedProductApp({...options,...overrides});apps.add(app);return app;};
  t.after(async()=>{for(const app of apps)await app.close();await rm(directory,{recursive:true,force:true});});
  const call=(path:string,body?:unknown,headers:Record<string,string>={})=>fetch(origin+path,{method:body===undefined?"GET":"POST",headers:{origin,"content-type":"application/json",...headers},body:body===undefined?undefined:JSON.stringify(body)});
  const cookie=(response:Response)=>response.headers.getSetCookie().map(value=>value.split(";",1)[0]).join("; ");
  const scope=(session:TeamSession,cookieValue:string)=>({cookie:cookieValue,"x-minu-team-account":session.principal.accountId,"x-minu-team-service":session.principal.serviceId});
  const bootstrap=async(app:Awaited<ReturnType<typeof open>>)=>{assert.ok(app.setupUrl);const proof=new URLSearchParams(new URL(app.setupUrl).hash.slice(1)).get("setup");
    const response=await call("/team/api/setup",{proof,accountName:"owner",password:"hosted owner password 123",displayName:"Owner",workspaceName:"Hosted team"});assert.equal(response.status,200);
    const value=await response.json()as{session:TeamSession;workspace:{id:string}};return{...value,headers:scope(value.session,cookie(response))};};
  const action=async(conversationId:string,identityId:string,actor:Record<string,string>,kind:"start"|"stop",requestId=randomUUID())=>{
    const accepted=await call(`/api/crew/conversations/${conversationId}/agent-actions`,{requestId,identityId,action:kind},actor);assert.equal(accepted.status,202);
    let receipt:LocalAgentActionReceipt;await until(async()=>{const response=await call(`/api/crew/conversations/${conversationId}/agent-actions/${requestId}`,undefined,actor);assert.equal(response.status,200);receipt=(await response.json()).receipt;return receipt.state!=="pending";});return receipt!;
  };
  return{directory,data,root,web,origin,options,open,call,bootstrap,cookie,scope,action,sessions,events,counts:()=>({starts,dispatches})};
}

test("native HTTPS validates its identity before opening state, serves Team and keeps the approved Host and Origin checks", async t => {
  const f = await fixture(t);
  const cert = join(f.directory, "chain.pem"), key = join(f.directory, "key.pem");
  const config = join(f.directory, "cert.cnf");
  await writeFile(config, "[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN=crew.test\n[ext]\nsubjectAltName=DNS:crew.test\n");
  execFileSync("openssl", ["req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-config", config,
    "-keyout", key, "-out", cert], {stdio:"pipe"});
  const origin = `https://crew.test:${f.options.port}`;
  const otherKey = join(f.directory, "other.pem");
  await writeFile(otherKey, generateKeyPairSync("ec", {namedCurve:"prime256v1"}).privateKey.export({type:"pkcs8",format:"pem"}));
  Object.assign(f.options, { origin, tlsCert: cert, tlsKey: key });
  for (const invalid of [{tlsKey:undefined}, {tlsCert:undefined}, {tlsKey:cert}, {tlsKey:otherKey}, {origin:f.origin}, {origin:"https://other.test"}]) {
    await assert.rejects(f.open(invalid), error => {
      const failure = hostedStartupFailure(error);
      assert.equal(failure.code, "invalid-tls");
      assert.ok(!failure.message.includes(f.directory));
      return true;
    });
  }
  await assert.rejects(stat(f.data), {code:"ENOENT"});
  const app = await f.open(), ca = await readFile(cert);
  assert.equal(app.endpoint, f.origin.replace("http:", "https:"));
  assert.equal(new URL(app.setupUrl!).origin, origin);
  const proof = new URLSearchParams(new URL(app.setupUrl!).hash.slice(1)).get("setup");
  const send = (host: string, postOrigin?:string) => new Promise<{status?:number;cookies:string[]}>((resolve,reject) => {
    const req = httpsRequest({hostname:"127.0.0.1", port:f.options.port, servername:"crew.test", ca, agent:false,
      path:postOrigin ? "/team/api/setup" : "/team/api/status", method:postOrigin ? "POST" : "GET",
      headers:postOrigin ? {host,origin:postOrigin,"content-type":"application/json"} : {host}},
      response => {response.resume();resolve({status:response.statusCode,cookies:response.headers["set-cookie"] ?? []});});
    req.on("error",reject);
    req.end(postOrigin ? JSON.stringify({proof,accountName:"owner",password:"hosted owner password 123",displayName:"Owner",workspaceName:"Hosted team"}) : undefined);
  });
  const host = new URL(origin).host;
  assert.equal((await send(host)).status,200);
  assert.equal((await send("evil.test")).status,403);
  assert.equal((await send(host,"https://evil.test")).status,403);
  const setup = await send(host,origin);
  assert.equal(setup.status,200);
  assert.ok(setup.cookies.some(value => /; Secure/i.test(value) && /; HttpOnly/i.test(value)));
});

async function registerMember(f: Awaited<ReturnType<typeof fixture>>, workspaceId: string, headers: Record<string, string>, accountName = "member") {
  const invite = await f.call(`/team/api/workspaces/${workspaceId}/invitations`, {requestId: randomUUID(), role: "member"}, headers);
  assert.equal(invite.status, 200);
  const token = new URLSearchParams(new URL((await invite.json()).invitationUrl).hash.slice(1)).get("invite");
  const registration = await f.call("/team/api/register", {token, accountName, password: "hosted member password 123", displayName: "Member"});
  assert.equal(registration.status, 200);
  const member = (await registration.json()).session as TeamSession, memberHeaders = f.scope(member, f.cookie(registration));
  assert.equal((await f.call("/team/api/invitations/accept", {token}, memberHeaders)).status, 200);
  return {member, memberHeaders};
}

async function hostedQueue(t: TestContext, sender: "owner" | "member" = "owner") {
  const f = await fixture(t), app = await f.open(), owner = await f.bootstrap(app);
  const profile = JSON.parse(await readFile(join(f.data, "hosted-profile.json"), "utf8"));
  const {identityId: agent, configId} = profile.slots[0];
  const id = createResourceId("conversation"), workspace = `/api/crew/workspaces/${owner.workspace.id}`;
  const coworker = sender === "member" ? await registerMember(f, owner.workspace.id, owner.headers) : undefined;
  const participantIds = [owner.session.principal.identityId, agent];
  if (coworker) participantIds.push(coworker.member.principal.identityId);
  const removeSender = async () => {
    assert.ok(coworker);
    const path = `/team/api/workspaces/${owner.workspace.id}/members/${coworker.member.principal.identityId}/remove`;
    assert.equal((await f.call(path, {}, owner.headers)).status, 200);
  };
  assert.equal((await f.call(`${workspace}/conversations`, {
    id, name: "Queue", participantIds,
  }, owner.headers)).status, 201);
  const path = `/api/crew/conversations/${id}/messages`;
  const send = async (key = randomUUID()) => {
    const response = await f.call(path, {body: "Queued request", to: [agent]}, {...(coworker?.memberHeaders ?? owner.headers), "idempotency-key": key});
    assert.equal(response.status, 201);
    return (await response.json()).message;
  };
  const messages = async () => (await (await f.call(path, undefined, owner.headers)).json()).messages;
  const agentStatus = async () => {
    const response = await f.call(`/api/crew/conversations/${id}/agents/${agent}`, undefined, owner.headers);
    assert.equal(response.status, 200);
    return (await response.json()).agent;
  };
  const action = async (kind: "start" | "stop") => assert.equal((await f.action(id, agent, owner.headers, kind)).state, "succeeded");
  const disable = async () => assert.equal((await f.call(`${workspace}/workspace-agents/${configId}/availability`,
    {expectedRevision: 0, enabled: false}, owner.headers)).status, 200);
  const runtime = f.options.runtimes.fake!;
  const resumes: string[] = [];
  let reachable = false;
  runtime.turn = async session => {
    if (f.sessions.get(session)?.state === "suspended") throw new Error("Runtime disconnected");
    return undefined;
  };
  runtime.resume = async (session, ownerId) => {
    resumes.push(session);
    if (!reachable || ownerId !== f.sessions.get(session)?.ownerId) throw new Error("Runtime disconnected");
    f.sessions.get(session)!.state = "active";
    return {id: session, ownerId};
  };
  const expectReply = async (requestId: string) => {
    await until(async () => (await messages()).some((m: {replyTo?: string}) => m.replyTo === requestId));
    assert.deepEqual((await messages()).map((m: {body: string}) => m.body), ["Queued request", "Hosted configured result"]);
    assert.deepEqual(f.counts(), {starts: 1, dispatches: 1});
  };
  return {...f, app, action, disable, removeSender, send, messages, agentStatus, resumes, expectReply,
    disconnect() { f.sessions.get("native-1")!.state = "suspended"; },
    reconnect() { reachable = true; }};
}

for (const state of ["attached", "detached"] as const) {
  test(`hosted queue: a send while ${state} recovers the same session once`, async t => {
    const f = await hostedQueue(t);
    await f.action("start");
    if (state === "detached") await f.app.close();
    f.disconnect();
    if (state === "detached") await f.open();
    assert.deepEqual(f.resumes, [], "an idle offline worker stays asleep on startup");
    const key = randomUUID(), request = await f.send(key);
    assert.equal((await f.send(key)).id, request.id);
    await until(() => f.resumes.length > 0);
    assert.equal((await f.messages())[0].delivery.state, state === "attached" ? "sealed" : "pending");
    await until(async () => (await f.agentStatus()).waitingAfterSequence < request.sequence);
    assert.equal(f.counts().dispatches, 0);
    f.reconnect();
    await f.expectReply(request.id);
    assert.ok(f.resumes.every(session => session === "native-1"));
    await until(async () => (await f.agentStatus()).waitingAfterSequence === undefined);
  });
}

test("hosted queue: restart recovers a saved request without a second send", async t => {
  const f = await hostedQueue(t);
  await f.action("start");
  f.disconnect();
  const request = await f.send();
  await until(() => f.resumes.length > 0);
  await f.app.close();
  f.reconnect();
  await f.open();
  await f.expectReply(request.id);
});

test("hosted queue: a mention preserves explicit Start and Stop across restart", async t => {
  const f = await hostedQueue(t);
  f.reconnect();
  await f.send();
  await f.app.close();
  const app = await f.open();
  assert.deepEqual(f.counts(), {starts: 0, dispatches: 0});
  await f.action("start");
  // Explicit Start uses earlier messages as context. Only a new mention requests a turn.
  const fresh = await f.send();
  await until(async () => (await f.messages()).some((m: {replyTo?: string}) => m.replyTo === fresh.id));
  await f.action("stop");
  await f.send();
  await app.close();
  await f.open();
  assert.deepEqual(f.resumes, []);
  assert.deepEqual(f.counts(), {starts: 1, dispatches: 1});
});

test("hosted queue: removing the sender while offline prevents resume on restart", async t => {
  const f = await hostedQueue(t, "member");
  await f.action("start");
  f.disconnect();
  await f.send();
  await until(() => f.resumes.length > 0);
  await f.removeSender();
  await f.app.close();
  const attempts = f.resumes.length;
  f.reconnect();
  await f.open();
  assert.equal(f.resumes.length, attempts);
  assert.deepEqual(f.counts(), {starts: 1, dispatches: 0});
  assert.equal((await f.messages()).length, 1);
});

test("hosted queue: disabling an agent during backoff blocks recovery", async t => {
  const f = await hostedQueue(t);
  await f.action("start");
  f.disconnect();
  await f.send();
  await until(() => f.resumes.length > 0);
  await f.disable();
  const attempts = f.resumes.length;
  f.reconnect();
  await until(() => f.events.some(e => (e as {category: string}).category === "queued_message"
    && (e as {outcome: string}).outcome === "failed"));
  assert.equal(f.resumes.length, attempts);
  assert.deepEqual(f.counts(), {starts: 1, dispatches: 0});
  assert.equal((await f.agentStatus()).waitingAfterSequence, undefined);
  assert.equal((await f.messages()).length, 1);
});

test("persistent hosted app bootstraps once, gives members configured start/stop and reuses account/native ownership after restart",async t=>{
  const f=await fixture(t),app=await f.open();const owner=await f.bootstrap(app);
  assert.equal((await f.call("/team")).status,200);assert.equal((await f.call("/")).status,200);
  const profile=JSON.parse(await readFile(join(f.data,"hosted-profile.json"),"utf8")),agentId=profile.slots[0].identityId,workspaceId=owner.workspace.id;
  const {member, memberHeaders} = await registerMember(f, workspaceId, owner.headers);
  const conversationId=createResourceId("conversation");assert.equal((await f.call(`/api/crew/workspaces/${workspaceId}/conversations`,{id:conversationId,name:"Work",participantIds:[owner.session.principal.identityId,member.principal.identityId,agentId]},owner.headers)).status,201);
  const start=await f.action(conversationId,agentId,memberHeaders,"start");assert.equal(start.state,"succeeded");assert.equal(f.counts().starts,1);
  assert.equal((await f.call(`/api/crew/conversations/${conversationId}/agent-actions/${start.requestId}`,undefined,owner.headers)).status,404,"another actor cannot read the request receipt");
  assert.equal((await f.call(`/api/crew/conversations/${conversationId}/agent-actions`,{requestId:start.requestId,identityId:agentId,action:"stop"},memberHeaders)).status,409);
  assert.equal((await f.call(`/api/crew/conversations/${conversationId}/agent-actions`,{requestId:randomUUID(),identityId:agentId,action:"replace"},memberHeaders)).status,400);
  const send=async()=>f.call(`/api/crew/conversations/${conversationId}/messages`,{body:"Do configured work",to:[agentId]},{...memberHeaders,"idempotency-key":randomUUID()});
  assert.equal((await send()).status,201);await until(()=>f.counts().dispatches===1);
  await until(async()=>{const response=await f.call(`/api/crew/conversations/${conversationId}/messages`,undefined,memberHeaders);return(await response.json()).messages.some((item:{body:string})=>item.body==="Hosted configured result");});
  const catalogPath=`/api/crew/workspaces/${workspaceId}/workspace-agents`,entry=(await(await f.call(catalogPath,undefined,owner.headers)).json()).agents[0];
  assert.equal((await f.call(`${catalogPath}/${entry.configId}/availability`,{expectedRevision:0,enabled:false},owner.headers)).status,200);
  const retry=await f.call(`/api/crew/conversations/${conversationId}/agent-actions`,{requestId:start.requestId,identityId:agentId,action:"start"},memberHeaders);
  assert.equal(retry.status,202);assert.equal((await retry.json()).receipt.state,"succeeded");assert.equal(f.counts().starts,1,"retry of accepted intent does not reexecute after availability changes");
  assert.equal((await f.action(conversationId,agentId,memberHeaders,"stop")).state,"succeeded","Stop remains allowed after Disable");
  assert.equal((await f.call(`${catalogPath}/${entry.configId}/availability`,{expectedRevision:1,enabled:true},owner.headers)).status,200);
  assert.equal((await f.action(conversationId,agentId,memberHeaders,"start")).state,"succeeded");assert.equal(f.counts().starts,1,"Start resumes the owned paused worker");
  const key=await readFile(join(f.data,"hosted-auth.key"));for(const name of["hosted-auth.key","hosted-profile.json","channels.db","relay.db"])assert.equal((await stat(join(f.data,name))).mode&0o777,0o600);
  await assert.rejects(f.open(),/already using data directory/);await app.close();const reopened=await f.open();assert.equal(reopened.setupUrl,undefined);
  assert.deepEqual(await readFile(join(f.data,"hosted-auth.key")),key);
  const status=(await(await f.call("/team/api/status",undefined,memberHeaders)).json()).session;assert.deepEqual(status.principal,member.principal);
  assert.equal((await f.call(`/api/crew/conversations/${conversationId}/agent-actions/${start.requestId}`,undefined,memberHeaders)).status,404,"restart means unknown receipt, never automatic replay");
  assert.equal(f.counts().starts,1);assert.equal((await f.call(`/api/crew/conversations/${conversationId}/messages`,undefined,memberHeaders)).status,200);
  const activityPath=`/api/crew/workspaces/${workspaceId}/agent-activity`;
  assert.equal((await f.call(activityPath,undefined,memberHeaders)).status,200);
  assert.equal((await f.call(`/api/crew/workspaces/${createResourceId("workspace")}/agent-activity`,undefined,memberHeaders)).status,403);
  assert.equal((await f.call(activityPath,undefined,{...memberHeaders,"x-minu-team-account":owner.session.principal.accountId})).status,401);
  assert.equal((await f.call(`/team/api/workspaces/${workspaceId}/members/${member.principal.identityId}/remove`,{},owner.headers)).status,200);
  assert.equal((await f.call(activityPath,undefined,memberHeaders)).status,403);
  assert.ok(f.events.some(event=>(event as{outcome:string}).outcome==="ready"));assert.ok(!JSON.stringify(f.events).includes(key.toString("base64url")));
});

test("hosted provisioning preserves disabled records and registers additional trusted slots without restart",async t=>{
  const f=await fixture(t),app=await f.open(),owner=await f.bootstrap(app),workspaceId=owner.workspace.id;
  await app.registerAgent({key:"helper",label:"Helper",adapter:"fake"});
  assert.equal((await(await f.call(`/api/crew/workspaces/${workspaceId}/workspace-agents`,undefined,owner.headers)).json()).agents.length,2);
  const profile=JSON.parse(await readFile(join(f.data,"hosted-profile.json"),"utf8")),slot=profile.slots[0];await app.close();
  const privateStore=await DrizzleLibSqlRelayStorage.open({url:localRelayLibSqlUrl(join(f.data,"relay.db"))}),publicStore=await DrizzleLibSqlConversationStorage.open({url:localLibSqlUrl(join(f.data,"channels.db"))});
  try{
    const original=(await privateStore.getAgentConfig(slot.configId))!;await privateStore.putAgentConfig({...original,status:"disabled"});
    await new ConversationService(publicStore).updateWorkspaceMember(workspaceId,slot.identityId,{actorIdentityId:owner.session.principal.identityId,status:"disabled"});
    await privateStore.sharedExecution.putGrant({workspaceId,configId:slot.configId,revision:1,fingerprint:"a".repeat(64),state:"revoked",actorIdentityId:owner.session.principal.identityId,nativeAccess:"full-os-user",updatedAt:new Date().toISOString()},0);
  }finally{await privateStore.close();await publicStore.close();}
  await f.open();const catalog=(await(await f.call(`/api/crew/workspaces/${workspaceId}/workspace-agents`,undefined,owner.headers)).json()).agents;
  assert.equal(catalog.find((item:{configId:string})=>item.configId===slot.configId)?.state,"disabled");
  const checkPrivate=await DrizzleLibSqlRelayStorage.open({url:localRelayLibSqlUrl(join(f.data,"relay.db"))}),checkPublic=await DrizzleLibSqlConversationStorage.open({url:localLibSqlUrl(join(f.data,"channels.db"))});
  try{assert.equal((await checkPrivate.getAgentConfig(slot.configId))?.status,"disabled");assert.equal((await checkPublic.getWorkspaceMember(workspaceId,slot.identityId))?.status,"disabled");assert.equal((await checkPrivate.sharedExecution.getGrant(workspaceId,slot.configId))?.state,"revoked");}finally{await checkPrivate.close();await checkPublic.close();}
});

test("hosted app rejects local/unmarked state and missing stable keys without adopting or rewriting databases",async t=>{
  const f=await fixture(t);await mkdir(f.data);await writeFile(join(f.data,"local-profile.json"),'{}');await assert.rejects(f.open(),/dedicated directory/);
  await rm(join(f.data,"local-profile.json"));await writeFile(join(f.data,"channels.db"),"unmarked");await assert.rejects(f.open(),/without a hosted profile/);assert.equal(await readFile(join(f.data,"channels.db"),"utf8"),"unmarked");
  await rm(join(f.data,"channels.db"));const app=await f.open();await f.bootstrap(app);await app.close();await rm(join(f.data,"hosted-auth.key"));await assert.rejects(f.open(),/key is missing/);
  assert.equal(hostedStartupFailure(Object.assign(new Error("secret-provider-payload"),{code:"EADDRINUSE"})).code,"port-in-use");
  assert.ok(!JSON.stringify(hostedStartupFailure(new Error("secret-provider-payload"))).includes("secret-provider-payload"));
});

test("disconnect before fixed-action admission creates no receipt or native work",async t=>{
  const http=createRequire(import.meta.url)("node:http")as typeof import("node:http"),originalCreateServer=http.createServer;
  let actionPath="",closed!:()=>void;const serverClosed=new Promise<void>(resolve=>{closed=resolve;});
  t.mock.method(http,"createServer",(...args:Parameters<typeof originalCreateServer>)=>{
    const server=originalCreateServer(...args);
    server.on("request",(request,response)=>{if(request.method==="POST"&&request.url===actionPath)response.once("close",closed);});
    return server;
  });
  syncBuiltinESMExports();t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
  const f=await fixture(t),app=await f.open(),owner=await f.bootstrap(app),profile=JSON.parse(await readFile(join(f.data,"hosted-profile.json"),"utf8"));
  const agentId=profile.slots[0].identityId,conversationId=createResourceId("conversation"),requestId=randomUUID();
  actionPath=`/api/crew/conversations/${conversationId}/agent-actions`;
  assert.equal((await f.call(`/api/crew/workspaces/${owner.workspace.id}/conversations`,{id:conversationId,participantIds:[owner.session.principal.identityId,agentId]},owner.headers)).status,201);
  let enter!:()=>void,release!:()=>void,settled=false;const entered=new Promise<void>(resolve=>{enter=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});t.after(release);
  const original=HostedAgentActions.prototype.submit;
  t.mock.method(HostedAgentActions.prototype,"submit",async function(this:HostedAgentActions,...args:Parameters<typeof original>){
    await args[0].conversation(args[1],"participate");enter();await resume;
    try{return await original.apply(this,args);}finally{settled=true;}
  });
  const controller=new AbortController();
  const pending=fetch(f.origin+`/api/crew/conversations/${conversationId}/agent-actions`,{method:"POST",headers:{origin:f.origin,"content-type":"application/json",...owner.headers},body:JSON.stringify({requestId,action:"start",identityId:agentId}),signal:controller.signal});
  const rejected=pending.catch(error=>error);await entered;controller.abort();await rejected;
  // Cancellation is authoritative only once the server observes closure, before admission resumes.
  await serverClosed;release();await until(()=>settled);
  assert.equal(f.counts().starts,0);assert.equal((await f.call(`/api/crew/conversations/${conversationId}/agent-actions/${requestId}`,undefined,owner.headers)).status,404);
});

test("connected Codex slot carries addressed turns across a hosted restart without server execution", { timeout: 30_000 }, async t => {
  const source = reviewedRuntimeRoot(process.env);
  if (!source) return t.skip("Set MINU_RUNTIME_ROOT to the pinned built Runtime");
  const f = await fixture(t), data = join(f.directory, "device"), project = join(f.directory, "project");
  await mkdir(project);
  const agents = [{ key: "remote", label: "Laptop", adapter: "codex", connectedOnly: true }];
  const app = await f.open({ agents, runtimes: {} }), owner = await f.bootstrap(app);
  const workspaceId = owner.workspace.id;
  const profile = JSON.parse(await readFile(join(f.data, "hosted-profile.json"), "utf8"));
  const { identityId, configId } = profile.slots[0];
  const manage = async (body?: unknown) => {
    const response = await f.call("/api/crew/execution-hosts", body, owner.headers);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const catalog = async () => (await (await f.call("/api/crew/workspaces/" + workspaceId + "/workspace-agents", undefined, owner.headers)).json()).agents[0];
  assert.equal((await catalog()).device, "unavailable");
  const begin = await initDevice(data, f.origin, project, "codex", "Laptop");
  assert.equal((await stat(join(data, "device.json"))).mode & 0o077, 0);
  const { enrollment } = await manage(begin);
  const proof = await (await openDevice(data)).prove(enrollment);
  await manage(proof.complete);
  assert.deepEqual((await openDevice(data)).policy(), { hostId: enrollment.hostId, policyDigest: proof.policyDigest, adapter: "codex" });
  const proposal = await manage({ action: "request-assignment", hostId: enrollment.hostId, workspaceId, configId,
    policyDigest: proof.policyDigest });
  const { assignment } = await manage({ action: "approve-assignment", workspaceId, assignmentId: proposal.assignment.assignmentId });
  const conversationId = createResourceId("conversation");
  const created = await f.call("/api/crew/workspaces/" + workspaceId + "/conversations",
    { id: conversationId, name: "Device", participantIds: [owner.session.principal.identityId, identityId] }, owner.headers);
  assert.equal(created.status, 201);
  const path = "/api/crew/conversations/" + conversationId;
  const status = async () => (await (await f.call(path + "/agents/" + identityId, undefined, owner.headers)).json()).agent;
  assert.equal((await catalog()).device, "offline");
  assert.equal((await status()).capabilities.start, true);
  assert.equal((await f.action(conversationId, identityId, owner.headers, "start")).state, "succeeded");
  assert.equal((await status()).state, "offline");
  assert.equal((await status()).device.cursor, 0);
  const send = async (body: string) => {
    const response = await f.call(path + "/messages", { body, to: [identityId] },
      { ...owner.headers, "idempotency-key": randomUUID() });
    assert.equal(response.status, 201);
    return (await response.json()).message.id;
  };
  const { CodexAgentRuntime } = await import(pathToFileURL(join(source, "packages/codex/dist/src/index.js")).href);
  const log = join(f.directory, "native.log");
  const managedRoot = await realpath(await mkdtemp(join(tmpdir(), "crew-codex-device-")));
  const runtime = new CodexAgentRuntime({ managedRoot, command: process.execPath,
    args: [join(source, "packages/codex/dist/test/fixtures/app-server.js"), "lifecycle", log] });
  const device = await openDevice(data);
  const local = await device.bind(assignment).session(conversationId);
  t.after(async () => {
    try { for (const session of await runtime.listManagedSessions(local.ownerId)) await runtime.stop(session.id); }
    finally { await rm(managedRoot, { recursive: true, force: true }); }
  });
  assert.throws(() => device.bind({ ...assignment, policyDigest: "e".repeat(64) }));
  const run = async () => runHostConnector(await openDevice(data), assignment, runtime, { signal: t.signal, once: true });
  const unsupported = await f.call(path + "/messages", { body: "Inspect this", attachmentIds: ["image"], to: [identityId] },
    { ...owner.headers, "idempotency-key": randomUUID() });
  assert.equal(unsupported.status, 400);
  assert.match(await unsupported.text(), /without attachments/);
  // Lose the successful exchange response before the device could acknowledge it.
  const binding = device.bind(assignment);
  const { proof: attempt, candidate } = await binding.prepare();
  await binding.save({ ...candidate, attempted: true });
  await app.exchangeHostCredential(attempt);
  const one = await send("First device turn");
  assert.equal(await run(), "committed");
  await app.close();
  await assert.rejects(f.open({ agents: [{ ...agents[0]!, connectedOnly: false }], runtimes: { codex: f.options.runtimes.fake! } }));
  await f.open({ agents, runtimes: {} });
  const two = await send("After restart");
  assert.equal(await run(), "committed");
  assert.equal(await run(), "idle");
  const messages = (await (await f.call(path + "/messages", undefined, owner.headers)).json()).messages;
  const results = messages.filter((m: {participantId: string}) => m.participantId === identityId);
  assert.deepEqual(results.map((m: {replyTo: string}) => m.replyTo), [one, two]);
  assert.ok(!JSON.stringify(messages).includes(f.directory));
  const calls = (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(calls.filter(call => call.method === "thread/start").length, 1);
  assert.equal(calls.filter(call => call.method === "turn/start").length, 2);
  assert.deepEqual(f.counts(), { starts: 0, dispatches: 0 });
});

test("three independent devices and a server agent share one conversation while one laptop is offline",
  { timeout: 60_000 }, async t => {
    const source = reviewedRuntimeRoot(process.env);
    if (!source) return t.skip("Set MINU_RUNTIME_ROOT to the pinned built Runtime");
    const f = await fixture(t);
    const agents = ["codex", "pi", "codex"].map((adapter, index) => ({
      key: "laptop" + index, label: "Laptop " + index, adapter, connectedOnly: true,
    }));
    const app = await f.open({ agents: [...agents, ...f.options.agents] });
    const owner = await f.bootstrap(app), workspaceId = owner.workspace.id;
    const users = [{ member: owner.session, memberHeaders: owner.headers }];
    for (const name of ["casey", "morgan"]) users.push(await registerMember(f, workspaceId, owner.headers, name));
    const profile = JSON.parse(await readFile(join(f.data, "hosted-profile.json"), "utf8"));
    const slots: Array<{ identityId: string; configId: string }> = profile.slots;
    const management = async (actor: number, body: unknown) => {
      const response = await f.call("/api/crew/execution-hosts", body, users[actor].memberHeaders);
      assert.equal(response.status, 200);
      return response.json();
    };
    const conversationId = createResourceId("conversation");
    const directories: string[] = [];
    const deviceOwners: Array<Awaited<ReturnType<typeof openDevice>>> = [];
    for (const [index, spec] of agents.entries()) {
      const root = await realpath(await mkdtemp(join(f.directory, "peer-")));
      directories.push(root);
      const data = join(root, "device"), cwd = join(root, "project");
      await mkdir(cwd);
      const { enrollment } = await management(index, await initDevice(data, f.origin, cwd, spec.adapter, spec.label));
      const proof = await (await openDevice(data)).prove(enrollment);
      await management(index, proof.complete);
      const proposal = await management(index, { action: "request-assignment", workspaceId, hostId: enrollment.hostId,
        configId: slots[index].configId, policyDigest: proof.policyDigest });
      const { assignment } = await management(0, { action: "approve-assignment", workspaceId,
        assignmentId: proposal.assignment.assignmentId });
      await writeFile(join(root, "assignment.json"), JSON.stringify(assignment));
      if (index) assert.throws(() => deviceOwners[0].bind(assignment));
      deviceOwners.push(await openDevice(data));
    }
    const participantIds = [...users.map(user => user.member.principal.identityId), ...slots.map(slot => slot.identityId)];
    const created = await f.call("/api/crew/workspaces/" + workspaceId + "/conversations",
      { id: conversationId, name: "Team development", participantIds }, owner.headers);
    assert.equal(created.status, 201);
    for (const slot of slots) assert.equal((await f.action(conversationId, slot.identityId, owner.headers, "start")).state, "succeeded");
    const path = "/api/crew/conversations/" + conversationId + "/messages";
    const send = async (index: number, body = "Request for teammate " + index) => {
      const response = await f.call(path, { body, to: [slots[index].identityId] },
        { ...users[(index + 1) % 3].memberHeaders, "idempotency-key": randomUUID() });
      assert.equal(response.status, 201);
      return (await response.json()).message.id as string;
    };
    const triggers: string[] = [];
    for (const i of [0, 1, 2, 3]) triggers.push(await send(i));
    const followUp = await send(1, "Continue on Pi");
    type Reply = { participantId: string; replyTo?: string; body: string };
    const replies = async (actor = 0): Promise<Reply[]> => {
      const response = await f.call(path, undefined, users[actor].memberHeaders);
      return (await response.json()).messages.filter((m: Reply) => slots.some(slot => slot.identityId === m.participantId));
    };
    const run = (index: number) => promisify(execFile)(process.execPath, [
      fileURLToPath(new URL("./host-runtime-peer.js", import.meta.url)), directories[index], conversationId,
    ], { env: { PATH: process.env.PATH, HOME: directories[index], MINU_RUNTIME_ROOT: source, TMPDIR: tmpdir() },
      timeout: 25_000, signal: t.signal });
    const concurrent = await Promise.allSettled([run(0), run(1)]);
    for (const result of concurrent) if (result.status === "rejected") throw result.reason;
    await until(async () => (await replies()).length >= 4);
    assert.deepEqual((await replies()).map(m => m.replyTo).sort(), [triggers[0], triggers[1], triggers[3], followUp].sort());
    assert.deepEqual(f.counts(), { starts: 1, dispatches: 1 });
    await run(2);
    for (const actor of [0, 1, 2]) {
      const visible = await replies(actor);
      assert.equal(visible.length, 5);
      for (const [i, slot] of slots.entries()) {
        assert.deepEqual(visible.filter(m => m.participantId === slot.identityId).map(m => m.replyTo),
          i === 1 ? [triggers[i], followUp] : [triggers[i]]);
      }
      assert.ok(!JSON.stringify(visible).includes(f.directory));
    }
    for (const [i, root] of directories.entries()) {
      const inputs = await readFile(join(root, "inputs"), "utf8");
      assert.equal(inputs.includes("Continue on Pi"), i === 1);
      if (i === 1) assert.equal(inputs.trim().split("\n").length, 2);
      for (const j of [0, 1, 2, 3]) assert.equal(inputs.includes("Request for teammate " + j), i === j);
    }
    assert.deepEqual(f.counts(), { starts: 1, dispatches: 1 });
  });

test("server agent setup starts empty, checks access and harnesses, and persists one agent across retries and restart", async t => {
  const f = await fixture(t);
  const probes: string[] = [];
  const options: Partial<HostedProductOptions> = {
    agents: [], runtimes: { codex: f.options.runtimes.fake!, pi: f.options.runtimes.fake! },
    probeHarness: async harness => { probes.push(harness); return harness === "codex" ? "signed-in" : "missing"; },
  };
  const app = await f.open(options), owner = await f.bootstrap(app);
  const workspaceId = owner.workspace.id, { memberHeaders } = await registerMember(f, workspaceId, owner.headers);
  const path = "/api/crew/workspaces/" + workspaceId + "/workspace-agents";
  const catalog = async () => (await f.call(path, undefined, owner.headers)).json();
  const input = { name: "Code Helper", harness: "codex" };
  assert.deepEqual(await catalog(), { agents: [], role: "owner", canCreateServerAgent: true });
  assert.equal((await f.call(path + "/harnesses", undefined, memberHeaders)).status, 403);
  assert.equal((await f.call(path, input, memberHeaders)).status, 403);
  assert.equal((await f.call(path, input, { ...owner.headers, origin: "https://other.test" })).status, 403);
  for (const change of [{ cwd: "/" }, { connectedOnly: true }, { harness: "claude-code" }, { harness: "other" }, { name: "../invalid" }]) {
    assert.equal((await f.call(path, { ...input, ...change }, owner.headers)).status, 400);
  }
  assert.deepEqual(probes, []);
  assert.deepEqual(await (await f.call(path + "/harnesses", undefined, owner.headers)).json(), {
    harnesses: [{ harness: "codex", status: "signed-in" }, { harness: "pi", status: "missing" }],
  });
  assert.equal((await f.call(path, { ...input, harness: "pi" }, owner.headers)).status, 422);
  const results = await Promise.all([input, input].map(body => f.call(path, body, owner.headers)));
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const before = await catalog();
  assert.equal(before.agents.length, 1);
  assert.equal(before.agents[0].label, "Code Helper");
  assert.equal(before.agents[0].state, "enabled");
  assert.equal((await f.call(path, { ...input, name: "code-helper" }, owner.headers)).status, 409);
  await app.close();
  await assert.rejects(f.open({ ...options, agents: [{ key: "Code-Helper", adapter: "codex", label: "Conflict" }] }), /new slot/);
  const restarted = await f.open(options);
  assert.equal(restarted.setupUrl, undefined);
  assert.deepEqual(await catalog(), before);
  assert.deepEqual(f.counts(), { starts: 0, dispatches: 0 });
  const profile = JSON.parse(await readFile(join(f.data, "hosted-profile.json"), "utf8"));
  const conversationId = createResourceId("conversation"), agentId = profile.slots[0].identityId;
  assert.equal((await f.call("/api/crew/workspaces/" + workspaceId + "/conversations", {
    id: conversationId, name: "Work", participantIds: [owner.session.principal.identityId, agentId],
  }, owner.headers)).status, 201);
  assert.equal((await f.action(conversationId, agentId, owner.headers, "start")).state, "succeeded");
  assert.equal(f.counts().starts, 1);
});

test("server agent setup rechecks the pinned login after a slow harness check", async t => {
  const f = await fixture(t);
  let release!: () => void, checking = false;
  const app = await f.open({
    agents: [], runtimes: { codex: f.options.runtimes.fake! },
    probeHarness: async () => { checking = true; await new Promise<void>(resolve => { release = resolve; }); return "signed-in"; },
  });
  const owner = await f.bootstrap(app);
  const result = f.call("/api/crew/workspaces/" + owner.workspace.id + "/workspace-agents", { name: "Builder", harness: "codex" }, owner.headers);
  await until(() => checking);
  try { assert.equal((await f.call("/team/api/sign-out", {}, owner.headers)).status, 200); }
  finally { release(); }
  assert.equal((await result).status, 401);
  assert.deepEqual(JSON.parse(await readFile(join(f.data, "hosted-profile.json"), "utf8")).slots, []);
});

test("server agent setup stays unavailable for device-only installations", async t => {
  const f = await fixture(t);
  const app = await f.open({ agents: [{ key: "laptop", label: "Laptop", adapter: "codex", connectedOnly: true }],
    runtimes: { codex: f.options.runtimes.fake! }, probeHarness: async () => "signed-in" });
  const owner = await f.bootstrap(app);
  const path = "/api/crew/workspaces/" + owner.workspace.id + "/workspace-agents";
  assert.equal((await (await f.call(path, undefined, owner.headers)).json()).canCreateServerAgent, undefined);
  assert.equal((await f.call(path, { name: "Builder", harness: "codex" }, owner.headers)).status, 404);
});
