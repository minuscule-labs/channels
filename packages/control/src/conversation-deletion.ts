import type { ConversationClient } from "@minu/channels-core";
import { getManagedRuntimeSession, localExecutionHost, runtimeForBinding } from "@minu/channels-relay";
import type { DrizzleLibSqlRelayStorage } from "@minu/channels-relay-storage-drizzle";
import type { LocalManagedRuntimePort } from "./agent-host.ts";

// A timed-out physical destroy must settle before any retry can invoke it again.
const destroys = new WeakMap<object, Map<string, Promise<void>>>();
async function destroy(runtime: LocalManagedRuntimePort, sessionId: string, ownerId: string) {
  let operations = destroys.get(runtime);
  if (!operations) destroys.set(runtime, operations = new Map());
  const key = JSON.stringify([ownerId, sessionId]);
  let operation = operations.get(key);
  if (!operation) {
    operation = Promise.resolve().then(() => runtime.destroy!(sessionId, ownerId));
    operations.set(key, operation);
    const clear = () => { if (operations!.get(key) === operation) operations!.delete(key); };
    void operation.then(clear, clear);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Managed session deletion is still pending")), 15_000); })]); }
  finally { clearTimeout(timer); }
}

export async function deleteConversationSessions(
  store: Pick<DrizzleLibSqlRelayStorage, "prepareConversationSessionDeletion" | "recordConversationSessionDestroyed">,
  runtimes: Readonly<Record<string, LocalManagedRuntimePort>>, conversationIds: string[],
) {
  const targets = await store.prepareConversationSessionDeletion(conversationIds);
  const host = localExecutionHost(runtimes);
  for (const target of targets) {
    const runtime = runtimeForBinding(host, target);
    if (!runtime?.destroy || (!runtime.getManagedSession && !runtime.listManagedSessions)) throw new Error("Managed session deletion is unavailable; retry when its Runtime is connected");
    const session = await getManagedRuntimeSession(runtime, target.sessionId, target.ownerId);
    if (session?.state === "unavailable") throw new Error("Managed session ownership or state cannot be verified");
    if (session) {
      if (session.state !== "suspended" && await runtime.status(target.sessionId) !== "idle") throw new Error("Managed session must be idle before deletion");
      try { await destroy(runtime, target.sessionId, target.ownerId); }
      catch (error) {
        // A lost reply can be recovered only with an authoritative absence read.
        if (await getManagedRuntimeSession(runtime, target.sessionId, target.ownerId)) throw error;
      }
      if (await getManagedRuntimeSession(runtime, target.sessionId, target.ownerId)) throw new Error("Managed session deletion could not be confirmed");
    }
    await store.recordConversationSessionDestroyed(target);
  }
}

/** Retry only deletion intents that were already explicitly confirmed by a human. */
export async function retryConversationDeletions(client: ConversationClient) {
  const pending = await client.listPendingConversationDeletions();
  let completed = 0;
  for (const id of pending) {
    try { await client.retryConversationDeletion(id); completed++; }
    catch { /* Durable intent and remaining cleanup data are retained for retry. */ }
  }
  return { pending: pending.length, completed };
}
