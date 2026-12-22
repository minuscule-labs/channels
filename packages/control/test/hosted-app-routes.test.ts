import assert from "node:assert/strict";
import test from "node:test";
import {deferred,hostedFixture} from "./hosted-http-fixture.ts";
const json=async(response:Response)=>{assert.ok(response.ok,`${response.status}: ${await response.clone().text()}`);return response.json();};
test("rich app facade derives private reads and safe folder/lifecycle settings from the real account",async t=>{
  const f=await hostedFixture(t),workspace=f.owner.value.workspace.id;
  assert.equal((await json(await f.call("/api/crew/session"))).identityId,f.ownerId);
  const features=(await json(await f.call("/api/crew/capabilities"))).features;
  assert.equal(features.conversationWorkingFolders,false);
  for(const feature of ["agentBulkReplace","agentBulkFresh","sessionLifecycleMarkers"]) assert.equal(Boolean(features[feature]),false,feature);
  assert.equal((await f.call(`${f.api}/session-markers?fromSequence=0&throughSequence=1`)).status,404);
  assert.equal((await json(await f.call(`/api/crew/workspaces/${workspace}`))).workspace.status,"active");
  assert.ok((await json(await f.call(`/api/crew/workspaces/${workspace}/members`))).members.some((item:any)=>item.identityId===f.ownerId));
  const identities=(await json(await f.call("/api/crew/identities"))).identities;assert.ok(identities.some((item:any)=>item.id===f.ownerId));assert.ok(identities.every((item:any)=>!("publicProfile"in item)));
  const folder=(await json(await f.call(`/api/crew/workspaces/${workspace}/folders`,{name:"Work"}))).folder;
  assert.equal((await f.call(`/api/crew/workspaces/${workspace}/folders`,{name:"Member"},f.coworkerHeaders)).status,403);
  assert.equal((await json(await f.call(`${f.api}/folder`,{folderId:folder.id}))).conversation.folderId,folder.id);
  assert.equal((await json(await f.call(`${f.api}/name`,{name:"Renamed"}))).conversation.name,"Renamed");
  assert.equal((await json(await f.call(`${f.api}/lifecycle`,{state:"snoozed",snoozedUntil:new Date(Date.now()+60000).toISOString()}))).lifecycle.state,"snoozed");
  assert.equal((await json(await f.call(`${f.api}/lifecycle`))).lifecycle.state,"snoozed");
  assert.equal((await f.call(`${f.api}/name`,{name:"Spoof",actorIdentityId:f.ownerId})).status,400);
  await json(await f.send("Facade history"));assert.ok(Array.isArray((await json(await f.call("/api/crew/inbox"))).summaries));
  assert.ok(Array.isArray((await json(await f.call(`/api/crew/activity?workspaceId=${workspace}`))).items));
  assert.equal((await json(await f.call(`${f.api}/cursor`))).sequence,0);
  assert.equal((await f.call("/api/crew/session",undefined,{...f.ownerHeaders,"x-minu-team-account":f.coworker.value.session.principal.accountId})).status,401);
});

test("facade admin mutation rechecks the pinned cookie at the actual core pre-write boundary",async t=>{
  const f=await hostedFixture(t),original=f.service.storage.updateConversationName.bind(f.service.storage);let writes=0;
  f.service.storage.updateConversationName=async(...args)=>{writes++;return original(...args);};
  const update=f.service.updateConversation.bind(f.service);let armed=false;
  f.service.updateConversation=async(...args)=>{armed=true;return update(...args);};
  const read=f.service.storage.getWorkspace.bind(f.service.storage);
  f.service.storage.getWorkspace=async id=>{const result=await read(id);if(armed){armed=false;await f.auth.signOut(f.auth.headers(f.ownerHeaders.cookie));}return result;};
  const response=await f.call(`${f.api}/name`,{name:"No stale account write"});assert.equal(response.status,401);assert.equal(writes,0);
});


test("aggregate identity output rechecks an earlier workspace after later workspace I/O",async t=>{
  const f=await hostedFixture(t),other=await f.service.createWorkspace({slug:"second",name:"Second"});
  await f.service.addWorkspaceMember(other.id,{identityId:f.ownerId,mentionHandle:"owner",accessRole:"owner"});
  await f.service.addWorkspaceMember(other.id,{identityId:f.coworkerId,mentionHandle:"coworker"});
  const entered=deferred(),resume=deferred();t.after(resume.release);
  const list=f.service.listWorkspaceMembers.bind(f.service);let first:string|undefined,calls=0;
  f.service.listWorkspaceMembers=async id=>{if(++calls===1)first=id;else if(calls===2){entered.release();await resume.promise;}return list(id);};
  const pending=f.call("/api/crew/identities",undefined,f.coworkerHeaders);await entered.promise;
  await f.service.updateWorkspaceMember(first!,f.coworkerId,{actorIdentityId:f.ownerId,status:"disabled"});
  resume.release();const response=await pending;assert.equal(response.status,403);assert.ok(!(await response.text()).includes("Coworker"));
});
