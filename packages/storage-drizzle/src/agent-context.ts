import type { Client, Transaction } from "@libsql/client";
import type { AgentConversationQuery, AgentConversationRecord, AgentMessageQuery, AgentMessageRecord, AgentPublicParticipant, AgentContextAdmission } from "@minu/channels-core";

type Reader = Pick<Client, "execute">;
/** Always used with c and parent aliases. Applies native visibility before LIMIT. */
export const NATIVE_CONTEXT_ACCESS_SQL = `c.workspace_id = :workspaceId
  AND (c.parent_conversation_id IS NULL OR (parent.id IS NOT NULL AND parent.parent_conversation_id IS NULL AND parent.workspace_id = :workspaceId))
  AND c.deletion_pending = 0 AND coalesce(parent.deletion_pending, 0) = 0
  AND EXISTS (SELECT 1 FROM identities actor JOIN workspace_members member ON member.identity_id = actor.id
    JOIN workspaces workspace ON workspace.id = member.workspace_id
    WHERE actor.id = :agentIdentityId AND actor.type = 'agent' AND actor.status = 'active'
      AND member.workspace_id = :workspaceId AND member.status = 'active' AND workspace.status = 'active')
  AND (EXISTS (SELECT 1 FROM workspace_members approved WHERE approved.workspace_id = :workspaceId
    AND approved.identity_id = :agentIdentityId AND approved.manage_channels = 1)
    OR EXISTS (SELECT 1 FROM participants participant WHERE participant.conversation_id = coalesce(parent.id, c.id)
    AND participant.id = :agentIdentityId AND participant.type = 'agent' AND participant.status = 'active'))`;
const ACTIVITY = `max(c.created_at, coalesce((SELECT max(activity_message.created_at) FROM messages activity_message
  JOIN conversations activity_stream ON activity_stream.id=activity_message.conversation_id
  WHERE (activity_stream.id=c.id OR activity_stream.parent_conversation_id=c.id) AND activity_stream.deletion_pending=0
    AND activity_message.delivery_state IN ('pending','sealed')), c.created_at))`;
const FROM = "FROM conversations c LEFT JOIN conversations parent ON parent.id = c.parent_conversation_id";
export async function listAgentConversations(client: Reader, query: AgentConversationQuery): Promise<AgentConversationRecord[]> {
  const args: Record<string, string | number> = { workspaceId: query.workspaceId, agentIdentityId: query.agentIdentityId, limit: query.limit };
  if (query.conversationId !== undefined) args.conversationId = query.conversationId;
  if (query.parentConversationId !== undefined) args.parentConversationId = query.parentConversationId;
  if (query.afterId !== undefined) args.afterId = query.afterId;
  if (query.afterActivityAt !== undefined) args.afterActivityAt = query.afterActivityAt;
  if (query.since !== undefined) args.since = query.since;
  if (query.query !== undefined) args.query = query.query.replace(/[A-Z]/g, character => character.toLowerCase());
  const rows = (await client.execute({ sql: `SELECT c.id, c.workspace_id, c.name, c.created_at, ${ACTIVITY} AS last_activity_at, c.parent_conversation_id,
    c.root_message_id, root.sequence AS root_sequence, lifecycle.state AS lifecycle_state, lifecycle.snoozed_until,
    json_extract(c.focused_task_json, '$.state') AS task_state, json_extract(c.focused_task_json, '$.closedAt') AS closed_at
    ${FROM}
    LEFT JOIN messages root ON root.id = c.root_message_id AND root.conversation_id = parent.id
    LEFT JOIN conversation_lifecycles lifecycle ON lifecycle.conversation_id = coalesce(parent.id, c.id)
    WHERE ${NATIVE_CONTEXT_ACCESS_SQL}
    ${query.conversationId !== undefined ? "AND c.id = :conversationId" : query.parentConversationId !== undefined ? "AND c.parent_conversation_id = :parentConversationId" : "AND c.parent_conversation_id IS NULL"}
    ${query.since === undefined ? "" : `AND ${ACTIVITY} >= :since`}
    ${query.afterId === undefined ? "" : query.sort === "recent" ? query.afterActivityAt === undefined ? "AND 0" : `AND (${ACTIVITY} < :afterActivityAt OR (${ACTIVITY} = :afterActivityAt AND c.id > :afterId))` : "AND c.id > :afterId"}
    ${query.query === undefined ? "" : "AND instr(lower(c.name), :query) > 0"}
    ORDER BY ${query.sort === "recent" ? `${ACTIVITY} DESC,` : ""} c.id ASC LIMIT :limit`, args })).rows;
  return rows.map(row => ({ id: String(row.id), workspaceId: String(row.workspace_id), name: String(row.name), createdAt: String(row.created_at), lastActivityAt: String(row.last_activity_at),
    ...(row.parent_conversation_id == null ? {} : { parentConversationId: String(row.parent_conversation_id) }),
    ...(row.root_message_id == null ? {} : { rootMessageId: String(row.root_message_id) }),
    ...(row.root_sequence == null ? {} : { rootSequence: Number(row.root_sequence) }),
    ...(row.lifecycle_state == null ? {} : { lifecycleState: String(row.lifecycle_state) as AgentConversationRecord["lifecycleState"] }),
    ...(row.snoozed_until == null ? {} : { snoozedUntil: String(row.snoozed_until) }),
    ...(row.task_state == null ? {} : { taskState: String(row.task_state) }),
    ...(row.closed_at == null ? {} : { closedAt: String(row.closed_at) }) }));
}
export async function listAgentMessages(client: Reader, query: AgentMessageQuery): Promise<AgentMessageRecord[]> {
  const args: Record<string, string | number> = { workspaceId: query.workspaceId, agentIdentityId: query.agentIdentityId,
    conversationId: query.conversationId, limit: query.limit };
  if (query.beforeSequence !== undefined) args.beforeSequence = query.beforeSequence;
  if (query.afterSequence !== undefined) args.afterSequence = query.afterSequence;
  const rows = (await client.execute({ sql: `SELECT m.id, m.conversation_id, m.sequence, m.participant_id, m.targets_json,
    m.body, m.created_at, m.reply_to, m.delivery_revision,
    (SELECT json_group_array(attachment.id) FROM conversation_attachments attachment
      WHERE attachment.message_id = m.id AND attachment.conversation_id = c.id AND attachment.status = 'attached') AS attachment_ids
    ${FROM} JOIN messages m ON m.conversation_id = c.id
    WHERE ${NATIVE_CONTEXT_ACCESS_SQL} AND c.id = :conversationId AND m.delivery_state IN ('pending', 'sealed')
    ${query.beforeSequence === undefined ? "" : "AND m.sequence < :beforeSequence"}
    ${query.afterSequence === undefined ? "" : "AND m.sequence > :afterSequence"}
    ORDER BY m.sequence ${query.beforeSequence === undefined ? "ASC" : "DESC"} LIMIT :limit`, args })).rows;
  if (query.beforeSequence !== undefined) rows.reverse();
  return rows.map(row => ({ id: String(row.id), conversationId: String(row.conversation_id), sequence: Number(row.sequence),
    participantId: String(row.participant_id), to: JSON.parse(String(row.targets_json)) as string[], body: String(row.body),
    createdAt: String(row.created_at), ...(row.reply_to == null ? {} : { replyTo: String(row.reply_to) }),
    attachmentIds: JSON.parse(String(row.attachment_ids ?? "[]")) as string[], revision: Number(row.delivery_revision) }));
}
export async function listAgentParticipants(client: Reader, query: Pick<AgentMessageQuery, "workspaceId" | "agentIdentityId" | "conversationId" | "limit">): Promise<AgentPublicParticipant[]> {
  const rows = (await client.execute({ sql: `SELECT roster.id, roster.handle, roster.type, roster.display_name, roster.status
    ${FROM} JOIN participants roster ON roster.conversation_id = coalesce(parent.id, c.id)
    WHERE ${NATIVE_CONTEXT_ACCESS_SQL} AND c.id = :conversationId ORDER BY roster.position ASC LIMIT :limit`,
    args: { workspaceId: query.workspaceId, agentIdentityId: query.agentIdentityId, conversationId: query.conversationId, limit: query.limit } })).rows;
  return rows.map(row => ({ id: String(row.id), handle: row.handle == null ? String(row.id) : String(row.handle),
    type: String(row.type) as AgentPublicParticipant["type"], status: String(row.status) as "active" | "disabled",
    ...(row.display_name == null ? {} : { displayName: String(row.display_name) }) }));
}
/** Caller owns the write transaction; this releases no partial read set. */
export async function admitAgentContext(transaction: Transaction, admission: AgentContextAdmission): Promise<boolean> {
  const args = { workspaceId: admission.workspaceId, agentIdentityId: admission.agentIdentityId };
  const actor = await transaction.execute({ sql: `SELECT actor.id FROM identities actor
    JOIN workspace_members member ON member.identity_id = actor.id JOIN workspaces workspace ON workspace.id = member.workspace_id
    WHERE actor.id = :agentIdentityId AND actor.type = 'agent' AND actor.status = 'active'
      AND member.workspace_id = :workspaceId AND member.status = 'active' AND workspace.status = 'active'`, args });
  if (!actor.rows.length) return false;
  const targets = new Set([...admission.conversationIds, ...admission.messages.map(message => message.conversationId)]);
  for (const conversationId of targets) {
    const authorized = await transaction.execute({ sql: `SELECT c.id ${FROM} WHERE ${NATIVE_CONTEXT_ACCESS_SQL} AND c.id = :conversationId`, args: { ...args, conversationId } });
    if (!authorized.rows.length) return false;
  }
  for (const message of admission.messages) {
    if (!Number.isSafeInteger(message.revision) || message.revision < 1) return false;
    const found = await transaction.execute({ sql: "SELECT id FROM messages WHERE id = ? AND conversation_id = ? AND delivery_revision = ? AND delivery_state IN ('pending', 'sealed')", args: [message.messageId, message.conversationId, message.revision] });
    if (!found.rows.length) return false;
  }
  for (const message of admission.messages) await transaction.execute({ sql: "UPDATE messages SET delivery_state = 'sealed' WHERE id = ? AND conversation_id = ?", args: [message.messageId, message.conversationId] });
  return true;
}
