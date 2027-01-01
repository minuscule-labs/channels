import { and, eq } from "drizzle-orm";
import { executionHostRoutes as routes } from "./schema.ts";
import type { TeamAuthDatabase } from "./team-auth-storage.ts";

export type HostRoute = typeof routes.$inferSelect;

/** Call only under the matching assignment's private immediate transaction.
 * The public message log after cursor is the queue. One outstanding turn per route. */
export class HostDeliveryStore {
  constructor(private db: TeamAuthDatabase) {}
  async assignment(workspaceId: string, configId: string) {
    return this.db.query.executionHostAssignments.findFirst({
      where: (row, { and, eq, isNull, isNotNull }) => and(eq(row.workspaceId, workspaceId),
        eq(row.configId, configId), isNull(row.revokedAt), isNotNull(row.approvedBy)),
    });
  }
  async list(assignmentId: string) {
    return this.db.select().from(routes).where(eq(routes.assignmentId, assignmentId)).orderBy(routes.conversationId);
  }
  async route(assignmentId: string, conversationId: string) {
    return this.db.query.executionHostRoutes.findFirst({ where: and(
      eq(routes.assignmentId, assignmentId), eq(routes.conversationId, conversationId)) });
  }
  async start(assignmentId: string, conversationId: string, cursor: number) {
    await this.db.insert(routes).values({ assignmentId, conversationId, cursor, stage: "ready" }).onConflictDoNothing();
  }
  async update(row: HostRoute, values: Partial<Omit<HostRoute, "assignmentId" | "conversationId">>) {
    const [saved] = await this.db.update(routes).set(values).where(and(eq(routes.assignmentId, row.assignmentId),
      eq(routes.conversationId, row.conversationId), eq(routes.stage, row.stage), eq(routes.cursor, row.cursor))).returning();
    if (!saved) throw new Error("Host route changed");
    return saved;
  }
}
