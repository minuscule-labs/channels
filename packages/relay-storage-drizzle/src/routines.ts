import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema.ts";

const { routines, routineRuns } = schema;
export type RoutineRecord = typeof routines.$inferSelect;
export type RoutineRunRecord = typeof routineRuns.$inferSelect;

function owned(workspaceId: string, ownerIdentityId: string) {
  return and(eq(routines.workspaceId, workspaceId), eq(routines.ownerIdentityId, ownerIdentityId));
}

function current(row: RoutineRecord) {
  return and(owned(row.workspaceId, row.ownerIdentityId), eq(routines.id, row.id), eq(routines.revision, row.revision));
}

export class RoutineStorage {
  constructor(private readonly db: LibSQLDatabase<typeof schema>) {}

  list(workspaceId: string, ownerIdentityId: string) {
    return this.db.select().from(routines).where(owned(workspaceId, ownerIdentityId)).orderBy(routines.name, routines.id);
  }

  page(workspaceId: string, ownerIdentityId: string, conversationId: string, after: string | undefined, limit: number) {
    return this.db.select().from(routines).where(and(owned(workspaceId, ownerIdentityId),
      eq(routines.conversationId, conversationId), after ? gt(routines.id, after) : undefined))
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
    delegation: RoutineRecord["delegation"]; paused: boolean; name: string; kind: RoutineRecord["kind"]; instructions: string;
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
      .where(and(owned(workspaceId, ownerIdentityId), id === undefined ? undefined : eq(routines.id, id),
        conversationId === undefined ? undefined : eq(routines.conversationId, conversationId)));
    return this.db.select().from(routineRuns).where(inArray(routineRuns.routineId, visible))
      .orderBy(desc(routineRuns.id)).limit(50);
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
        ...(run.outcome === "access_revoked" ? { paused: true, revision: row.revision + 1 } : {}),
      }).where(condition),
      this.db.run(sql`INSERT INTO routine_runs
        (routine_id, revision, due_at_ms, observed_at_ms, skipped_count, outcome, delivery_key)
        SELECT ${row.id}, ${row.revision}, ${run.dueAtMs}, ${run.observedAtMs},
               ${scheduled ? run.skippedCount : 0}, ${run.outcome}, ${run.deliveryKey}
        WHERE changes() = 1 ON CONFLICT(delivery_key) DO NOTHING`),
    ]);
    return inserted.rowsAffected === 1;
  }

  async finish(row: RoutineRecord, deliveryKey: string, outcome: RoutineRunRecord["outcome"]) {
    const update = this.db.update(routineRuns).set({ outcome }).where(and(
      eq(routineRuns.deliveryKey, deliveryKey), eq(routineRuns.outcome, "delivery_unknown"),
    ));
    if (outcome === "access_revoked") {
      await this.db.batch([update, this.db.update(routines).set({ paused: true, revision: row.revision + 1 }).where(current(row))]);
    } else {
      await update;
    }
  }
}
