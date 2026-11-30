import type { Transaction } from "@libsql/client";

/** Recheck the current inherited roster under the mutation's write lock. */
export async function mutableDeliveryActor(transaction: Transaction, conversationId: string, actorId: string): Promise<boolean> {
  const rows = await transaction.execute({ sql: `SELECT i.id FROM conversations c
    JOIN conversations p ON p.id=coalesce(c.parent_conversation_id,c.id)
    JOIN workspaces w ON w.id=p.workspace_id
    JOIN identities i ON i.id=? JOIN participants r ON r.conversation_id=p.id AND r.id=i.id
    JOIN workspace_members m ON m.workspace_id=w.id AND m.identity_id=i.id
    LEFT JOIN conversation_lifecycles l ON l.conversation_id=p.id
    WHERE c.id=? AND c.workspace_id=p.workspace_id AND w.status='active'
      AND i.type='human' AND i.status='active' AND r.type='human' AND r.status='active' AND m.status='active'
      AND coalesce(l.state,'active')<>'settled' AND json_extract(c.focused_task_json,'$.closedAt') IS NULL`,
    args: [actorId, conversationId] });
  return rows.rows.length === 1;
}
