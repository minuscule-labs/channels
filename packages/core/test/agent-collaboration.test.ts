import assert from "node:assert/strict";
import test from "node:test";
import { ConversationClient, ConversationService, createConversationHttpServer } from "../src/index.ts";

test("agent approval is human-administered and native writes reject browser authority and forged payloads",async()=>{
  const service=new ConversationService();
  const owner=await service.createIdentity({type:"human"}), human=await service.createIdentity({type:"human"}), agent=await service.createIdentity({type:"agent"});
  const workspace=await service.createWorkspace({slug:"approval",name:"Approval"});
  for(const [identity,mentionHandle,accessRole] of [[owner,"owner","owner"],[human,"member","member"],[agent,"agent","member"]] as const)
    await service.addWorkspaceMember(workspace.id,{identityId:identity.id,mentionHandle,accessRole});
  const target=await service.createConversation({workspaceId:workspace.id,participantIds:[owner.id]});
  await assert.rejects(service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:human.id,manageChannels:true}));
  await assert.rejects(service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:agent.id,manageChannels:true}));
  await assert.rejects(service.updateWorkspaceMember(workspace.id,owner.id,{actorIdentityId:owner.id,manageChannels:true}));
  await assert.rejects(service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:owner.id,manageChannels:"yes" as unknown as boolean}));
  await service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:owner.id,manageChannels:true});
  const server=await createConversationHttpServer({service,port:0});
  try{
    const client=new ConversationClient(server.endpoint,{serviceToken:server.serviceToken});
    const browser=new ConversationClient(server.endpoint,{serviceToken:server.serviceToken,actorIdentityId:owner.id});
    const input={operation:"post" as const,conversationId:target.id,requestId:"approved-request-00001",body:"Review posted",to:[]};
    await assert.rejects(browser.mutateAgentConversation(workspace.id,agent.id,input),e=>e instanceof Error&&"status" in e&&e.status===403);
    await assert.rejects(new ConversationClient(server.endpoint).mutateAgentConversation(workspace.id,agent.id,input),e=>e instanceof Error&&"status" in e&&e.status===401);
    await assert.rejects(client.mutateAgentConversation(workspace.id,agent.id,{...input,participantId:owner.id} as typeof input),e=>e instanceof Error&&"status" in e&&e.status===400);
    const receipt=await client.mutateAgentConversation(workspace.id,agent.id,input);
    assert.equal((await service.getConversation(target.id)).messages[0]?.participantId,agent.id);
    assert.equal((await client.mutateAgentConversation(workspace.id,agent.id,input)).messageId,receipt.messageId);
    await service.updateWorkspaceMember(workspace.id,agent.id,{actorIdentityId:owner.id,status:"disabled"});
    await assert.rejects(client.mutateAgentConversation(workspace.id,agent.id,input));
    assert.equal((await service.getConversation(target.id)).messages.length,1);
  }finally{await server.close();}
});
