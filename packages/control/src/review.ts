import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import {
  ConversationClient,
  ConversationService,
  FilesystemAttachmentContentStore,
  createConversationHttpServer,
  InMemoryConversationStorage,
  type ConversationHttpServer,
} from "@minu/channels-core";
import {
  ConversationRuntimeRelay,
  type AgentRuntimePort,
  type RuntimePortMessage,
} from "@minu/channels-relay";
import {
  DrizzleLibSqlRelayStorage,
  localRelayLibSqlUrl,
} from "@minu/channels-relay-storage-drizzle";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { LocalManagedRuntimePort } from "./agent-host.ts";
import { createLocalControlDaemon, type LocalControlDaemon } from "./daemon.ts";
import { DEFAULT_CHANNELS_PORT, DEFAULT_CONTROL_PORT, DEFAULT_WEB_PORT, localConversationsUrl } from "./local-host.ts";
import type { LocalControlAuditEvent } from "./session.ts";

class SimulatedReviewRuntime implements AgentRuntimePort {
  private readonly transcript: RuntimePortMessage[] = [];
  private working = false;

  async send(sessionId: string, input: string): Promise<void> {
    if (sessionId !== "review-builder-session") throw new Error("Unknown review session");
    this.working = true;
    try {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
      const trigger = input.split("\n")
        .find((line) => line.includes("← TRIGGER"))
        ?.replace(/^[^:]+:\s*/, "")
        .replace(/\s*← TRIGGER$/, "")
        .trim();
      const summary = (trigger && trigger.length > 160 ? `${trigger.slice(0, 157)}…` : trigger)
        ?.replace(/[.!?]+$/, "")
        .replaceAll("@", "＠");
      this.transcript.push(
        { role: "user", content: input },
        {
          role: "assistant",
          content: `[Simulated review agent] I received${summary ? ` “${summary}”` : " your message"}. This confirms mention routing, Relay delivery, and response posting are working. Live Pi execution is not enabled in review mode.`,
        },
      );
    } finally {
      this.working = false;
    }
  }

  async status(sessionId: string): Promise<"idle" | "working" | "offline"> {
    if (sessionId !== "review-builder-session") return "offline";
    return this.working ? "working" : "idle";
  }

  async sessionCapabilities() {
    return {
      version: 1 as const,
      safeActivityEvents: false,
      interrupt: false,
      reconnectExisting: true,
      interactiveAttach: false,
      openDiagnostic: true,
      liveSkillVerification: false,
    };
  }

  async openDiagnostic(): Promise<void> {}

  async messages(sessionId: string): Promise<RuntimePortMessage[]> {
    return sessionId === "review-builder-session" ? this.transcript.map((message) => ({ ...message })) : [];
  }
}

export interface LocalReviewManagedRuntime {
  adapter: string;
  runtime: LocalManagedRuntimePort;
  personaPrompt: string;
}

export interface LocalReviewAppOptions {
  conversationsPort?: number;
  controlPort?: number;
  webUrl?: string;
  workspaceRoot?: string;
  managedRuntime?: LocalReviewManagedRuntime;
  onAudit?(event: LocalControlAuditEvent): void;
}

export interface LocalReviewApp {
  conversationsEndpoint: string;
  conversationsServiceToken: string;
  controlEndpoint: string;
  workspaceId: string;
  conversationId: string;
  humanIdentityId: string;
  issueBrowserLaunchUrl(): string;
  authenticateBrowser(cookieHeader: string | undefined): { identityId: string } | undefined;
  close(): Promise<void>;
}

export async function createLocalReviewApp(
  options: LocalReviewAppOptions = {},
): Promise<LocalReviewApp> {
  const directory = await mkdtemp(join(tmpdir(), "minu-channels-review-"));
  const relayDatabasePath = join(directory, "relay.db");
  let conversationsServer: ConversationHttpServer | undefined;
  let controlDaemon: LocalControlDaemon | undefined;
  let relay: ConversationRuntimeRelay | undefined;
  try {
    conversationsServer = await createConversationHttpServer({
      port: options.conversationsPort ?? DEFAULT_CHANNELS_PORT,
      service: new ConversationService(new InMemoryConversationStorage(), new FilesystemAttachmentContentStore(join(directory, "attachments"))),
    });
    const client = new ConversationClient(conversationsServer.endpoint, { serviceToken: conversationsServer.serviceToken });
    const [human, builder, reviewer] = await Promise.all([
      client.createIdentity({
        type: "human",
        displayName: "You",
        publicProfile: "Coordinates work and reviews agent output.",
      }),
      client.createIdentity({
        type: "agent",
        displayName: "Builder Agent",
        publicProfile: "Implementation-focused coding agent.",
      }),
      client.createIdentity({
        type: "agent",
        displayName: "Reviewer Agent",
        publicProfile: "Independent correctness and security reviewer.",
      }),
    ]);
    const workspace = await client.createWorkspace({
      slug: "review-workspace",
      name: "MinuCrew Review",
      description: "Disposable seeded Workspace for reviewing the local application.",
    });
    await Promise.all([
      client.addWorkspaceMember(workspace.id, {
        identityId: human.id,
        mentionHandle: "you",
        accessRole: "owner",
        roleLabel: "coordinator",
        profileOverride: "Sets priorities and approves consequential decisions.",
      }),
      client.addWorkspaceMember(workspace.id, {
        identityId: builder.id,
        mentionHandle: "builder",
        roleLabel: "builder",
        profileOverride: "Implements scoped work and reports concrete results.",
      }),
      client.addWorkspaceMember(workspace.id, {
        identityId: reviewer.id,
        mentionHandle: "reviewer",
        roleLabel: "reviewer",
        profileOverride: "Reviews correctness, security, regressions, and missing tests.",
      }),
    ]);
    const conversation = await client.createConversation({
      workspaceId: workspace.id,
      name: "product-review",
      participantIds: [human.id, builder.id, reviewer.id],
    });
    await client.postMessage(conversation.id, {
      participantId: human.id,
      to: [builder.id],
      body: "@builder Please prepare the first implementation pass and hand it to @reviewer.",
    });
    await client.postMessage(conversation.id, {
      participantId: builder.id,
      to: [human.id, reviewer.id],
      body: "Review mode is ready. Send @builder a message to test the simulated Relay response. Unaddressed messages remain shared context and do not wake agents.",
    });
    await client.postMessage(conversation.id, {
      participantId: reviewer.id,
      to: [human.id],
      body: "I’ll independently review the result and report concrete findings here.",
    });

    const timestamp = new Date().toISOString();
    const store = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(relayDatabasePath) });
    try {
      await store.putWorkspaceConfig({
        workspaceId: workspace.id,
        rootUri: pathToFileURL(resolve(options.workspaceRoot ?? process.cwd())).href,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      await store.putAgentConfig({
        id: "review-builder-config",
        workspaceId: workspace.id,
        agentIdentityId: builder.id,
        personaRef: options.managedRuntime ? undefined : "review-mode:builder",
        personaPrompt: options.managedRuntime?.personaPrompt,
        runtimeAdapter: options.managedRuntime?.adapter,
        status: "active",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (!options.managedRuntime) {
        await store.putBinding({
          id: "review-builder-binding",
          workspaceAgentConfigId: "review-builder-config",
          workspaceId: workspace.id,
          conversationId: conversation.id,
          agentIdentityId: builder.id,
          runtimeAdapter: "review-mode",
          runtimeSessionId: "review-builder-session",
          generation: 1,
          state: "connected",
          wakePolicy: "mentions",
          lastVerifiedAt: timestamp,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
      }
    } finally {
      await store.close();
    }

    const simulatedRuntime = options.managedRuntime ? undefined : new SimulatedReviewRuntime();
    const runtime = options.managedRuntime?.runtime ?? simulatedRuntime!;
    const runtimeAdapter = options.managedRuntime?.adapter ?? "review-mode";
    controlDaemon = await createLocalControlDaemon({
      currentHumanIdentityId: human.id,
      conversationsEndpoint: conversationsServer.endpoint,
      conversationsServiceToken: conversationsServer.serviceToken,
      withConversationMessageAdmission: conversationsServer.service.withConversationMessageAdmission.bind(conversationsServer.service),
      createMessage: conversationsServer.service.createMessage.bind(conversationsServer.service),
      relayDatabasePath,
      webUrl: options.webUrl ?? localConversationsUrl(DEFAULT_WEB_PORT),
      port: options.controlPort ?? DEFAULT_CONTROL_PORT,
      runtimes: { [runtimeAdapter]: runtime },
      stopStartedSessionsOnClose: Boolean(options.managedRuntime),
      onAudit: options.onAudit,
    });
    if (!options.managedRuntime) {
      relay = new ConversationRuntimeRelay({
        client,
        conversationId: conversation.id,
        bindings: [{
          participantId: builder.id,
          sessionId: "review-builder-session",
          runtime: simulatedRuntime!,
          wakePolicy: "mentions",
        }],
      });
      await relay.start();
      await relay.waitForIdle();
    }

    let closed = false;
    return {
      conversationsEndpoint: conversationsServer.endpoint,
      conversationsServiceToken: conversationsServer.serviceToken,
      controlEndpoint: controlDaemon.endpoint,
      workspaceId: workspace.id,
      conversationId: conversation.id,
      humanIdentityId: human.id,
      issueBrowserLaunchUrl: () => controlDaemon!.issueBrowserLaunchUrl(
        conversationBrowserPath(workspace.id, conversation.id),
      ),
      authenticateBrowser: (cookieHeader) => controlDaemon!.authenticateBrowser(cookieHeader),
      async close() {
        if (closed) return;
        closed = true;
        await relay?.stop().catch(() => undefined);
        await Promise.allSettled([controlDaemon!.close(), conversationsServer!.close()]);
        await rm(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await relay?.stop().catch(() => undefined);
    await Promise.allSettled([controlDaemon?.close(), conversationsServer?.close()]);
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
