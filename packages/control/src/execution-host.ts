import {
  localExecutionHost, runtimeForBinding,
  type AgentRuntimePort, type ExecutionHostPort, type ExecutionTarget,
} from "@minu/channels-relay";
import type { LocalAgentRuntimeOptions, LocalReasoningLevel } from "./contracts.ts";
import type { LocalControlRuntimePort } from "./server.ts";
import type { NativeHostToolDefinition } from "./native-conversation-tools.ts";
import type { RecordedOperation } from "./diagnostics-recorder.ts";
import { LocalConfigurationRequestError } from "./configuration.ts";

export interface ManagedRuntimeStartConfig {
  cwd: string;
  /** Replace the Runtime's default prompt; used only for isolated handoff summarization. */
  systemPrompt?: string;
  appendSystemPrompt?: string;
  model?: { provider: string; id: string };
  reasoningLevel?: LocalReasoningLevel;
  skillIds?: string[];
  hostTools?: NativeHostToolDefinition[];
}

export interface ManagedRuntimeSession {
  id: string;
  ownerId?: string;
}

/** Private Runtime lifecycle evidence; never expose through diagnostics/model input. */
export interface ManagedRuntimeSuspendReceipt {
  sessionId: string;
  ownerId: string;
  generation: string;
  receiptId: string;
}

export interface LocalManagedRuntimePort extends LocalControlRuntimePort, Partial<Omit<AgentRuntimePort, "status">> {
  start?(config: ManagedRuntimeStartConfig): Promise<ManagedRuntimeSession>;
  startManaged?(config: ManagedRuntimeStartConfig, ownerId: string): Promise<ManagedRuntimeSession & { ownerId: string }>;
  suspend?(managedSessionId: string, ownerId: string): Promise<void | ManagedRuntimeSuspendReceipt>;
  confirmIdleSuspend?(managedSessionId: string, ownerId: string, receipt: ManagedRuntimeSuspendReceipt): Promise<void>;
  forceStopManaged?(managedSessionId: string, ownerId: string): Promise<void>;
  destroy?(managedSessionId: string, ownerId: string): Promise<void>;
  configureHostTools?(managedSessionId: string, ownerId: string, target: { origin: string; token: string } | undefined): Promise<void>;
  readonly hostToolCapabilities?: { unboundedWait: boolean; maxCallMs?: number };
  capabilities?(config?: { cwd?: string }): Promise<{
    models: Array<Omit<LocalAgentRuntimeOptions["models"][number], "enabled">>;
    reasoningLevels: LocalAgentRuntimeOptions["reasoningLevels"];
    skills: LocalAgentRuntimeOptions["skills"];
    defaultModel?: LocalAgentRuntimeOptions["defaultModel"];
    defaultReasoningLevel?: LocalAgentRuntimeOptions["defaultReasoningLevel"];
  }>;
  stop?(sessionId: string): Promise<void>;
}

/** Control owns launch, lifecycle and private configuration. Relay only needs turn operations.
 * Resolve an existing session by its private binding, never by public participant identity. */
export interface ExecutionHost {
  readonly available: boolean;
  readonly relay: ExecutionHostPort;
  forLaunch(adapter: string): LaunchRuntime | undefined;
  forBinding(target: ExecutionTarget): LocalManagedRuntimePort | undefined;
}

export type LaunchRuntime = AgentRuntimePort & LocalManagedRuntimePort & Required<Pick<LocalManagedRuntimePort, "start">>;

export function createServerExecutionHost(runtimes: Readonly<Record<string, LocalManagedRuntimePort>>): ExecutionHost {
  const installed = localExecutionHost(runtimes);
  return {
    get available() { return Object.values(runtimes).some(launchableRuntime); },
    forLaunch(adapter) {
      const runtime = installed.runtime(adapter);
      return launchableRuntime(runtime) ? runtime : undefined;
    },
    forBinding: target => runtimeForBinding(installed, target),
    relay: {
      runtime(adapter) {
        const runtime = installed.runtime(adapter);
        return executableRuntime(runtime) ? runtime : undefined;
      },
    },
  };
}

function executableRuntime(runtime: LocalManagedRuntimePort | undefined): runtime is AgentRuntimePort & LocalManagedRuntimePort {
  return Boolean(runtime
    && typeof runtime.status === "function"
    && typeof runtime.send === "function"
    && typeof runtime.messages === "function");
}

export function launchableRuntime(runtime: LocalManagedRuntimePort | undefined): runtime is LaunchRuntime {
  return executableRuntime(runtime) && typeof runtime.start === "function";
}

export async function startRuntimeSession(
  runtime: LocalManagedRuntimePort & Required<Pick<LocalManagedRuntimePort, "start">>,
  config: ManagedRuntimeStartConfig,
  ownerId: string,
  observation?: RecordedOperation,
): Promise<{ session: ManagedRuntimeSession; runtimeOwnerId?: string }> {
  if (!ownerId.trim()) throw new Error("Runtime owner scope must not be empty");
  try {
    if (runtime.startManaged) {
      const session = await runtime.startManaged(config, ownerId);
      if (!session.id.trim() || session.ownerId !== ownerId) {
        throw new Error("Runtime returned a managed session outside its requested owner scope");
      }
      return { session, runtimeOwnerId: ownerId };
    }
    return { session: await runtime.start(config) };
  } catch (error) {
    // Runtime is loaded dynamically. Only project its fixed codes, never the native error text.
    if (error instanceof Error && error.name === "ClaudeCodeSkillSelectionError" && "code" in error
      && (error.code === "claude_skills_unavailable" || error.code === "claude_skill_discovery_failed")) {
      observation?.event("launch_requested", "failed", { reasonCode: error.code });
      throw new LocalConfigurationRequestError(error.code === "claude_skills_unavailable"
        ? "Claude Code did not report one or more selected skills. Review the agent’s Skills before starting a new session."
        : "Claude Code skill discovery failed. Retry discovery before starting a new session.", 409, "unavailable");
    }
    throw error;
  }
}
