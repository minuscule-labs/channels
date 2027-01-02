import { BrowserSessions } from "../../control/dist/src/browser-sessions.js";
import { AgentWorkSurfaces } from "../../control/dist/src/agent-work-surfaces.js";
import { AgentThreadCreates } from "../../control/dist/src/agent-threads.js";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createLocalWebServer } from "../../control/dist/src/local-web-server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FilesystemAttachmentContentStore } from "../../core/dist/src/attachment-storage.js";
import { LocalAgentHostConfiguration } from "../../control/dist/src/configuration.js";
import { LocalAgentDiagnosticReads } from "../../control/dist/src/agent-diagnostic-reads.js";
import { LocalAgentSessionInspections } from "../../control/dist/src/agent-session-inspection.js";
import {
  createLocalControlHttpServer,
  LocalControlBrowserSessions,
  LocalControlService,
} from "../../control/dist/src/server.js";
import { createConversationHttpServer } from "../../core/dist/src/http-server.js";
import { ConversationService } from "../../core/dist/src/conversation-service.js";
import { ConversationClient } from "../../core/dist/src/client.js";
import { InMemoryRelayBindingStore } from "../../relay/dist/src/binding-store.js";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "../../relay-storage-drizzle/dist/src/storage.js";
import { RoutineService } from "../../control/dist/src/routines.js";
import { AgentCredentialService } from "../../control/dist/src/agent-credentials.js";
import { AgentInspectionAuthorization } from "../../control/dist/src/agent-inspection-authorization.js";
import { AgentStatusInspection } from "../../control/dist/src/agent-inspection-status.js";
import { NativeTerminalTools } from "../../control/dist/src/native-terminal-tools.js";
import { TerminalSessions } from "../../control/dist/src/terminal-sessions.js";

const conversationsPort = Number(process.env.MINU_TEST_CHANNELS_PORT ?? 58410);
const controlPort = Number(process.env.MINU_TEST_CONTROL_PORT ?? 58411);
const webPort = Number(process.env.MINU_TEST_WEB_PORT ?? 58412);
const fixturePort = Number(process.env.MINU_TEST_FIXTURE_PORT ?? 58413);
const imageDirectory = await mkdtemp(join(tmpdir(), "channels-browser-images-"));
const service = new ConversationService(undefined, new FilesystemAttachmentContentStore(imageDirectory));
const activeEventStreams = new Set();
let openedEventStreams = 0;
const subscribeMany = service.subscribeMany.bind(service);
service.subscribeMany = async (ids, listener) => {
  const unsubscribe = await subscribeMany(ids, listener);
  const stream = { ids: [...ids] };
  openedEventStreams++;
  activeEventStreams.add(stream);
  return () => { activeEventStreams.delete(stream); unsubscribe(); };
};
const listWorkspaces = service.listWorkspaces.bind(service);
let hideWorkspaces = false;
service.listWorkspaces = async () => hideWorkspaces ? [] : listWorkspaces();
const serviceToken = process.env.MINU_TEST_CHANNELS_SERVICE_TOKEN ?? "browser-fixture-service-token";
let conversationServer = await createConversationHttpServer({ service, port: conversationsPort, serviceToken });
const human = await service.createIdentity({ type: "human", displayName: "David Kennedy" });
const agent = await service.createIdentity({ type: "agent", displayName: "Builder Agent" });
const member = await service.createIdentity({ type: "human", displayName: "Workspace Member" });
const workspace = await service.createWorkspace({ slug: "browser-test", name: "Browser Test" });
await service.addWorkspaceMember(workspace.id, {
  identityId: human.id,
  mentionHandle: "david",
  accessRole: "owner",
});
await service.addWorkspaceMember(workspace.id, {
  identityId: agent.id,
  mentionHandle: "builder",
  roleLabel: "builder",
  profileOverride: "Implements features and verifies changes.",
});
await service.addWorkspaceMember(workspace.id, {
  identityId: member.id,
  mentionHandle: "member",
});
const conversation = await service.createConversation({
  workspaceId: workspace.id,
  name: "browser-collaboration",
  participantIds: [human.id, agent.id],
});
const initialTrigger = await service.createMessage(conversation.id, {
  participantId: human.id,
  body: "@builder Verify the browser collaboration flow.",
});
const alternateConversation = await service.createConversation({
  workspaceId: workspace.id,
  name: "alternate-collaboration",
  participantIds: [human.id, agent.id],
});
for (let index = 1; index <= 6; index += 1) {
  await service.createConversation({
    workspaceId: workspace.id,
    name: `connection-pool-${index}`,
    participantIds: [human.id, agent.id],
  });
}
const secondaryWorkspace = await service.createWorkspace({ slug: "browser-secondary", name: "Browser Secondary" });
await service.addWorkspaceMember(secondaryWorkspace.id, {
  identityId: human.id,
  mentionHandle: "david",
  accessRole: "owner",
});
await service.addWorkspaceMember(secondaryWorkspace.id, {
  identityId: agent.id,
  mentionHandle: "builder",
});
const secondaryConversation = await service.createConversation({
  workspaceId: secondaryWorkspace.id,
  name: "secondary-collaboration",
  participantIds: [human.id, agent.id],
});

const privateStore = new InMemoryRelayBindingStore();
let failCompositionConfig = false;
let releaseCompositionReservation;
let compositionReservationGate;
const reserveComposition = privateStore.reserveWorkspaceComposition.bind(privateStore);
privateStore.reserveWorkspaceComposition = async record => { await compositionReservationGate; return reserveComposition(record); };
const createCompositionAgentConfig = privateStore.createAgentConfig.bind(privateStore);
privateStore.createAgentConfig = async config => {
  if (failCompositionConfig) { failCompositionConfig = false; throw new Error("Injected composition config failure"); }
  return createCompositionAgentConfig(config);
};
const conversationClient = new ConversationClient(conversationServer.endpoint, { serviceToken });
const browserSessions = new LocalControlBrowserSessions({
  browserUrl: `http://minu-channels.localhost:${webPort}/`,
  currentHumanIdentityId: human.id,
});
const agentBindings = new Map([[`${conversation.id}:${agent.id}`, "connected"]]);
const attachedAgents = new Set([`${conversation.id}:${agent.id}`]);
let agentActivity;
let activityConversationId = conversation.id;
let runtimeReachable = true;
let runtimeCapabilityMode = "available";
let turnFailuresVisible = false;
let turnFailureGeneration = 0;
const fixtureRuntime = {
  async status() { return runtimeReachable ? (agentActivity ? "working" : "idle") : "offline"; },
  async sessionCapabilities() {
    if (runtimeCapabilityMode === "failed") {
      throw new Error("SECRET_RUNTIME_CAPABILITY_TRANSPORT");
    }
    return {
      version: runtimeCapabilityMode === "malformed" ? 2 : 1,
      safeActivityEvents: false,
      interrupt: true,
      reconnectExisting: true,
      interactiveAttach: false,
      openDiagnostic: true,
      liveSkillVerification: false,
    };
  },
  async interrupt() {},
  async openDiagnostic() {},
  async capabilities() {
    return {
      models: [
        { provider: "openai", id: "gpt-browser-fast", name: "Browser Fast", reasoning: true },
        { provider: "openai", id: "gpt-browser-deep", name: "Browser Deep", reasoning: true },
        { provider: "openai-codex", id: "gpt-5.6-sol", name: "GPT-5.6 Sol", reasoning: true },
      ],
      reasoningLevels: ["off", "low", "medium", "high"],
      defaultModel: { provider: "openai", id: "gpt-browser-deep" },
      defaultReasoningLevel: "high",
      skills: [
        { id: "skill:review", name: "review", description: "Review changes for correctness" },
        { id: "skill:handoff", name: "handoff", description: "Prepare a concise handoff" },
      ],
    };
  },
};
let routineReport;
const fixtureRuntimes = {
  "browser-test": fixtureRuntime,
  "pi-private-browser": fixtureRuntime,
  pi: fixtureRuntime,
  codex: fixtureRuntime,
  "claude-code": fixtureRuntime,
};
// Disposable credential storage: real admin routes and SQLite persistence, never production data.
const credentialDirectory = await mkdtemp(join(tmpdir(), "channels-browser-credentials-"));
const credentialStore = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(credentialDirectory, "relay.db")) });
const fixtureBindings = {
  async listConversationBindings(conversationId) {
    const state = agentBindings.get(`${conversationId}:${agent.id}`);
    if (!state) return [];
    return [{
      agentIdentityId: agent.id,
      runtimeAdapter: "browser-test",
      runtimeSessionId: "private-browser-session",
      state,
      wakePolicy: "mentions",
    }];
  },
};
const controlConversationDirectory = {
    getWorkspace: service.getWorkspace.bind(service),
    getIdentity: service.getIdentity.bind(service),
    listWorkspaceMembers: service.listWorkspaceMembers.bind(service),
    authorizeConversationDeletion: conversationClient.authorizeConversationDeletion.bind(conversationClient),
    deleteConversation: conversationClient.deleteConversation.bind(conversationClient),
    getConversation: service.getConversation.bind(service),
    listThreads: service.listThreads.bind(service),
    getConversationLifecycle: service.getConversationLifecycle.bind(service),
    updateConversationLifecycle: service.updateConversationLifecycle.bind(service),
    listMessages: service.listMessages.bind(service),
    postMessage: (id, input, options) => service.createMessage(id, input, options?.idempotencyKey),
};
let steeringFixtureToken = "browser-steering-turn-1";
const steeringFixtureCalls = [];
const controlService = new LocalControlService({
  conversations: controlConversationDirectory,
  withConversationMessageAdmission: service.withConversationMessageAdmission.bind(service),
  bindings: fixtureBindings,
  routineConversationIds: credentialStore.routines.conversationIds.bind(credentialStore.routines),
  runtimes: fixtureRuntimes,
  lifecycle: {
    available: true,
    activeConversationIds() { return agentActivity ? [activityConversationId] : []; },
    async steeringEligibility(conversationId, participantId) {
      const base = { participantId, turnScope: conversationId };
      return controlConversationDirectory.deliveryOperation && conversationId === conversation.id && participantId === agent.id && agentActivity
        ? { ...base, canSteer: true, targetToken: steeringFixtureToken, triggerSequence: agentActivity.triggerSequence }
        : { ...base, canSteer: false, reason: "not_working" };
    },
    async steerReviewed(conversationId, participantId, token, body) {
      if (!controlConversationDirectory.deliveryOperation || conversationId !== conversation.id || participantId !== agent.id
        || token !== steeringFixtureToken || !agentActivity) return { state: "not_delivered", reason: "target_stale" };
      steeringFixtureCalls.push(body);
      return { state: "accepted" };
    },
    async createConversationTask(conversationId,actorIdentityId,input) {
      return service.createFocusedTask(conversationId,{...input,actorIdentityId});
    },
    // Browser task observation/Close only: real collaboration writes, no worker execution.
    async closeConversationTask(threadId,actorIdentityId) {
      const task=(await service.getConversationMetadata(threadId)).thread?.task;
      if(!task||!["completed","failed","blocked","cancelled"].includes(task.state))throw new Error("Task not idle");
      await service.transitionFocusedTask(threadId,{actorIdentityId,expectedStates:[task.state],closeAdmission:{expiresAt:new Date(Date.now()+5000).toISOString()}});
    },
    async startConversationAgent(conversationId, identityId) {
      if (identityId !== agent.id) throw new Error("Unknown fixture agent");
      agentBindings.set(`${conversationId}:${identityId}`, "connected");
      attachedAgents.add(`${conversationId}:${identityId}`);
    },
    async autoStartConversationAgent(conversationId, identityId) {
      if (identityId !== agent.id) throw new Error("Unknown fixture agent");
      const key = `${conversationId}:${identityId}`;
      if (agentBindings.has(key)) return;
      agentBindings.set(key, "connected");
      attachedAgents.add(key);
    },
    async reconnectConversationAgent(conversationId, identityId) {
      if (identityId !== agent.id) throw new Error("Unknown fixture agent");
      attachedAgents.add(`${conversationId}:${identityId}`);
    },
    isAttached(conversationId, identityId) {
      return attachedAgents.has(`${conversationId}:${identityId}`);
    },
    agentWorkSnapshot(conversationId, identityId) {
      if (!attachedAgents.has(`${conversationId}:${identityId}`)) return undefined;
      const activity = conversationId === conversation.id && identityId === agent.id ? agentActivity : undefined;
      return {
        activeTurns: activity ? 1 : 0,
        queuedTurns: activity?.queuedTurns ?? 0,
        queuedTurnsExact: activity?.queuedTurnsExact ?? true,
      };
    },
    async replaceConversationAgent(conversationId, identityId) {
      if (identityId !== agent.id) throw new Error("Unknown fixture agent");
      agentBindings.set(`${conversationId}:${identityId}`, "connected");
      attachedAgents.add(`${conversationId}:${identityId}`);
    },
    async stopConversationAgent(conversationId, identityId) {
      if (identityId !== agent.id) throw new Error("Unknown fixture agent");
      agentBindings.set(`${conversationId}:${identityId}`, "paused");
      attachedAgents.delete(`${conversationId}:${identityId}`);
    },
    async startAllConversationAgents() {
      return [{ identityId: agent.id, outcome: "skipped", reason: "already_idle" }];
    },
    async stopAllConversationAgents() {
      agentBindings.set(`${conversation.id}:${agent.id}`, "paused");
      attachedAgents.delete(`${conversation.id}:${agent.id}`);
      return [{ identityId: agent.id, outcome: "stopped" }];
    },
    async cancelCurrentConversationAgent(conversationId, identityId) {
      if (conversationId !== conversation.id || identityId !== agent.id || !agentActivity) throw new Error("No active fixture turn");
      agentActivity = { ...agentActivity, phase: "canceling" };
    },
    async listConversationTurnFailures(conversationId) {
      if (!turnFailuresVisible || conversationId !== conversation.id) {
        return { protocolVersion: 25, conversationId, notices: [], diagnostics: [] };
      }
      return {
        protocolVersion: 25,
        conversationId,
        notices: [{
          participant: { identityId: agent.id, displayLabel: "Builder Agent" },
          triggerSequence: initialTrigger.sequence,
          failedAt: new Date(Date.parse("2026-09-18T13:00:00.000Z") + turnFailureGeneration).toISOString(),
        }],
        diagnostics: [{
          triggerSequence: initialTrigger.sequence,
          participant: { identityId: agent.id, displayLabel: "Builder Agent" },
          causeCategory: "runtime_request_timeout",
          failedAt: new Date(Date.parse("2026-09-18T13:00:00.000Z") + turnFailureGeneration).toISOString(),
          elapsedMs: 2_400,
          attemptCount: 2,
          deliveryOutcome: "delivered",
          remediation: { code: "retry_request", label: "Retry request" },
        }],
      };
    },
    activity(conversationId, identityId) {
      return conversationId === conversation.id && identityId === agent.id ? agentActivity : undefined;
    },
  },
  diagnosticReads: new LocalAgentDiagnosticReads({ client: conversationClient, store: privateStore }),
  sessionInspections: new LocalAgentSessionInspections({ client: conversationClient, store: privateStore, runtimes: fixtureRuntimes }),
  configuration: new LocalAgentHostConfiguration({
    client: conversationClient,
    store: privateStore,
    runtimes: fixtureRuntimes,
  }),
});
const agentCredentials = new AgentCredentialService({ client: conversationClient, store: credentialStore.agentCredentials });
const surfaceDirectory = await mkdtemp(join(tmpdir(), "crew-managed-"));
const terminalSessions = new TerminalSessions({ persistenceRoot: join(surfaceDirectory, "tmux") });
const terminalTools = new NativeTerminalTools(terminalSessions, resolveSurfaceScope);
const managedBrowsers = new BrowserSessions(join(surfaceDirectory, "profiles"));
async function resolveSurfaceScope(conversationId, identityId) {
  const metadata = await service.getConversationMetadata(conversationId);
  await agentCredentials.authorizeAdministrator(metadata.workspaceId, identityId);
  if (identityId !== human.id || !metadata.participants.some(p => p.id === identityId && p.status === "active")) throw new Error("Forbidden");
  return { workspaceId: metadata.workspaceId, conversationId, cwd: process.cwd() };
}
const localControl = await createLocalControlHttpServer({
  port: controlPort,
  selectLocalFolder: async () => "/tmp",
  allowedOrigins: [browserSessions.browserOrigin],
  browserSessions,
  terminalSessions, terminalTools,
  workSurfaces: { terminals: terminalSessions, browsers: managedBrowsers, resolveScope: resolveSurfaceScope,
    agents: new AgentWorkSurfaces({ credentials: agentCredentials, conversations: conversationClient, resolveScope: resolveSurfaceScope }) },
  async resolveTerminalScope(conversationId, identityId) {
    const metadata = await service.getConversationMetadata(conversationId);
    if (identityId !== human.id || !metadata.participants.some(participant => participant.id === human.id && participant.status === "active")) throw new Error("Forbidden");
    return { workspaceId: metadata.workspaceId, conversationId, cwd: process.cwd() };
  },
  routines: new RoutineService({ client: conversationClient, store: credentialStore.routines,
    background: { async check() {
      return routineReport ? { kind: "report", summary: routineReport, complete: false } : { kind: "quiet" };
    } },
    async startUnboundAgent(row) { await controlService.startConversationAgent(row.conversationId, row.agentIdentityId, row.ownerIdentityId); },
    agentStatus: controlService.routineAgentStatus.bind(controlService), createMessage: service.createMessage.bind(service) }),
  agentCredentials,
  agentThreads: new AgentThreadCreates({ credentials: agentCredentials, conversations: conversationClient,
    async canCreateTarget(principalIdentityId, target) {
      await agentCredentials.authorizeAdministrator(target.workspaceId, principalIdentityId);
      return true;
    },
  }),
  // The real status-only inspection adapter, so capabilities advertise the bound listener.
  agentInspection: new AgentStatusInspection({
    authorization: new AgentInspectionAuthorization({
      credentials: agentCredentials, conversations: conversationClient,
      async canInspectTarget(principalIdentityId, target) {
        await agentCredentials.authorizeAdministrator(target.workspaceId, principalIdentityId);
        return true;
      },
    }),
    bindings: fixtureBindings,
    status: controlService,
  }),
  service: controlService,
});

const gateway = await createLocalWebServer({
  conversationsEndpoint: conversationServer.endpoint, conversationsServiceToken: serviceToken,
  authenticateBrowser: cookie => browserSessions.authenticate(cookie), controlEndpoint: localControl.endpoint,
  webDirectory: fileURLToPath(new URL("../", import.meta.url)),
  port: Number(process.env.MINU_TEST_GATEWAY_PORT ?? 58414),
});
const controlServer = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${fixturePort}`);
  if (url.pathname === "/native-terminal" && request.method === "POST" && process.env.MINU_TEST_MANAGED_SURFACES === "1") {
    // No arbitrary input, cwd, output or credential crosses this test-only route.
    const scope = { workspaceId: workspace.id, conversationId: alternateConversation.id, identityId: human.id };
    const caller = { scope, agentId: agent.id, agentName: "Builder", binding: "fixture", signal: AbortSignal.timeout(25000),
      authorize: async () => { await resolveSurfaceScope(scope.conversationId, scope.identityId); } };
    try {
      if (url.searchParams.has("claim")) {
        const value = await terminalTools.invoke(caller, { action: "claim" });
        response.writeHead(value.claimed ? 200 : 409).end();
        return;
      }
      if (url.searchParams.has("read")) {
        const value = await terminalTools.invoke(caller, { action: "read" });
        response.writeHead(value.output?.includes("Selected color: TEAL") ? 200 : value.error ? 403 : 202).end();
        return;
      }
      const result = await terminalTools.invoke(caller, { action: "open" });
      if (!result.opened) { response.writeHead(409).end(); return; }
      const sent = await terminalTools.invoke(caller, { action: "send", requestId: "choose",
        data: "printf '\\033[2J\\033[HShared terminal demo\\n\\nChoose %s: ' color; read color; printf 'Selected color: %s\\n' \"$color\"\n" });
      response.writeHead(sent.sent ? 200 : 409).end();
    } catch { response.writeHead(503).end(); }
    return;
  }
  if (url.pathname === "/steering-fixture") {
    if (request.method === "POST") {
      const action = url.searchParams.get("action");
      if (action === "enable") {
        controlConversationDirectory.deliveryOperation = service.deliveryOperation.bind(service);
        steeringFixtureToken = "browser-steering-turn-1";
        steeringFixtureCalls.length = 0;
        agentActivity = { phase: "running", triggerMessageId: initialTrigger.id, triggerSequence: initialTrigger.sequence,
          startedAt: new Date().toISOString(), queuedTurns: 0, queuedTurnsExact: true };
      } else if (action === "disable") {
        delete controlConversationDirectory.deliveryOperation;
        agentActivity = undefined;
      } else if (action === "turn") {
        steeringFixtureToken += "-next";
        if (agentActivity) agentActivity = { ...agentActivity, triggerSequence: agentActivity.triggerSequence + 1 };
      } else if (action === "admit") {
        const messages = await service.listMessages(conversation.id);
        const message = messages.find(message => message.id === url.searchParams.get("messageId"));
        if (!message || !await service.admitMessageContext(conversation.id, { messages: [{ messageId: message.id, revision: message.delivery?.revision ?? 1 }] })) {
          response.writeHead(409).end(); return;
        }
      } else { response.writeHead(400).end(); return; }
    } else if (request.method !== "GET") { response.writeHead(405).end(); return; }
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ workspaceId: workspace.id, conversationId: conversation.id, authorId: human.id,
      agentId: agent.id, calls: steeringFixtureCalls }));
    return;
  }
  if (request.method === "GET" && url.pathname === "/stream-metrics") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ active: activeEventStreams.size, opened: openedEventStreams, topics: [...activeEventStreams].map(({ ids }) => ids) }));
    return;
  }
  if (request.method === "POST" && url.pathname === "/routine-check") {
    routineReport = url.searchParams.get("reply");
    response.writeHead(204).end(); return;
  }
  if (request.method === "GET" && url.pathname === "/control-launch") {
    const identityId = url.searchParams.get("identityId")
      ?? (url.searchParams.get("actor") === "member" ? member.id : human.id);
    const identity = await service.getIdentity(identityId).catch(() => undefined);
    if (identity?.type !== "human") { response.writeHead(400).end(); return; }
    browserSessions.currentHumanIdentityId = identityId;
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ launchUrl: browserSessions.issueLaunchUrl(
      localControl.endpoint,
      url.searchParams.get("destination") ?? "/",
    ) }));
    return;
  }
  if (request.method === "POST" && url.pathname === "/agent-activity") {
    activityConversationId = url.searchParams.get("conversationId") ?? conversation.id;
    const phase = url.searchParams.get("phase") ?? "running";
    if (phase === "idle") {
      agentActivity = undefined;
    } else {
      agentActivity = {
        phase,
        triggerMessageId: initialTrigger.id,
        triggerSequence: initialTrigger.sequence,
        startedAt: new Date(Date.now() - 62_000).toISOString(),
        queuedTurns: Number(url.searchParams.get("queued") ?? 0),
        queuedTurnsExact: url.searchParams.get("exact") !== "false",
        ...(phase === "retrying" ? { retryAttempt: 2 } : {}),
      };
    }
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/peer-message") {
    const mention = url.searchParams.get("mention") === "true";
    const author = url.searchParams.get("author") === "human" ? human : agent;
    const count = Math.max(1, Math.min(50, Number(url.searchParams.get("count") ?? 1)));
    const targetConversation = url.searchParams.get("workspace") === "inactive"
      ? secondaryConversation
      : url.searchParams.get("conversation") === "alternate" ? alternateConversation : conversation;
    const created = [];
    for (let index = 0; index < count; index += 1) {
      const input = {
        participantId: author.id,
        body: `${url.searchParams.get("body") ?? "A new peer message."}${count > 1 ? ` ${index + 1}` : ""}`,
        ...(mention ? { to: [human.id] } : {}),
      };
      const idempotencyKey = url.searchParams.get("duplicate") === "true" ? `browser-duplicate-${Date.now()}-${index}` : undefined;
      created.push(await service.createMessage(targetConversation.id, input, idempotencyKey));
      if (idempotencyKey) await service.createMessage(targetConversation.id, input, idempotencyKey);
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ messages: created }));
    return;
  }
  if (request.method === "POST" && url.pathname === "/detach-agent") {
    attachedAgents.delete(`${conversation.id}:${agent.id}`);
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/member-participant") {
    const metadata = await service.getConversation(conversation.id);
    const participantIds = new Set(metadata.participants.map(({ id }) => id));
    if (url.searchParams.get("value") === "true") participantIds.add(member.id);
    else participantIds.delete(member.id);
    await service.updateConversationParticipants(conversation.id, {
      actorIdentityId: human.id,
      participantIds: [...participantIds],
      expectedRosterRevision: metadata.rosterRevision,
    });
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/turn-failures") {
    turnFailuresVisible = url.searchParams.get("value") !== "false";
    if (turnFailuresVisible) {
      turnFailureGeneration += 1;
    }
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/runtime-reachable") {
    runtimeReachable = url.searchParams.get("value") !== "false";
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/runtime-capabilities") {
    runtimeCapabilityMode = url.searchParams.get("mode") ?? "available";
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/hold-composition-reservation") {
    compositionReservationGate ??= new Promise(resolve => { releaseCompositionReservation = resolve; });
    response.writeHead(204).end(); return;
  }
  if (request.method === "POST" && url.pathname === "/release-composition-reservation") {
    releaseCompositionReservation?.(); compositionReservationGate = undefined; releaseCompositionReservation = undefined;
    response.writeHead(204).end(); return;
  }
  if (request.method === "POST" && url.pathname === "/fail-composition-config") {
    failCompositionConfig = true;
    response.writeHead(204).end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/hide-workspaces") {
    hideWorkspaces = url.searchParams.get("value") === "true";
    response.writeHead(204).end();
    return;
  }
  if (request.method !== "POST" || url.pathname !== "/disconnect") {
    response.writeHead(404).end();
    return;
  }
  await conversationServer.close();
  const disconnectedConversation = url.searchParams.get("workspace") === "inactive" ? secondaryConversation : conversation;
  if (url.searchParams.get("createMessage") !== "false") {
    await service.createMessage(disconnectedConversation.id, {
      participantId: url.searchParams.get("workspace") === "inactive" ? agent.id : human.id,
      body: "Message created while the browser was offline.",
    });
  }
  response.writeHead(202).end();
  setTimeout(async () => {
    conversationServer = await createConversationHttpServer({ service, port: conversationsPort, serviceToken });
  }, 2_000);
});
controlServer.listen(fixturePort, "127.0.0.1");

console.log(JSON.stringify({ workspaceId: workspace.id, conversationId: conversation.id }));

const close = async () => {
  await gateway.close();
  await conversationServer.close().catch(() => undefined);
  for (const session of terminalSessions.list({ identityId: human.id, workspaceId: workspace.id, conversationId: conversation.id })) terminalSessions.stop({ identityId: human.id, workspaceId: workspace.id, conversationId: conversation.id }, session.id);
  terminalTools.close();
  await terminalSessions.close();
  await managedBrowsers.close();
  await rm(surfaceDirectory, { recursive: true, force: true });
  await localControl.close().catch(() => undefined);
  await privateStore.close().catch(() => undefined);
  await credentialStore.close().catch(() => undefined);
  controlServer.close();
  await rm(imageDirectory, { recursive: true, force: true });
  await rm(credentialDirectory, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
await new Promise(() => {});
