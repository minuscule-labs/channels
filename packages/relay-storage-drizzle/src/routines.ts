import { and, asc, desc, eq, getTableColumns, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema.ts";

const { routines, routineRuns } = schema;
export type RoutineRecord = typeof routines.$inferSelect;
export type RoutineRunRecord = typeof routineRuns.$inferSelect;

function owned(workspaceId: string, ownerIdentityId: string, conversationId?: string) {
  return and(eq(routines.workspaceId, workspaceId), eq(routines.ownerIdentityId, ownerIdentityId),
    conversationId === undefined ? undefined : eq(routines.conversationId, conversationId));
}

function current(row: RoutineRecord) {
  return and(owned(row.workspaceId, row.ownerIdentityId), eq(routines.id, row.id), eq(routines.revision, row.revision));
}

export class RoutineStorage {
  constructor(private readonly db: LibSQLDatabase<typeof schema>) {}

  async conversationIds(workspaceId: string, ownerIdentityId: string) {
    const rows = await this.db.selectDistinct({ id: routines.conversationId }).from(routines)
      .where(and(owned(workspaceId, ownerIdentityId), eq(routines.kind, "prompt")));
    return rows.map(row => row.id);
  }

  list(workspaceId: string, ownerIdentityId: string, conversationId?: string) {
    // Use the same insertion order as history, even after a clock rollback.
    return this.db.select({
      ...getTableColumns(routines),
      lastRun: { observedAtMs: routineRuns.observedAtMs, outcome: routineRuns.outcome },
    }).from(routines).leftJoin(routineRuns, eq(routineRuns.id, sql`(
      SELECT id FROM routine_runs AS latest WHERE latest.routine_id = ${routines.id} ORDER BY id DESC LIMIT 1
    )`)).where(owned(workspaceId, ownerIdentityId, conversationId)).orderBy(routines.name, routines.id);
  }

  page(workspaceId: string, ownerIdentityId: string, conversationId: string, after: string | undefined, limit: number) {
    return this.db.select().from(routines).where(and(owned(workspaceId, ownerIdentityId, conversationId),
      after ? gt(routines.id, after) : undefined))
      .orderBy(routines.id).limit(limit);
  }

  async get(workspaceId: string, ownerIdentityId: string, id: string) {
    const [row] = await this.db.select().from(routines).where(and(owned(workspaceId, ownerIdentityId), eq(routines.id, id)));
    return row;
  }

  async create(row: RoutineRecord) {
    const [created] = await this.db.insert(routines).values(row).onConflictDoNothing().returning();
    return created;
  }

  async update(row: RoutineRecord, changes: { paused: true } | {
    delegation: RoutineRecord["delegation"]; paused: boolean; name: string; kind: RoutineRecord["kind"]; mode: RoutineRecord["mode"]; instructions: string;
    firstDueAtMs: number; endsAtMs: number | null; rrule: string; tzid: string; nextDueAtMs: number;
  }) {
    const [updated] = await this.db.update(routines).set({ ...changes, revision: row.revision + 1 })
      // Turning off must still win if a run advanced the cursor after the switch was clicked.
      .where(and(current(row), "nextDueAtMs" in changes ? eq(routines.nextDueAtMs, row.nextDueAtMs) : undefined)).returning();
    return updated;
  }

  async remove(row: RoutineRecord) {
    return (await this.db.delete(routines).where(current(row)).returning({ id: routines.id })).length === 1;
  }

  /** Page past failed lookups too, so one bad batch cannot starve later routines. */
  async *due(now: number) {
    let after: RoutineRecord | undefined;
    const size = 50;
    while (true) {
      const rows: RoutineRecord[] = await this.db.select().from(routines)
        .where(and(eq(routines.paused, false), lte(routines.nextDueAtMs, now),
          or(isNull(routines.endsAtMs), gt(routines.endsAtMs, now)), after && or(
          gt(routines.nextDueAtMs, after.nextDueAtMs),
          and(eq(routines.nextDueAtMs, after.nextDueAtMs), gt(routines.id, after.id)),
        )))
        .orderBy(asc(routines.nextDueAtMs), routines.id).limit(size);
      yield* rows;
      if (rows.length < size) return;
      after = rows[rows.length - 1];
    }
  }

  history({ workspaceId, ownerIdentityId, id, conversationId }: { workspaceId: string; ownerIdentityId: string; id?: string; conversationId?: string }) {
    const visible = this.db.select({ id: routines.id }).from(routines)
      .where(and(owned(workspaceId, ownerIdentityId, conversationId), id === undefined ? undefined : eq(routines.id, id)));
    return this.db.select().from(routineRuns).where(inArray(routineRuns.routineId, visible))
      .orderBy(desc(routineRuns.id)).limit(50);
  }

  /** Startup never replays a private check whose result was lost with its process. */
  async recoverRunning() {
    await this.db.update(routineRuns).set({ outcome: "delivery_unknown" }).where(eq(routineRuns.outcome, "running"));
  }

  async hasRunning(row: RoutineRecord) {
    const rows = await this.db.select({ id: routineRuns.id }).from(routineRuns)
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(and(eq(routines.workspaceId, row.workspaceId), eq(routines.agentIdentityId, row.agentIdentityId), eq(routineRuns.outcome, "running"))).limit(1);
    return rows.length > 0;
  }

  /** Claim before publication. A repeated manual request or a stale scheduler cannot send again. */
  async record(row: RoutineRecord, run: Pick<RoutineRunRecord, "observedAtMs" | "outcome"> & { deliveryKey: string } & (
    | { dueAtMs: number; skippedCount: number; nextDueAtMs: number }
    | { dueAtMs: null }
  )) {
    const scheduled = run.dueAtMs !== null;
    const condition = scheduled
      ? and(current(row), eq(routines.paused, false), eq(routines.nextDueAtMs, row.nextDueAtMs))
      : current(row);
    // Use one local libSQL write batch. The second statement only inserts for the winning update.
    const [, inserted] = await this.db.batch([
      this.db.update(routines).set({
        nextDueAtMs: scheduled ? run.nextDueAtMs : routines.nextDueAtMs,
        ...(scheduled && run.outcome === "access_revoked" ? { paused: true, revision: row.revision + 1 } : {}),
      }).where(and(condition, run.outcome === "running" ? sql`NOT EXISTS (
        SELECT 1 FROM routine_runs AS active_run JOIN routines AS active_routine ON active_routine.id = active_run.routine_id
        WHERE active_run.outcome = 'running' AND active_routine.workspace_id = ${row.workspaceId}
          AND active_routine.agent_identity_id = ${row.agentIdentityId})` : undefined)),
      this.db.run(sql`INSERT INTO routine_runs
        (routine_id, revision, due_at_ms, observed_at_ms, skipped_count, outcome, delivery_key)
        SELECT ${row.id}, ${row.revision}, ${run.dueAtMs}, ${run.observedAtMs},
               ${scheduled ? run.skippedCount : 0}, ${run.outcome}, ${run.deliveryKey}
        WHERE changes() = 1 ON CONFLICT(delivery_key) DO NOTHING`),
    ]);
    return inserted.rowsAffected === 1;
  }

  async finish(row: RoutineRecord, deliveryKey: string, outcome: RoutineRunRecord["outcome"], pause = false,
    activity?: Pick<RoutineRunRecord, "durationMs" | "toolActivity" | "reportSequence">) {
    const update = this.db.update(routineRuns).set({ outcome, ...activity }).where(and(
      eq(routineRuns.deliveryKey, deliveryKey), inArray(routineRuns.outcome, ["delivery_unknown", "running"]),
    ));
    if (outcome === "access_revoked" || pause) {
      // Pause only when this batch won the finish of a scheduled occurrence. Never mutate
      // a schedule for a manual run, duplicate finish, or a newer routine revision.
      await this.db.batch([update, this.db.update(routines).set({ paused: true, revision: row.revision + 1 })
        .where(and(current(row), sql`changes() = 1`, sql`EXISTS (
          SELECT 1 FROM routine_runs WHERE delivery_key = ${deliveryKey} AND routine_id = ${row.id}
            AND revision = ${row.revision} AND due_at_ms IS NOT NULL)`))]);
    } else {
      await update;
    }
  }
}
