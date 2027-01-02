import { NativeTerminalTools } from "./native-terminal-tools.ts";
import { BrowserSessions } from "./browser-sessions.ts";
import { AgentWorkSurfaces } from "./agent-work-surfaces.ts";
import { deleteConversationSessions, retryConversationDeletions } from "./conversation-deletion.ts";
import { AgentRoutines, delegatedRoutineName } from "./agent-routines.ts";
import { AgentThreadCreates } from "./agent-threads.ts";
import type { ConversationService } from "@minu/channels-core";
import { ConversationClient } from "@minu/channels-core/client";
import {
  DrizzleLibSqlRelayStorage,
  localRelayLibSqlUrl,
} from "@minu/channels-relay-storage-drizzle";
import { chmod, mkdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { DiagnosticRecorder } from "./diagnostics-recorder.ts";
import { LocalDeliveryReads } from "./delivery-reads.ts";
import { LocalAgentDiagnosticReads } from "./agent-diagnostic-reads.ts";
import { LocalAgentSessionInspections } from "./agent-session-inspection.ts";
import {
  LocalAgentHost,
  type LocalAgentHostDiagnosticEvent,
  type LocalAgentHostWorkSnapshot,
  type LocalManagedRuntimePort,
} from "./agent-host.ts";
import { LocalAgentHostConfiguration, LocalConfigurationRequestError } from "./configuration.ts";
import { DEFAULT_CHANNELS_PORT, DEFAULT_WEB_PORT, localConversationsUrl } from "./local-host.ts";
import { resolveConversationsDataDirectory } from "./local-paths.ts";
import {
  createLocalControlHttpServer,
  LocalControlService,
  type LocalControlHttpServer,
} from "./server.ts";
import {
  LocalControlBrowserSessions,
  type LocalControlAuditEvent,
} from "./session.ts";
import { loadBrowserSessionKey } from "./session-key.ts";
import { RoutineService } from "./routines.ts";
import { AgentCredentialService } from "./agent-credentials.ts";
import { AgentInspectionAuthorization } from "./agent-inspection-authorization.ts";
import { AgentConversationAuthorization } from "./agent-conversation-authorization.ts";
import { AgentMessageReads } from "./agent-messages.ts";
import { AgentStatusInspection } from "./agent-inspection-status.ts";
import { TerminalSessions, TerminalSessionError } from "./terminal-sessions.ts";

export interface LocalControlDaemonOptions {
  currentHumanIdentityId: string;
  isInteractiveRequest?(conversationId: string, identityId: string, ids: readonly string[]): Promise<boolean>;
  conversationsEndpoint?: string;
  conversationsServiceToken?: string;
  /** Available only when the Conversation service is owned by this process. */
  withConversationMessageAdmission?<T>(conversationId: string, operation: () => Promise<T>): Promise<T>;
  createMessage?: ConversationService["createMessage"];
  relayDatabasePath?: string;
  relayMigrationsFolder?: string;
  /** Optional diagnostics never shares the authoritative Relay file or gates startup. */
  recordAgentDiagnostics?: boolean;
  webUrl?: string;
  host?: "127.0.0.1" | "::1";
  port?: number;
  runtimes?: Readonly<Record<string, LocalManagedRuntimePort>>;
  statusTimeoutMs?: number;
  /** Authored Skill sending is enabled by default; false explicitly disables publication. */
  authoredSkillPublicationEnabled?: boolean;
  stopStartedSessionsOnClose?: boolean;
  /** Replace stale offline managed sessions during startup for a local product owner. */
  autoResumeOfflineAgents?: boolean;
  launchCodeTtlMs?: number;
  sessionTtlMs?: number;
  /** Only the persistent product opts in; review daemons remain ephemeral. */
  sessionKeyPath?: string;
  now?: () => Date;
  onAudit?(event: LocalControlAuditEvent): void;
  onDiagnostic?(event: LocalAgentHostDiagnosticEvent): void;
}

export interface LocalControlDaemon {
  deleteConversationData(conversationIds: string[]): Promise<void>;
  endpoint: string;
  issueBrowserLaunchUrl(destinationPath?: string): string;
  authenticateBrowser(cookieHeader: string | undefined): { identityId: string; renewalCookie?: string } | undefined;
  workSnapshot(): LocalAgentHostWorkSnapshot;
  /** Process-local health only; no unauthenticated HTTP diagnostic surface. */
  diagnosticsStatus(): { available: boolean; recordingGap: boolean };
  waitForQuiesced(): Promise<LocalAgentHostWorkSnapshot>;
  close(): Promise<void>;
}

export function defaultRelayDatabasePath(): string {
  return join(resolveConversationsDataDirectory(), "relay.db");
}

export async function createLocalControlDaemon(
  options: LocalControlDaemonOptions,
): Promise<LocalControlDaemon> {
  const usesDefaultDatabase = options.relayDatabasePath === undefined;
  const databasePath = resolve(options.relayDatabasePath ?? defaultRelayDatabasePath());
  await mkdir(dirname(databasePath), { recursive: true, mode: 0o700 });
  if (usesDefaultDatabase) await chmod(dirname(databasePath), 0o700);
  const store = await DrizzleLibSqlRelayStorage.open({
    url: localRelayLibSqlUrl(databasePath),
    migrationsFolder: options.relayMigrationsFolder,
  });
  let server: LocalControlHttpServer | undefined;
  let agentHost: LocalAgentHost | undefined;
  let diagnostics: DiagnosticRecorder | undefined;
  const terminalSessions = new TerminalSessions({ persistenceRoot: join(dirname(databasePath), "work-surfaces", "terminals") });
  const managedBrowsers = new BrowserSessions(join(dirname(databasePath), "work-surfaces", "browser-profiles"));
  let deletionCleanupTimer: ReturnType<typeof setInterval> | undefined;
  let initialCleanupTimer: ReturnType<typeof setTimeout> | undefined;
  let deletionCleanupTask: Promise<unknown> | undefined;
  try {
    for (const path of [databasePath, `${databasePath}-wal`, `${databasePath}-shm`]) {
      await chmod(path, 0o600).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    const browserSessions = new LocalControlBrowserSessions({
      browserUrl: options.webUrl ?? localConversationsUrl(DEFAULT_WEB_PORT),
      currentHumanIdentityId: options.currentHumanIdentityId,
      launchCodeTtlMs: options.launchCodeTtlMs,
      sessionTtlMs: options.sessionTtlMs,
      sessionKey: options.sessionKeyPath ? await loadBrowserSessionKey(options.sessionKeyPath) : undefined,
      now: options.now,
      onAudit: options.onAudit,
    });
    const client = new ConversationClient(options.conversationsEndpoint ?? `http://127.0.0.1:${DEFAULT_CHANNELS_PORT}`, {
      serviceToken: options.conversationsServiceToken,
    });
    if (options.recordAgentDiagnostics !== false) {
      try {
        const journalName = basename(databasePath) === "relay.db" ? "agent-diagnostics.db" : `${basename(databasePath)}.agent-diagnostics.db`;
        diagnostics = new DiagnosticRecorder({ path: join(dirname(databasePath), journalName), now: options.now });
      } catch { /* Optional diagnostics cannot fail startup. */ }
    }
    const configuration = new LocalAgentHostConfiguration({
      client,
      store,
      runtimes: options.runtimes ?? {},
      now: options.now,
      onAudit: options.onAudit,
    });
    const terminalTools = options.isInteractiveRequest ? new NativeTerminalTools(terminalSessions,
      (id, humanId) => configuration.resolveConversationWorkingDirectory(id, humanId)) : undefined;
    agentHost = new LocalAgentHost({
      nativeTerminals: terminalTools && options.isInteractiveRequest ? {
        tools: terminalTools, humanId: options.currentHumanIdentityId, isInteractiveRequest: options.isInteractiveRequest,
        resolveScope: (id, humanId) => configuration.resolveConversationResourceScope(id, humanId),
      } : undefined,
      client,
      store,
      runtimes: options.runtimes ?? {},
      diagnostics,
      now: options.now,
      stopStartedSessionsOnClose: options.stopStartedSessionsOnClose,
      autoResumeOfflineAgents: options.autoResumeOfflineAgents,
      onAudit: options.onAudit,
      onDiagnostic: options.onDiagnostic,
    });
    await agentHost.restore();
    const sessionInspections = new LocalAgentSessionInspections({ terminalTools: !!terminalTools, client, store, runtimes: options.runtimes ?? {}, now: options.now });
    const service = new LocalControlService({
      conversations: client,
      withConversationMessageAdmission: options.withConversationMessageAdmission,
      bindings: store,
      routineConversationIds: store.routines.conversationIds.bind(store.routines),
      runtimes: options.runtimes ?? {},
      lifecycle: agentHost,
      fenceConversationDeletion(ids) {
        let releaseTerminals: (() => void) | undefined;
        try {
          releaseTerminals = terminalSessions.fenceConversationDeletion(ids);
          const releaseBrowsers = managedBrowsers.fenceConversationDeletion(ids);
          return () => { releaseBrowsers(); releaseTerminals!(); };
        }
        catch (error) {
          releaseTerminals?.();
          if (error instanceof TerminalSessionError) throw new LocalConfigurationRequestError(error.message, 409, "unavailable");
          throw error;
        }
      },
      diagnosticReads: new LocalAgentDiagnosticReads({ client, store, reader: diagnostics, now: options.now, sessionInspections }),
      sessionInspections,
      deliveryReads: new LocalDeliveryReads({ client, store, reader: diagnostics, now: options.now }),
      configuration,
      statusTimeoutMs: options.statusTimeoutMs,
      authoredSkillPublicationEnabled: options.authoredSkillPublicationEnabled ?? true,
    });
    const stopRoutines = new AbortController();
    const routineClient = new ConversationClient(client.endpoint, {
      serviceToken: options.conversationsServiceToken,
      transport: (path, init) => fetch(client.endpoint + path, {
        ...init, signal: AbortSignal.any([stopRoutines.signal, AbortSignal.timeout(5_000)]),
      }),
    });
    await store.routines.recoverRunning();
    const routines = new RoutineService({
      client: routineClient, store: store.routines, now: options.now,
      agentStatus: service.routineAgentStatus.bind(service),
      // A null expected binding prevents a racing Stop or manual start from being overridden.
      startUnboundAgent: row => agentHost!.startConversationAgent(row.conversationId, row.agentIdentityId, row.ownerIdentityId, "with_context", null),
      resolveTurnTimeoutMs: async id => (await store.getWorkspaceConfig(id))?.turnTimeoutMs,
      // Remote-only control daemons cannot atomically recheck publication under the message lock.
      background: options.createMessage ? { check: agentHost.checkRoutine.bind(agentHost) } : undefined,
      delegatedName: async row => delegatedRoutineName(row, await store.agentCredentials.get(row.delegation!.credentialId),
        options.now?.().getTime() ?? Date.now()),
      // The standalone control CLI only has HTTP access to Conversations.
      createMessage: options.createMessage ?? (async (id, input, idempotencyKey, admit) => {
        await admit?.();
        return routineClient.postMessage(id, input, { idempotencyKey });
      }),
    });
    const agentCredentials = new AgentCredentialService({ client, store: store.agentCredentials, now: options.now });
    const authorization = new AgentInspectionAuthorization({
      credentials: agentCredentials, conversations: client, now: options.now,
      async canInspectTarget(principalIdentityId, target) {
        // Current resource policy is active Workspace human owner/admin inspection entitlement,
        // including nonparticipants. Scope/parent checks remain in B3; no separate thread ACL exists.
        await agentCredentials.authorizeAdministrator(target.workspaceId, principalIdentityId);
        return true;
      },
    });
    const resolveSurfaceScope = async (id: string, identity: string) => {
      const scope = await configuration.resolveConversationResourceScope(id, identity);
      if (!scope.executionAllowed) throw new TerminalSessionError("Conversation deletion is in progress", 409);
      return scope;
    };
    server = await createLocalControlHttpServer({
      service,
      host: options.host,
      port: options.port,
      allowedOrigins: [browserSessions.browserOrigin],
      browserSessions,
      workSurfaces: { terminals: terminalSessions, browsers: managedBrowsers,
        resolveDirectory: (id, identity) => configuration.resolveConversationWorkingDirectory(id, identity),
        resolveScope: resolveSurfaceScope,
        agents: new AgentWorkSurfaces({ credentials: agentCredentials, conversations: client,
          resolveScope: resolveSurfaceScope }) },
      terminalSessions, terminalTools,
      resolveTerminalScope: (conversationId, identityId) => configuration.resolveConversationResourceScope(conversationId, identityId),
      resolveTerminalDirectory: (conversationId, identityId) => configuration.resolveConversationWorkingDirectory(conversationId, identityId),
      routines,
      agentCredentials,
      agentRoutines: new AgentRoutines({ credentials: agentCredentials, conversations: routineClient, routines }),
      agentThreads: new AgentThreadCreates({ credentials: agentCredentials, conversations: client,
        async canCreateTarget(principalIdentityId, target) {
          // Explicit local owner/admin resource entitlement; active parent participation is also required.
          await agentCredentials.authorizeAdministrator(target.workspaceId, principalIdentityId);
          return true;
        },
      }),
      agentInspection: new AgentStatusInspection({ authorization, bindings: store, status: service, now: options.now }),
      agentMessages: new AgentMessageReads({ conversations: client, authorization: new AgentConversationAuthorization({
        credentials: agentCredentials, conversations: client, now: options.now, capability: "conversation.read",
        async canAccessTarget(principalIdentityId, target) {
          // Local owner/admin content entitlement is explicit and independent of status permission.
          // Current local threads have no separate ACL. A future restricted-resource policy must narrow this port.
          await agentCredentials.authorizeAdministrator(target.workspaceId, principalIdentityId);
          return true;
        },
      }) }),
    });
    const cleanup = () => {
      if (!deletionCleanupTask) deletionCleanupTask = retryConversationDeletions(client)
        .catch(() => undefined).finally(() => { deletionCleanupTask = undefined; });
      return deletionCleanupTask;
    };
    deletionCleanupTimer = setInterval(() => { void cleanup(); }, 60_000);
    deletionCleanupTimer.unref();
    initialCleanupTimer = setTimeout(() => { void cleanup(); }, 0);
    initialCleanupTimer.unref();
    // Run immediately on restart. A slow tick must never overlap another one on this daemon.
    let routineTask: Promise<void> | undefined;
    const pollRoutines = () => {
      routineTask ??= routines.tick(stopRoutines.signal).then(failures => {
        if (failures && !stopRoutines.signal.aborted) console.warn(`Could not process ${failures} routine occurrences. Check run history.`);
      }).catch(() => {
        if (!stopRoutines.signal.aborted) console.warn("Routine schedule check failed. Retrying on the next pass.");
      }).finally(() => { routineTask = undefined; });
    };
    const routineTimer = setInterval(pollRoutines, 15_000);
    routineTimer.unref();
    pollRoutines();
    return {
      deleteConversationData: async ids => {
        terminalSessions.purgeConversations(ids);
        await managedBrowsers.purgeConversations(ids);
        await deleteConversationSessions(store, options.runtimes ?? {}, ids);
        routines.invalidatePendingCreations();
        await store.purgeConversationData(ids);
      },
      endpoint: server.endpoint,
      issueBrowserLaunchUrl: (destinationPath) =>
        browserSessions.issueLaunchUrl(server!.endpoint, destinationPath),
      authenticateBrowser: (cookieHeader) => browserSessions.authenticate(cookieHeader),
      workSnapshot: () => agentHost!.workSnapshot(),
      diagnosticsStatus: () => ({ available: diagnostics?.available ?? false, recordingGap: diagnostics?.recordingGap ?? true }),
      async waitForQuiesced() {
        clearInterval(routineTimer);
        stopRoutines.abort();
        await routineTask;
        await routines.close();
        return agentHost!.waitForQuiesced();
      },
      async close() {
        clearInterval(routineTimer);
        stopRoutines.abort();
        clearInterval(deletionCleanupTimer);
        clearTimeout(initialCleanupTimer);
        await Promise.all([deletionCleanupTask, routineTask, routines.close()]);
        try {
          await managedBrowsers.close();
          await terminalSessions.close();
          await server!.close();
          await agentHost!.close();
        } finally {
          await diagnostics?.close().catch(() => undefined);
        }
        await store.close();
      },
    };
  } catch (error) {
    await managedBrowsers.close().catch(() => undefined);
    await terminalSessions.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
    await agentHost?.close().catch(() => undefined);
    await diagnostics?.close().catch(() => undefined);
    await store.close();
    throw error;
  }
}
