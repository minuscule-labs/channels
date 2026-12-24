import { ConversationClient, createConversationHttpServer } from "../../core/dist/src/index.js";
import { createSharedExecutionPolicy } from "../../control/dist/src/shared-execution.js";
import { HostedSharedExecution } from "../../control/dist/src/hosted-shared-execution.js";
import { LocalAgentHost } from "../../control/dist/src/agent-host.js";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DrizzleLibSqlConversationStorage, localLibSqlUrl } from "../../storage-drizzle/dist/src/storage.js";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "../../relay-storage-drizzle/dist/src/storage.js";
import { TeamAuth } from "../../control/dist/src/team-auth.js";
import { TeamMembership } from "../../control/dist/src/team-membership.js";
import { createHostedServer } from "../../control/dist/src/hosted-server.js";
import { ConversationService } from "../../core/dist/src/conversation-service.js";

const port = Number(process.env.MINU_TEST_TEAM_PORT ?? 59432);
const fixturePort = Number(process.env.MINU_TEST_TEAM_FIXTURE_PORT ?? 59433);
const origin = `http://127.0.0.1:${port}`;
const directory = await mkdtemp(join(tmpdir(), "crew-team-browser-"));
const secret = randomBytes(32).toString("base64url");
let collaboration, privateStore, auth, access, setupUrl, internal, agentHost, execution;
let clockBase = Date.now(), clockOffsetMs = 0, failNextInviteJoin = false, failedInviteJoins = 0, inviteJoinCommits = 0;
async function open() {
  collaboration = await DrizzleLibSqlConversationStorage.open({ url: localLibSqlUrl(join(directory, "conversations.db")) });
  const commitJoin = collaboration.commitTeamJoin.bind(collaboration);
  collaboration.commitTeamJoin = async input => {
    if (input.id.startsWith("invite:") && failNextInviteJoin) {
      failNextInviteJoin = false; failedInviteJoins++;
      throw new Error("Disposable fixture public-join interruption");
    }
    const result = await commitJoin(input);
    if (input.id.startsWith("invite:") && result.state === "joined") inviteJoinCommits++;
    return result;
  };
  privateStore = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "private.db")) });
  auth = new TeamAuth({ storage: privateStore.teamAuth, publicStorage: collaboration, origin, secret, now: () => clockBase + clockOffsetMs });
  access = await createHostedServer({ service: new ConversationService(collaboration), auth, membership: new TeamMembership(auth), origin, webDirectory: fileURLToPath(new URL("../dist", import.meta.url)), host: "127.0.0.1", port });
}
async function close() { await agentHost?.close(); agentHost=undefined; await internal?.close(); internal=undefined; execution=undefined; await access?.close(); await privateStore?.close(); await collaboration?.close(); }
await open();
async function setupLink() {
  const setup = await auth.issueSetupProof();
  setupUrl = `${origin}/team/setup#setup=${setup.token}`;
}
await setupLink();
const fixture = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", "http://fixture.local");
    response.setHeader("content-type", "application/json"); response.setHeader("cache-control", "no-store");
    if (request.method === "GET" && url.pathname === "/ready") { response.end(JSON.stringify({ ready: true })); return; }
    if (request.method === "GET" && url.pathname === "/setup") { response.end(JSON.stringify({ setupUrl })); return; }
    if (request.method === "POST" && url.pathname === "/restart") { await close(); await open(); response.end(JSON.stringify({ restarted: true })); return; }
    if (request.method === "POST" && url.pathname === "/reset") {
      await close(); await rm(directory, { recursive: true, force: true }); await mkdir(directory);
      clockBase = Date.now(); clockOffsetMs = 0; failNextInviteJoin = false; failedInviteJoins = 0; inviteJoinCommits = 0;
      await open(); await setupLink(); response.end(JSON.stringify({ reset: true })); return;
    }
    // Private disposable operator port: never mounted on the hosted listener.
    if (request.method === "POST" && url.pathname === "/navigation") {
      const service = new ConversationService(collaboration);
      const [first] = await collaboration.listWorkspaces();
      const owner = (await collaboration.listWorkspaceMembers(first.id)).find(member => member.accessRole === "owner");
      const second = await service.createWorkspace({ name: "Design", slug: "design" });
      await service.addWorkspaceMember(second.id, { identityId: owner.identityId, mentionHandle: owner.mentionHandle, accessRole: "owner" });
      const empty = await service.createWorkspace({ name: "Planning", slug: "planning" });
      await service.addWorkspaceMember(empty.id, { identityId: owner.identityId, mentionHandle: owner.mentionHandle, accessRole: "owner" });
      const room = (workspaceId, name) => service.createConversation({ workspaceId, name, participantIds: [owner.identityId] });
      const engineering = await room(first.id, "Engineering room");
      await room(second.id, "Mockups");
      await room(second.id, "Prototype");
      response.end(JSON.stringify({ first, second, empty, engineering })); return;
    }
    if (request.method === "POST" && url.pathname === "/configure-shared-agent") {
      if (execution) throw new Error("Already configured");
      const service = new ConversationService(collaboration);
      const workspace = (await collaboration.listWorkspaces())[0];
      const owner = (await collaboration.listWorkspaceMembers(workspace.id)).find(member=>member.accessRole==="owner" && member.status==="active");
      internal = await createConversationHttpServer({service,port:0});
      const client = new ConversationClient(internal.endpoint,{serviceToken:internal.serviceToken});
      const agent = await client.createIdentity({type:"agent"});
      await client.addWorkspaceMember(workspace.id,{identityId:agent.id,mentionHandle:"builder"});
      const conversation = await client.createConversation({workspaceId:workspace.id,participantIds:[owner.identityId,agent.id]});
      const now = new Date().toISOString(), cwd = await realpath(directory);
      await privateStore.putWorkspaceConfig({workspaceId:workspace.id,rootUri:cwd,createdAt:now,updatedAt:now});
      await privateStore.putAgentConfig({id:"shared-browser-builder",workspaceId:workspace.id,agentIdentityId:agent.id,runtimeAdapter:"fake",status:"active",createdAt:now,updatedAt:now});
      const policy = await createSharedExecutionPolicy({client,bindingStore:privateStore,store:privateStore.sharedExecution,resources:collaboration,
        profiles:[{workspace:await privateStore.getWorkspaceConfig(workspace.id),agent:await privateStore.getAgentConfig("shared-browser-builder"),cwd,label:"Workspace browser builder"}]});
      const sessions = new Map(), turns = new Map(); let dispatches=0,starts=0;
      const runtime = { async start(config){return this.startManaged(config,"legacy");}, async startManaged(_config,ownerId){const id=`session-${++starts}`;sessions.set(id,ownerId);return{id,ownerId};},
        async status(){return "idle";},async messages(){return [];},async send(){throw new Error("Legacy dispatch unavailable");},async forceStopManaged(){},
        async getManagedSession(id,ownerId){return sessions.get(id)===ownerId?{id,ownerId,state:"active"}:undefined;},async connectManaged(id,ownerId){return{id,ownerId};},
        async turn(_session,id){return turns.get(id);},async startTurn(_session,id,input){dispatches++;const turn={id,input,status:"completed",response:{role:"assistant",content:"Shared browser result"},createdAt:now,updatedAt:now};turns.set(id,turn);return turn;} };
      agentHost = new LocalAgentHost({client,store:privateStore,runtimes:{fake:runtime},executionPolicy:policy});
      await access.close();
      access = await createHostedServer({service,auth,membership:new TeamMembership(auth),sharedExecution:new HostedSharedExecution(auth,policy),origin,webDirectory:fileURLToPath(new URL("../dist",import.meta.url)),host:"127.0.0.1",port});
      execution = {client,workspaceId:workspace.id,conversationId:conversation.id,agentId:agent.id,ownerId:owner.identityId,metrics:()=>({starts,dispatches})};
      response.end(JSON.stringify({workspaceId:execution.workspaceId,conversationId:execution.conversationId,agentId:execution.agentId}));return;
    }
    if (request.method === "POST" && url.pathname === "/start-shared-agent") {
      if (!execution) throw new Error("Not configured");
      const members=await collaboration.listWorkspaceMembers(execution.workspaceId),conversation=await execution.client.getConversation(execution.conversationId);
      await execution.client.updateConversationParticipants(execution.conversationId,{actorIdentityId:execution.ownerId,participantIds:members.filter(member=>member.status==="active").map(member=>member.identityId),expectedRosterRevision:conversation.rosterRevision});
      await agentHost.startConversationAgent(execution.conversationId,execution.agentId,execution.ownerId);
      response.end(JSON.stringify({started:true}));return;
    }
    if (request.method === "GET" && url.pathname === "/execution-metrics") {
      if (!execution) throw new Error("Not configured");
      response.end(JSON.stringify({...execution.metrics(),cursor:await privateStore.getCursor(execution.conversationId,execution.agentId)}));return;
    }
    if (request.method === "POST" && url.pathname === "/advance") {
      const chunks = []; let size = 0;
      for await (const chunk of request) { size += Buffer.byteLength(chunk); if (size > 1024) throw new Error("Fixture body too large"); chunks.push(Buffer.from(chunk)); }
      const { milliseconds } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 7_200_000) throw new Error("Invalid fixture clock advance");
      clockOffsetMs += milliseconds; response.end(JSON.stringify({ now: clockBase + clockOffsetMs })); return;
    }
    if (request.method === "POST" && url.pathname === "/fail-next-invite-join") { failNextInviteJoin = true; response.end(JSON.stringify({ armed: true })); return; }
    if (request.method === "GET" && url.pathname === "/join-metrics") { response.end(JSON.stringify({ failedInviteJoins, inviteJoinCommits })); return; }
    response.writeHead(404).end(JSON.stringify({ error: "Unknown fixture operation" }));
  } catch { response.writeHead(500).end(JSON.stringify({ error: "Fixture operation failed" })); }
});
await new Promise(resolve => fixture.listen(fixturePort, "127.0.0.1", resolve));
let stopping = false;
async function stop() {
  if (stopping) return; stopping = true;
  await new Promise(resolve => fixture.close(resolve)); await close(); await rm(directory, { recursive: true, force: true }); process.exit(0);
}
process.once("SIGTERM", () => void stop()); process.once("SIGINT", () => void stop());
