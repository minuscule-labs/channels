import { NATIVE_CONTEXT_ACCESS_SQL } from "./agent-context.ts";
import type { Client } from "@libsql/client";
import { foldSearchText, type ConversationLifecycleState, type MessageSearchHit, type MessageSearchQuery } from "@minu/channels-core";

/**
 * Fills `messages.search_text` for rows written before migration 0017 (or by an older binary since). Idempotent and
 * resumable: only NULL rows are read, in id order through the partial pending index, and each batch commits in its own
 * write transaction, so an interrupted run continues on the next open. Returns the number of rows filled.
 */
export async function backfillMessageSearchText(client: Client, batchSize = 500): Promise<number> {
  // A database opened with an older migrations folder (upgrade tests and tools) has no column to fill yet.
  if (!(await client.execute("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'search_text'")).rows.length) return 0;
  let filled = 0;
  for (let after = ""; ;) {
    const { rows } = await client.execute({ sql: "SELECT id, body FROM messages WHERE search_text IS NULL AND id > ? ORDER BY id LIMIT ?", args: [after, batchSize] });
    if (!rows.length) return filled;
    await client.batch(rows.map(row => ({ sql: "UPDATE messages SET search_text = ? WHERE id = ? AND search_text IS NULL",
      args: [foldSearchText(String(row.body)), String(row.id)] })), "write");
    filled += rows.length;
    after = String(rows.at(-1)!.id);
  }
}

/** Persisted message rows only; thread context snapshots are JSON on conversations and never searched. */
export async function searchMessages(client: Client, { workspaceId, conversationId, participantId, since, until, terms, before, limit, sort, nativeAgentIdentityId }: MessageSearchQuery): Promise<MessageSearchHit[]> {
  const args: Record<string, string | number> = { workspaceId, limit };
  // search_text and terms share foldSearchText. instr() is literal (no LIKE wildcards). lower(body) is an explicit,
  // ASCII-only fallback for a row that is still NULL: one written by an older binary after open's backfill, until the next open.
  const matches = terms.map((term, index) => { args[`t${index}`] = term; return `AND instr(coalesce(m.search_text, lower(m.body)), :t${index}) > 0`; }).join(" ");
  if (nativeAgentIdentityId !== undefined) args.agentIdentityId = nativeAgentIdentityId;
  if (conversationId !== undefined) args.conversationId = conversationId;
  if (participantId !== undefined) args.participantId = participantId;
  // Bounds are canonical ISO instants (normalizeSearchInstant), the same form as created_at, so text comparison is chronological.
  if (since !== undefined) args.since = since;
  if (until !== undefined) args.until = until;
  if (before) { args.beforeTime = before.createdAt; args.beforeId = before.id; }
  const name = "lower(coalesce(parent.name, c.name))", parentId = "coalesce(c.parent_conversation_id, c.id)";
  if (before && sort === "conversation") { args.beforeName = before.conversationName!; args.beforeParent = before.parentId!; }
  const boundary = !before ? "" : sort === "conversation"
    ? `AND (${name} > :beforeName OR (${name} = :beforeName AND ${parentId} > :beforeParent) OR (${name} = :beforeName AND ${parentId} = :beforeParent AND (m.created_at, m.id) < (:beforeTime, :beforeId)))`
    : "AND (m.created_at, m.id) < (:beforeTime, :beforeId)";
  const { rows } = await client.execute({ sql: `SELECT m.id, m.conversation_id, m.sequence, m.participant_id, m.body, m.created_at, m.delivery_revision,
    c.workspace_id, c.parent_conversation_id, coalesce(parent.name, c.name) AS conversation_name,
    root.sequence AS root_sequence, substr(root.body, 1, 256) AS thread_preview,
    coalesce(author.display_name, m.participant_id) AS author_name, l.state AS lifecycle_state, l.snoozed_until
    FROM messages m JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN conversations parent ON parent.id = c.parent_conversation_id
    LEFT JOIN messages root ON root.id = c.root_message_id
    LEFT JOIN identities author ON author.id = m.participant_id
    LEFT JOIN conversation_lifecycles l ON l.conversation_id = coalesce(c.parent_conversation_id, c.id)
    WHERE c.workspace_id = :workspaceId
    ${nativeAgentIdentityId === undefined ? "" : `AND ${NATIVE_CONTEXT_ACCESS_SQL} AND m.delivery_state IN ('pending', 'sealed')`}
    ${conversationId === undefined ? "" : "AND coalesce(c.parent_conversation_id, c.id) = :conversationId"}
    ${participantId === undefined ? "" : "AND m.participant_id = :participantId"}
    ${since === undefined ? "" : "AND m.created_at >= :since"}
    ${until === undefined ? "" : "AND m.created_at < :until"}
    ${matches}
    ${boundary}
    ORDER BY ${sort === "conversation" ? `${name} ASC, ${parentId} ASC,` : ""} m.created_at DESC, m.id DESC LIMIT :limit`, args });
  return rows.map(row => ({ id: String(row.id), conversationId: String(row.conversation_id), workspaceId: String(row.workspace_id),
    ...(row.parent_conversation_id == null ? {} : { parentConversationId: String(row.parent_conversation_id) }),
    ...(row.root_sequence == null ? {} : { rootSequence: Number(row.root_sequence), threadPreview: String(row.thread_preview) }),
    sequence: Number(row.sequence), participantId: String(row.participant_id), authorName: String(row.author_name),
    createdAt: String(row.created_at), body: String(row.body), conversationName: String(row.conversation_name),
    ...(nativeAgentIdentityId === undefined ? {} : { deliveryRevision: Number(row.delivery_revision) }),
    ...(row.lifecycle_state == null ? {} : { lifecycleState: String(row.lifecycle_state) as ConversationLifecycleState }),
    ...(row.snoozed_until == null ? {} : { snoozedUntil: String(row.snoozed_until) }) }));
}
