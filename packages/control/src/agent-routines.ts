import type { ConversationClient } from "@minu/channels-core/client";
import type { AgentCredentialRecord, RoutineRecord } from "@minu/channels-relay-storage-drizzle";
import { AgentCredentialError, credentialExternalAgent, type AgentCredentialService } from "./agent-credentials.ts";
import { LocalConfigurationRequestError } from "./configuration.ts";
import { routineInputs, routinePaths, routineResponseBytes, routineResults } from "./routine-contract.ts";
import type { RoutineService } from "./routines.ts";

type Operation = keyof typeof routinePaths;
export function routineOperation(path: string) {
  return (Object.keys(routinePaths) as Operation[]).find(key => routinePaths[key] === path);
}

function parseRequest(operation: Operation, raw: unknown) {
  switch (operation) {
    case "list": return { operation, input: routineInputs.list.parse(raw) } as const;
    case "runs": return { operation, input: routineInputs.runs.parse(raw) } as const;
    case "create": return { operation, input: routineInputs.create.parse(raw) } as const;
    case "change": return { operation, input: routineInputs.change.parse(raw) } as const;
  }
}

function denied(): never { throw new AgentCredentialError(404, "target_unavailable"); }
function unavailable(): never { throw new AgentCredentialError(503, "routines_unavailable"); }
function granted(record: AgentCredentialRecord, conversationId: string, capability: "routine.read" | "routine.create" | "routine.manage") {
  const grants = record.scope.mode === "locked" ? [record.scope] : record.scope.grants;
  return record.capabilities.includes(capability) && grants.some(grant => grant.conversationId === conversationId);
}

// Scheduled work follows the current integration grant, never a stored bearer secret.
export function delegatedRoutineName(row: RoutineRecord, record: AgentCredentialRecord | undefined, now: number) {
  const grant = row.delegation;
  if (!grant || !record || record.id !== grant.credentialId || record.revokedAt || !(Date.parse(record.expiresAt) > now)
    || record.workspaceId !== row.workspaceId || record.principalIdentityId !== row.ownerIdentityId
    || !granted(record, row.conversationId, grant.capability)) return;
  return credentialExternalAgent(record).displayName;
}

export class AgentRoutines {
  private active = 0;
  constructor(private readonly options: {
    credentials: Pick<AgentCredentialService, "authenticate" | "authorizeAdministrator">;
    conversations: Pick<ConversationClient, "getConversation">;
    routines: RoutineService;
  }) {}

  async handle(operation: Operation, secret: string, read: (signal: AbortSignal) => Promise<unknown>,
    release: (value: unknown) => void, disconnected: AbortSignal) {
    if (this.active >= 4 || disconnected.aborted) unavailable();
    this.active++;
    const signal = AbortSignal.any([disconnected, AbortSignal.timeout(5000)]);
    const pending = this.execute(operation, secret, read, release, signal).finally(() => { this.active--; });
    // Keep counting actual operations after timeout, even if a source call cannot be canceled.
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new AgentCredentialError(503, "routines_unavailable")), { once: true });
    });
    try { await Promise.race([pending, aborted]); }
    catch (error) {
      if (error instanceof LocalConfigurationRequestError) {
        if (error.status === 400) throw new AgentCredentialError(400, "invalid_request");
        if (error.status === 409) throw new AgentCredentialError(409, "routine_conflict");
        if (error.status === 403 || error.status === 404) denied();
      }
      throw error;
    }
  }

  private async execute(operation: Operation, secret: string, read: (signal: AbortSignal) => Promise<unknown>,
    release: (value: unknown) => void, signal: AbortSignal) {
    const { credentials, conversations, routines } = this.options;
    const record = await credentials.authenticate(secret);
    const { workspaceId, principalIdentityId: actor } = record;
    const raw = await read(signal);
    let request;
    try { request = parseRequest(operation, raw); }
    catch { throw new AgentCredentialError(400, "invalid_request"); }
    const { conversationId } = request.input;
    const capability = operation === "create" ? "routine.create" : operation === "change" ? "routine.manage" : "routine.read";
    if (!granted(record, conversationId, capability)) denied();

    const verify = async (continuing = false) => {
      // An accepted private run outlives this HTTP response, but never the current grant/identity.
      if (!continuing && signal.aborted) unavailable();
      try {
        const target = await conversations.getConversation(conversationId);
        if (target.id !== conversationId || target.workspaceId !== workspaceId || target.thread || target.deletionPending
          || !target.participants.some(p => p.id === actor && p.type === "human" && p.status === "active")) denied();
        await credentials.authorizeAdministrator(workspaceId, actor);
      } catch { denied(); }
      const current = await credentials.authenticate(secret);
      if (current.id !== record.id || current.revision !== record.revision || current.secretGeneration !== record.secretGeneration
        || current.workspaceId !== workspaceId || current.principalIdentityId !== actor) denied();
      if (!continuing && signal.aborted) unavailable();
    };
    await verify();
    const access = { conversationId, credentialId: record.id, displayName: credentialExternalAgent(record).displayName, verify };
    const base = { version: 1, conversationId };
    let result: unknown;
    if (request.operation === "create") {
      const created = await routines.create(workspaceId, actor, request.input, access);
      result = { ...base, routineId: created.id, revision: created.revision };
    } else if (request.operation === "change") {
      const { input } = request;
      const run = await routines.change(workspaceId, actor, input.routineId, input.change, undefined, access);
      result = { ...base, routineId: input.routineId, ...run };
    } else if (request.operation === "runs") {
      const runs = await routines.history(workspaceId, actor, request.input.routineId, conversationId);
      result = { ...base, runs: runs.map(({ id, durationMs, toolActivity, reportSequence, ...run }) => run) };
    } else {
      result = { ...base, ...await routines.page(workspaceId, actor, conversationId, request.input.after) };
    }
    const response = routineResults[operation].parse(result);
    if (Buffer.byteLength(JSON.stringify(response)) > routineResponseBytes) unavailable();
    await verify();
    release(response);
  }
}
