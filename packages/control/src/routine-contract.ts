import { z } from "zod";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const definition = z.strictObject({
  name: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f\x7f]+$/),
  kind: z.enum(["prompt", "playbook", "workflow"]),
  mode: z.enum(["message", "background"]).optional(),
  instructions: z.string().trim().min(1).max(16_000).refine(value => !value.includes("\0")),
  firstDueAtMs: z.int(),
  endsAtMs: z.int().max(8.64e15).nullish(),
  rrule: z.string().min(1).max(64),
  tzid: z.string().min(1).max(80),
});
export const creation = definition.extend({
  kind: z.literal("prompt"), conversationId: identifier, agentIdentityId: identifier, requestId: z.uuid(), paused: z.boolean(),
});
const expectedRevision = z.int().positive();
export const mutation = z.union([
  z.strictObject({ action: z.literal("edit"), expectedRevision, definition }),
  z.strictObject({ action: z.literal("run_now"), requestId: z.uuid(), expectedRevision }),
  z.strictObject({ action: z.enum(["turn_off", "turn_on", "delete"]), expectedRevision }),
]);

export const routinePaths = {
  list: "/api/agent/v1/routines/list",
  runs: "/api/agent/v1/routines/runs",
  create: "/api/agent/v1/routines/create",
  change: "/api/agent/v1/routines/change",
} as const;
export const routinePageSize = 5;
export const routineResponseBytes = 512 * 1024;
export const routineInputs = {
  list: z.strictObject({ conversationId: identifier, after: z.uuid().optional() }),
  runs: z.strictObject({ conversationId: identifier, routineId: z.uuid().optional() }),
  create: creation,
  change: z.strictObject({ conversationId: identifier, routineId: z.uuid(), change: mutation }),
};

const outcome = z.enum(["dry_run", "access_revoked", "conversation_inactive", "sent", "delivery_unknown",
  "agent_busy", "agent_unavailable", "agent_muted", "canceled", "failed", "running", "quiet", "reported"]);
const reference = z.strictObject({ version: z.literal(1), conversationId: identifier });
const routine = definition.extend({
  id: z.uuid(), requestId: z.uuid(), agentIdentityId: identifier, paused: z.boolean(),
  mode: z.enum(["message", "background"]),
  revision: expectedRevision, nextDueAtMs: z.int(), endsAtMs: z.int().nullable(), ended: z.boolean(),
});
const run = z.strictObject({
  routineId: z.uuid(), revision: expectedRevision, dueAtMs: z.int().nullable(),
  observedAtMs: z.int(), skippedCount: z.int().nonnegative(), outcome,
});
export const routineResults = {
  list: reference.extend({ routines: z.array(routine).max(routinePageSize), after: z.uuid().optional() }),
  runs: reference.extend({ runs: z.array(run).max(50) }),
  create: reference.extend({ routineId: z.uuid(), revision: expectedRevision }),
  change: reference.extend({ routineId: z.uuid(), outcome: outcome.optional() }),
};
