import { mutableDeliveryActor } from "./delivery-authority.ts";
import type { Client, Transaction } from "@libsql/client";
import { foldSearchText, type SteeringIntent, type SteeringIntentResult, type SteeringSubmission } from "@minu/channels-core";

export async function readIntent(client: Pick<Client, "execute"> | Transaction, conversationId: string, actorId: string, requestId: string): Promise<SteeringIntent | undefined> {
  const row = (await client.execute({ sql: "SELECT record_json FROM steering_intents WHERE conversation_id=? AND actor_id=? AND request_id=?",
    args: [conversationId, actorId, requestId] })).rows[0];
  return row ? JSON.parse(String(row.record_json)) as SteeringIntent : undefined;
}
export async function createIntent(client: Client, intent: SteeringIntent, pending?: SteeringSubmission["pendingMessage"]): Promise<SteeringIntentResult> {
  const tx = await client.transaction("write");
  try {
    if (!await mutableDeliveryActor(tx, intent.conversationId, intent.actorId)) { await tx.rollback(); return { error: { code: "forbidden" } }; }
    const prior = await readIntent(tx, intent.conversationId, intent.actorId, intent.requestId);
    if (prior) {
      await tx.rollback();
      return prior.fingerprint === intent.fingerprint ? { intent: prior, created: false } : { error: { code: "request_id_conflict" } };
    }
    if (pending) {
      const row = (await tx.execute({ sql: "SELECT * FROM messages WHERE id=? AND conversation_id=?", args: [pending.messageId, intent.conversationId] })).rows[0];
      if (!row || row.participant_id !== intent.actorId) { await tx.rollback(); return { error: { code: "forbidden" } }; }
      const current = { revision: Number(row.delivery_revision), state: row.delivery_state === "steering" ? "sealed" as const : row.delivery_state as "pending" | "sealed" | "canceled" };
      if (row.delivery_revision !== pending.expectedRevision || row.body !== intent.body) { await tx.rollback(); return { error: { code: "revision_conflict", current } }; }
      if (JSON.stringify(JSON.parse(String(row.targets_json))) !== JSON.stringify([intent.participantId])) { await tx.rollback(); return { error: { code: "target_unavailable", current } }; }
      if (row.delivery_state !== "pending" || row.authored_invocation_id !== null || row.authored_skill_json !== null) { await tx.rollback(); return { error: { code: "sealed", current } }; }
      if ((await tx.execute({ sql: "SELECT id FROM conversation_attachments WHERE message_id=? LIMIT 1", args: [pending.messageId] })).rows.length) {
        await tx.rollback(); return { error: { code: "attachments_unsupported", current } };
      }
      intent = { ...intent, messageId: pending.messageId };
      await tx.execute({ sql: "UPDATE messages SET delivery_state='steering',delivery_revision=delivery_revision+1 WHERE id=?", args: [intent.messageId] });
    } else {
      const allocated = (await tx.execute({ sql: "UPDATE conversations SET next_sequence=next_sequence+1 WHERE id=? AND json_extract(focused_task_json,'$.closedAt') IS NULL RETURNING next_sequence-1 AS sequence", args: [intent.conversationId] })).rows[0];
      if (!allocated) throw new Error("Conversation unavailable");
      await tx.execute({ sql: "INSERT INTO messages(id,conversation_id,sequence,participant_id,targets_json,body,created_at,search_text,delivery_state) VALUES(?,?,?,?,?,?,?,?, 'steering')",
        args: [intent.messageId, intent.conversationId, allocated.sequence, intent.actorId, JSON.stringify([intent.participantId]), intent.body, new Date().toISOString(), foldSearchText(intent.body)] });
    }
    await tx.execute({ sql: "INSERT INTO steering_intents(conversation_id,actor_id,request_id,message_id,record_json) VALUES(?,?,?,?,?)",
      args: [intent.conversationId, intent.actorId, intent.requestId, intent.messageId, JSON.stringify(intent)] });
    await tx.commit();
    return { intent, created: true };
  } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
  finally { tx.close(); }
}
export async function claimIntent(client: Client, conversationId: string, actorId: string, requestId: string): Promise<boolean> {
  const tx = await client.transaction("write");
  try {
    if (!await mutableDeliveryActor(tx, conversationId, actorId)) { await tx.rollback(); return false; }
    const result = await tx.execute({ sql: "UPDATE steering_intents SET record_json=json_set(record_json,'$.phase','dispatching') WHERE conversation_id=? AND actor_id=? AND request_id=? AND json_extract(record_json,'$.phase')='pending'",
      args: [conversationId, actorId, requestId] });
    await tx.commit(); return result.rowsAffected === 1;
  } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
  finally { tx.close(); }
}
export async function settleIntent(client: Client, conversationId: string, actorId: string, requestId: string,
  phase: "accepted" | "not_delivered" | "uncertain", reason?: SteeringIntent["reason"]): Promise<void> {
  await client.execute({ sql: "UPDATE steering_intents SET record_json=json_set(record_json,'$.phase',?,'$.reason',?) WHERE conversation_id=? AND actor_id=? AND request_id=? AND json_extract(record_json,'$.phase') IN ('pending','dispatching')",
    args: [phase, reason ?? null, conversationId, actorId, requestId] });
}
